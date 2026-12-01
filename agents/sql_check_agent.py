"""
Kiểm tra tĩnh câu SQL trước khi chạy: chốt chặn lệnh ghi + EXPLAIN dry-run.

Trước đây node này còn gọi LLM để "sửa" SQL khi EXPLAIN lỗi — một cơ chế sửa lỗi
thứ hai chồng lên vòng retry sql_gen đã có, với ba vấn đề: prompt ghi cứng
PostgreSQL trong khi domain chạy ClickHouse; SQL "đã sửa" được đưa thẳng sang
execute mà không EXPLAIN lại; và khi LLM tự khai chưa sửa được thì bản sửa bị
vứt đi để sql_gen sinh lại từ đầu. Nay node này KHÔNG gọi LLM: EXPLAIN lỗi thì
trả nguyên thông báo lỗi của DB về sql_gen — đó là gợi ý sửa tốt nhất.

Khi bật từ điển nghiệp vụ, sau EXPLAIN còn lint theo từ điển (semantic/lint.py, cũng không gọi LLM):
SQL lệch kế hoạch — sai mã, thiếu điều kiện mặc định của chỉ tiêu, nối nhầm cột — thì trả lý do về
sql_gen như lỗi EXPLAIN.
"""
from __future__ import annotations

import logging
import re

from sqlalchemy import text

from config import get_settings
from db.connection import ch_execute, get_db_context, get_domain_engine_type
from graph.state import AgentState, SQLCorrectionResult, effective_query
from semantic.dictionary import load_dictionary
from semantic.lint import lint_sql, remove_unused_joins, unused_join_tables
from semantic.ranking import add_with_ties, all_ones_probe, rewrite_top_entity, strip_ties
import sqlglot
from sqlglot import exp

logger = logging.getLogger(__name__)
settings = get_settings()

_DANGEROUS_PATTERN = re.compile(
    r"\b(INSERT|UPDATE|DELETE|DROP|TRUNCATE|ALTER|CREATE|GRANT|REVOKE|EXECUTE|EXEC)\b",
    re.IGNORECASE,
)


def _invalid(*issues: str) -> SQLCorrectionResult:
    return SQLCorrectionResult(is_valid=False, issues=list(issues), fixed_sql=None)


async def _lint_issues(state: AgentState, domain: str, sql: str, engine_type: str) -> list[str]:
    if not settings.semantic_dictionary_enabled:
        return []
    try:
        d = await load_dictionary(domain)
        if not d:
            return []
        dialect = "clickhouse" if engine_type == "clickhouse" else "postgres"
        return lint_sql(sql, d, state.get("semantic_plan"), dialect)
    except Exception as exc:  # lint hỏng không được chặn câu hỏi
        logger.error("[SQLCheckAgent] lint lỗi, bỏ qua: %s", exc, exc_info=True)
        return []


def _fix_group_by(sql: str, dialect: str) -> str | None:
    """
    Lỗi "cột không nằm trong phép gộp cũng không nằm trong GROUP BY" (SELECT sv.ma, sv.ten … GROUP BY sv.ssoId): thêm
    các cột SELECT còn thiếu vào GROUP BY. Sửa máy móc được nên code tự sửa — LLM hay viết lại y nguyên câu lỗi.
    Nhóm theo khoá rồi thêm cột của cùng đối tượng (mã, tên) thì kết quả không đổi. Không sửa được thì trả None.
    """
    try:
        tree = sqlglot.parse_one(strip_ties(sql), read=dialect)
    except Exception:
        return None
    sel = tree if isinstance(tree, exp.Select) else tree.find(exp.Select)
    group = sel.args.get("group") if sel is not None else None
    if group is None:
        return None
    have = {e.sql(dialect=dialect) for e in group.expressions}
    add = []
    for proj in sel.expressions:
        inner = proj.this if isinstance(proj, exp.Alias) else proj
        if isinstance(inner, exp.Star) or inner.find(exp.AggFunc) or any(
                isinstance(n, exp.Anonymous) and n.name.lower().endswith("if") for n in inner.walk()):
            continue
        if not inner.find(exp.Column):
            continue  # hằng số
        key = inner.sql(dialect=dialect)
        if key not in have:
            have.add(key)
            add.append(inner.copy())
    if not add:
        return None
    sel.set("group", exp.Group(expressions=list(group.expressions) + add))
    return tree.sql(dialect=dialect)


async def _explain(domain: str, engine_type: str, sql: str) -> None:
    if engine_type == "clickhouse":
        await ch_execute(domain, f"EXPLAIN {sql}")
    else:
        async with get_db_context(domain) as db:
            await db.execute(text(f"EXPLAIN {sql}"))


