"""
Câu SQL xếp hạng ("ai trượt nhiều nhất", "top 5 môn…"): ORDER BY một con số rồi LIMIT. Không gọi LLM.

  - add_with_ties: thêm WITH TIES (ClickHouse) để người BẰNG SỐ với người cuối cùng được lấy cũng hiện ra —
    "LIMIT 1" mà hai người cùng trượt 7 môn thì giấu mất một người.
  - all_ones_probe: câu truy vấn thăm dò cho trường hợp GROUP BY chia theo cả cột chi tiết của bảng khác
    (sinh viên + môn): mọi nhóm đều bằng 1 thì xếp hạng vô nghĩa ("trượt 1 môn").

Chỉ coi là xếp hạng khi khoá ORDER BY đầu tiên là con số đo: phép gộp (COUNT, SUM, countIf…), bí danh của phép gộp,
hoặc cột từ điển khai là đo lường. Sắp theo tên, mã, ngày thì không đụng.

sqlglot chưa đọc được "WITH TIES" của ClickHouse: chỗ nào phân tích SQL thì gọi strip_ties trước.
"""
from __future__ import annotations

import re
from dataclasses import dataclass

import sqlglot
from sqlglot import exp

from semantic.dictionary import Dictionary

_TIES = re.compile(r"\s+WITH\s+TIES\b", re.IGNORECASE)
_TAIL_LIMIT = re.compile(r"(\bLIMIT\s+\d+)(\s*;?\s*)$", re.IGNORECASE)


def strip_ties(sql: str) -> str:
    return _TIES.sub("", sql or "")


def _is_aggregate(node: exp.Expression) -> bool:
    return bool(node.find(exp.AggFunc)) or any(
        isinstance(n, exp.Anonymous) and n.name.lower().endswith("if") for n in node.walk())


@dataclass
class Ranking:
    select: exp.Select
    alias: str | None        # bí danh của con số đem xếp (để thăm dò); None nếu không có
    by_aggregate: bool       # xếp theo phép gộp (COUNT…) — khác với cột đo lường có sẵn
    descending: bool


def ranking(tree: exp.Expression, d: Dictionary | None) -> Ranking | None:
    sel = tree if isinstance(tree, exp.Select) else None
    if sel is None or not sel.args.get("limit") or not sel.args.get("order"):
        return None
    limit = sel.args["limit"].expression
    if not isinstance(limit, exp.Literal) or limit.is_string:
        return None
    first = sel.args["order"].expressions[0]
    key = first.this
    descending = bool(first.args.get("desc"))
    projections = {p.alias: p.this for p in sel.expressions if isinstance(p, exp.Alias)}
    if _is_aggregate(key):
        alias = next((a for a, e in projections.items() if e.sql() == key.sql()), None)
        return Ranking(sel, alias, True, descending)
    if isinstance(key, exp.Column) and not key.table and key.name in projections:
        target = projections[key.name]
        if _is_aggregate(target):
            return Ranking(sel, key.name, True, descending)
        key = target if isinstance(target, exp.Column) else key
    if isinstance(key, exp.Column) and d is not None:
        aliases = {t.alias_or_name: t.name for t in sel.find_all(exp.Table)}
        tables = [aliases.get(key.table)] if key.table else list(aliases.values())
        for t in tables:
            col = d.tables[t].column(key.name) if t in d.tables else None
            if col is not None and col.semantic_role == "measure":
                return Ranking(sel, None, False, descending)
    return None


def add_with_ties(sql: str, d: Dictionary | None, dialect: str) -> str:
    """Thêm WITH TIES vào LIMIT cuối câu xếp hạng (chỉ ClickHouse; Postgres dùng cú pháp khác — để nguyên)."""
    if dialect != "clickhouse" or _TIES.search(sql or ""):
        return sql
    try:
        tree = sqlglot.parse_one(sql, read=dialect)
    except Exception:
        return sql
    if ranking(tree, d) is None or not _TAIL_LIMIT.search(sql):
        return sql
    return _TAIL_LIMIT.sub(r"\1 WITH TIES\2", sql.rstrip())


def all_ones_probe(sql: str, d: Dictionary | None, dialect: str) -> tuple[str, str] | None:
    """
    (câu thăm dò, bí danh) khi câu xếp hạng giảm dần theo phép gộp có GROUP BY gộp cột của từ 2 bảng trở lên.
    Câu thăm dò trả (giá trị lớn nhất, số nhóm) trên toàn bộ nhóm, bỏ ORDER BY / LIMIT.
    """
    try:
        tree = sqlglot.parse_one(strip_ties(sql), read=dialect)
    except Exception:
        return None
    r = ranking(tree, d)
    group = tree.args.get("group") if r else None
    if r is None or not r.by_aggregate or not r.descending or not r.alias or group is None:
        return None
    owners = {c.table for e in group.expressions for c in e.find_all(exp.Column) if c.table}
    if len(owners) < 2:
        return None
    inner = tree.copy()
    inner.set("order", None)
    inner.set("limit", None)
    q = "`" if dialect == "clickhouse" else '"'
    probe = f"SELECT max({q}{r.alias}{q}) AS mx, count() AS n FROM ({inner.sql(dialect=dialect)}) AS _rank"
    return probe, r.alias


def rewrite_top_entity(sql: str, d: Dictionary | None, dialect: str, top_n: int | None = None) -> str | None:
    """
    Viết lại câu xếp hạng chia nhóm quá nhỏ (GROUP BY sinh viên + môn, ORDER BY COUNT DESC LIMIT 1 — mọi nhóm bằng 1)
    thành: tìm đối tượng đứng đầu theo TỔNG, rồi liệt kê từng dòng chi tiết của nó, kèm cột tổng.
    Đối tượng = bảng của cột GROUP BY đầu tiên (LLM viết đối tượng trước chi tiết). Gọi sau khi all_ones_probe xác
    nhận mọi nhóm bằng 1. Không viết lại được thì trả None.
    """
    if dialect != "clickhouse":
        return None
    try:
        tree = sqlglot.parse_one(strip_ties(sql), read=dialect)
    except Exception:
        return None
    r = ranking(tree, d)
    group = tree.args.get("group") if r else None
    if r is None or not r.by_aggregate or not r.alias or group is None:
        return None
    first_cols = list(group.expressions[0].find_all(exp.Column))
    entity = first_cols[0].table if first_cols else None
    if not entity:
        return None
    out = []
    for p in tree.expressions:
        inner = p.this if isinstance(p, exp.Alias) else p
        cols = list(inner.find_all(exp.Column))
        if cols and not _is_aggregate(inner) and all(c.table == entity for c in cols):
            out.append(p.alias_or_name)
    if not out:
        return None
    # Số nhóm lấy theo ô top_n của phiếu (đã soát ở node schema); phiếu không có thì giữ LIMIT của câu SQL.
    n = int(top_n) if top_n else int(tree.args["limit"].expression.this)
    base = tree.copy()
    base.set("order", None)
    base.set("limit", None)
    q = "`"
    keys = ", ".join(f"{q}{c}{q}" for c in out)
    a = f"{q}{r.alias}{q}"
    total = f"{q}tong_{r.alias}{q}"
    return (f"WITH _r AS ({base.sql(dialect=dialect)})\n"
            f"SELECT *, sum({a}) OVER (PARTITION BY {keys}) AS {total}\n"
            f"FROM _r\n"
            f"WHERE ({keys}) IN (SELECT {keys} FROM _r GROUP BY {keys} ORDER BY sum({a}) DESC LIMIT {n} WITH TIES)\n"
            f"ORDER BY {total} DESC, {keys}")