async def sql_check_agent(state: AgentState) -> dict:
    """
    Đọc : generated_sql, domain
    Ghi  : sql_correction, final_sql
    """
    generated_sql = (state.get("generated_sql") or "").strip()
    domain = state.get("domain", "qldt")
    engine_type = get_domain_engine_type(domain)

    if not generated_sql:
        return {"sql_correction": _invalid("Không sinh được câu SQL nào."), "final_sql": ""}

    match = _DANGEROUS_PATTERN.search(generated_sql)
    if match:
        issue = f"Câu SQL chứa lệnh không được phép: {match.group(0).upper()}. Chỉ được dùng SELECT."
        logger.warning("[SQLCheckAgent] BLOCKED: %s", issue)
        return {"sql_correction": _invalid(issue), "final_sql": ""}

    if state.get("sql_source") == "compiled":
        # SQL do engine dịch từ phiếu (semantic/engine.py): engine là nguồn đúng như Looker / Cube — chỉ EXPLAIN, không
        # lint (lint viết cho SQL do LLM viết), không để code viết lại. DB từ chối → báo lỗi engine, không vá.
        try:
            await _explain(domain, engine_type, generated_sql)
        except Exception as db_exc:
            error_msg = str(db_exc).split("\n")[0][:500]
            logger.error("[SQLCheckAgent] SQL của engine bị %s từ chối: %s\n%s", engine_type, error_msg, generated_sql)
            return {"sql_correction": _invalid(f"{engine_type} từ chối SQL của bộ máy truy vấn: {error_msg}"),
                    "final_sql": ""}
        logger.info("[SQLCheckAgent] EXPLAIN OK (%s) — SQL của engine, không lint.", engine_type)
        return {"sql_correction": SQLCorrectionResult(is_valid=True, issues=[], fixed_sql=generated_sql),
                "final_sql": generated_sql, "generated_sql": generated_sql}

    try:
        await _explain(domain, engine_type, generated_sql)
    except Exception as db_exc:
        error_msg = str(db_exc).split("\n")[0][:500]
        fixed = None
        if "not under aggregate function" in error_msg or "must appear in the GROUP BY" in error_msg:
            fixed = _fix_group_by(generated_sql, "clickhouse" if engine_type == "clickhouse" else "postgres")
            if fixed:
                try:
                    await _explain(domain, engine_type, fixed)
                    logger.info("[SQLCheckAgent] tự thêm cột thiếu vào GROUP BY (sửa lỗi cột không nằm trong GROUP BY)\n%s", fixed)
                except Exception:
                    fixed = None
        if not fixed:
            logger.warning("[SQLCheckAgent] EXPLAIN FAIL (%s): %s", engine_type, error_msg)
            return {
                "sql_correction": _invalid(f"{engine_type} báo lỗi khi EXPLAIN: {error_msg}"),
                "final_sql": "",
            }
        generated_sql = fixed

    logger.info("[SQLCheckAgent] EXPLAIN OK (%s).", engine_type)
    issues = await _lint_issues(state, domain, generated_sql, engine_type)
    if issues and all("chỉ được JOIN mà không dùng cột nào" in i for i in issues):
        # JOIN thừa sửa máy móc được: bỏ JOIN đó. LLM hay JOIN lại vì kế hoạch có liệt kê bảng — vòng lặp vô ích.
        try:
            d = await load_dictionary(domain)
            fixed = remove_unused_joins(generated_sql, d, "clickhouse" if engine_type == "clickhouse" else "postgres")
            if fixed:
                await _explain(domain, engine_type, fixed)
                if not await _lint_issues(state, domain, fixed, engine_type):
                    logger.info("[SQLCheckAgent] tự bỏ JOIN thừa bảng %s (không dùng cột nào)\n%s",
                                ", ".join(unused_join_tables(generated_sql, d, "clickhouse" if engine_type == "clickhouse" else "postgres")), fixed)
                    generated_sql, issues = fixed, []
        except Exception as exc:
            logger.warning("[SQLCheckAgent] không tự bỏ được JOIN thừa: %s", exc)
    if issues:
        logger.warning("[SQLCheckAgent] LINT FAIL: %s", issues)
        return {"sql_correction": _invalid(*issues), "final_sql": "", "generated_sql": generated_sql}
    # Câu xếp hạng chia nhóm quá nhỏ (GROUP BY sinh viên + môn → mọi nhóm bằng 1, "trượt 1 môn"): code tự viết lại
    # thành "đối tượng đứng đầu theo tổng + từng dòng chi tiết" — LLM được báo lỗi vẫn hay không viết nổi truy vấn con.
    try:
        d = await load_dictionary(domain) if settings.semantic_dictionary_enabled else None
        dialect = "clickhouse" if engine_type == "clickhouse" else "postgres"
        found = all_ones_probe(generated_sql, d, dialect) if engine_type == "clickhouse" else None
        if found:
            mx, n = (await ch_execute(domain, found[0]))[0]
            if mx is not None and float(mx) == 1 and int(n) > 1:
                rewritten = rewrite_top_entity(generated_sql, d, dialect, (state.get("semantic_plan") or {}).get("top_n"))
                if rewritten:
                    await _explain(domain, engine_type, rewritten)
                    logger.info("[SQLCheckAgent] xếp hạng mà mọi nhóm bằng 1 (%s nhóm) — viết lại thành đối tượng đứng "
                                "đầu + chi tiết\n%s", n, rewritten)
                    generated_sql = rewritten
    except Exception as exc:
        logger.warning("[SQLCheckAgent] không viết lại được câu xếp hạng, giữ nguyên: %s", exc)
    # Câu xếp hạng ("ai trượt nhiều nhất … LIMIT 1"): lấy cả người bằng số với người cuối, không giấu người đồng hạng.
    try:
        d = await load_dictionary(domain) if settings.semantic_dictionary_enabled else None
        tied = add_with_ties(generated_sql, d, "clickhouse" if engine_type == "clickhouse" else "postgres")
        if tied != generated_sql:
            await _explain(domain, engine_type, tied)
            logger.info("[SQLCheckAgent] câu xếp hạng — thêm WITH TIES để lấy cả người đồng hạng.")
            generated_sql = tied
    except Exception as exc:
        logger.warning("[SQLCheckAgent] không thêm được WITH TIES, giữ nguyên: %s", exc)
    return {
        "sql_correction": SQLCorrectionResult(is_valid=True, issues=[], fixed_sql=generated_sql),
        "final_sql": generated_sql,
        "generated_sql": generated_sql,
    }
