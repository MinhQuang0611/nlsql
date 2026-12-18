"""
Truy vấn chỉ đọc vào DB nghiệp vụ cho trang Semantic Layer: lấy giá trị cột, đếm thử điều kiện,
tính thử chỉ tiêu, kiểm chứng quan hệ, phát hiện grain.

Quy tắc an toàn:
  - Tên bảng / cột luôn được đối chiếu danh mục ở router trước khi tới đây, và còn bị kiểm dạng
    định danh ở `ident()` — không bao giờ ghép chuỗi người dùng gõ làm tên.
  - Giá trị lọc do người dùng chọn được ghép dưới dạng hằng số đã escape theo kiểu cột.
  - Biểu thức tự viết (chế độ kỹ thuật) phải qua `guard()`: chặn lệnh ghi, dấu ;, độ dài.
  - Mọi câu chạy trên ClickHouse có max_execution_time.
"""
from __future__ import annotations

import re
from typing import Any

from sqlalchemy import text

from agents.sql_check_agent import _DANGEROUS_PATTERN
from db.connection import ch_execute, get_db_context, get_domain_engine_type

_IDENT = re.compile(r"^[A-Za-z_][A-Za-z0-9_]*$")
_TIMEOUT_S = 20


class QueryError(ValueError):
    """Lỗi do nội dung người nhập hoặc do DB báo — router trả 400 kèm thông báo."""


def is_clickhouse(domain: str) -> bool:
    return get_domain_engine_type(domain) == "clickhouse"


def ident(domain: str, name: str, for_query: bool = True) -> str:
    """Tên bảng/cột trong SQL. Biểu thức lưu lại (for_query=False) giữ tên trần trên ClickHouse cho dễ đọc."""
    if not name or not _IDENT.match(name):
        raise QueryError(f"Tên không hợp lệ: {name!r}")
    if is_clickhouse(domain):
        return f"`{name}`" if for_query else name
    return f'"{name}"'


def guard(expr: str) -> str:
    expr = (expr or "").strip().rstrip(";").strip()
    if not expr:
        raise QueryError("Biểu thức trống.")
    if ";" in expr:
        raise QueryError("Không được có dấu ; trong biểu thức.")
    m = _DANGEROUS_PATTERN.search(expr)
    if m:
        raise QueryError(f"Biểu thức chứa lệnh không được phép: {m.group(0).upper()}.")
    if len(expr) > 4000:
        raise QueryError("Biểu thức quá dài.")
    return expr


def _settings(domain: str, sql: str = "") -> str:
    if not is_clickhouse(domain):
        return ""
    # Câu đã có SETTINGS ở cuối (câu ghép nhiều bảng: join_use_nulls) — ClickHouse chỉ nhận một mệnh đề, gộp vào đó.
    if re.search(r"\bSETTINGS\b[^()]*$", sql):
        return f", max_execution_time = {_TIMEOUT_S}"
    return f" SETTINGS max_execution_time = {_TIMEOUT_S}"


async def run(domain: str, sql: str, params: dict | None = None) -> list[tuple]:
    try:
        if is_clickhouse(domain):
            rows = await ch_execute(domain, sql + _settings(domain, sql), params)
        else:
            async with get_db_context(domain) as db:
                await db.execute(text(f"SET LOCAL statement_timeout = {_TIMEOUT_S * 1000}"))
                rows = (await db.execute(text(sql), params or {})).fetchall()
    except QueryError:
        raise
    except Exception as exc:  # lỗi của DB là thông tin cho người nhập, không phải lỗi server
        raise QueryError(str(exc).split("\n")[0][:400]) from exc
    return [tuple(r) for r in rows]


def jsonable(v: Any) -> Any:
    return v if isinstance(v, (int, float, str, bool)) or v is None else str(v)


# ───────────────────────── kiểu cột ─────────────────────────

def base_type(db_type: str) -> str:
    t = (db_type or "").strip()
    changed = True
    while changed:
        changed = False
        for wrap in ("Nullable(", "LowCardinality("):
            if t.startswith(wrap) and t.endswith(")"):
                t, changed = t[len(wrap):-1], True
    return t


def type_family(db_type: str) -> str:
    t = base_type(db_type).lower()
    if t.startswith(("datetime", "timestamp")):
        return "timestamp"
    if t.startswith("date"):
        return "date"
    if t.startswith(("int", "uint", "bigint", "smallint", "integer")):
        return "int"
    if t.startswith(("float", "decimal", "numeric", "double", "real")):
        return "float"
    if t.startswith(("string", "fixedstring", "varchar", "text", "char", "uuid", "enum")):
        return "string"
    if t.startswith("bool"):
        return "bool"
    return t or "unknown"


def is_numeric(db_type: str) -> bool:
    return type_family(db_type) in ("int", "float", "bool")


# ───────────────────────── điều kiện lọc, chỉ tiêu ─────────────────────────

OPS = ("=", "!=", "IN", "NOT IN", ">", ">=", "<", "<=", "IS NULL", "IS NOT NULL")


def literal(value: Any, db_type: str) -> str:
    if is_numeric(db_type):
        try:
            num = float(value)
        except (TypeError, ValueError):
            raise QueryError(f"Giá trị {value!r} không phải số.")
        return str(int(num)) if num.is_integer() else repr(num)
    return "'" + str(value).replace("\\", "\\\\").replace("'", "''") + "'"


def build_condition(domain: str, column: str, db_type: str, op: str, values: list[Any]) -> str:
    col = ident(domain, column, for_query=False)
    if op not in OPS:
        raise QueryError(f"Phép so không hợp lệ: {op}")
    if op in ("IS NULL", "IS NOT NULL"):
        return f"{col} {op}"
    vals = [v for v in values if v is not None and str(v) != ""]
    if not vals:
        raise QueryError(f"Điều kiện trên cột {column} chưa có giá trị.")
    if op in ("IN", "NOT IN"):
        return f"{col} {op} (" + ", ".join(literal(v, db_type) for v in vals) + ")"
    if len(vals) > 1:
        raise QueryError(f"Phép {op} trên cột {column} chỉ nhận một giá trị — dùng \"là một trong\" cho nhiều giá trị.")
    return f"{col} {op} {literal(vals[0], db_type)}"


def build_filter_expr(domain: str, col_types: dict[str, str], conditions: list[dict]) -> str:
    parts = []
    for c in conditions:
        column = c.get("column")
        if column not in col_types:
            raise QueryError(f"Cột {column} không có trong bảng.")
        parts.append(build_condition(domain, column, col_types[column], c.get("op", "="), c.get("values") or []))
    if not parts:
        raise QueryError("Điều kiện lọc chưa có dòng nào.")
    return " AND ".join(parts)


AGG_SQL = {"COUNT": "COUNT({})", "COUNT_DISTINCT": "COUNT(DISTINCT {})", "SUM": "SUM({})",
           "AVG": "AVG({})", "MIN": "MIN({})", "MAX": "MAX({})"}


def build_metric_expr(domain: str, aggregation: str, column: str | None, raw_expr: str | None) -> str:
    if aggregation == "COUNT_ROWS":
        return "COUNT(*)"
    if aggregation == "RAW":
        return guard(raw_expr or "")
    if aggregation not in AGG_SQL:
        raise QueryError(f"Cách tính không hợp lệ: {aggregation}")
    if not column:
        raise QueryError("Chưa chọn cột để tính.")
    return AGG_SQL[aggregation].format(ident(domain, column, for_query=False))


_REF = re.compile(r"\{([a-z][a-z0-9_]*)\}")
_IF_SQL = {"SUM": "sumIf({c}, {w})", "AVG": "avgIf({c}, {w})", "MIN": "minIf({c}, {w})", "MAX": "maxIf({c}, {w})",
           "COUNT_DISTINCT": "uniqExactIf({c}, {w})", "COUNT": "countIf(({c}) IS NOT NULL AND ({w}))"}
_FILTER_SQL = {"COUNT_ROWS": "COUNT(*)", "COUNT": "COUNT({c})", "COUNT_DISTINCT": "COUNT(DISTINCT {c})",
               "SUM": "SUM({c})", "AVG": "AVG({c})", "MIN": "MIN({c})", "MAX": "MAX({c})"}


def derived_refs(expr: str | None) -> list[str]:
    """Tên chỉ tiêu được tham chiếu trong công thức dẫn xuất: "{so_sv_thoi_hoc} * 100.0 / {so_sv_toan_bo}"."""
    return list(dict.fromkeys(_REF.findall(expr or "")))


def build_derived_expr(domain: str, expr: str | None, metrics: dict[str, dict], filter_exprs: dict[str, str],
                       _path: tuple[str, ...] = ()) -> str:
    """
    Chỉ tiêu dẫn xuất (type: number của Cube) → một biểu thức SQL. Mỗi {tên} thay bằng công thức của chỉ tiêu đó; chỉ
    tiêu có điều kiện luôn lọc riêng thành phép gom có điều kiện (countIf / sumIf / uniqExactIf… trên ClickHouse,
    FILTER (WHERE …) trên Postgres) — nên "thôi học / mọi trạng thái" đúng trong một câu dù hai chỉ tiêu khác điều kiện.
    metrics: {tên: {aggregation, column, raw_expr, default_filters}}; filter_exprs: {tên điều kiện: biểu thức}.
    """
    body = guard(expr or "")
    refs = derived_refs(body)
    if not refs:
        raise QueryError("Công thức dẫn xuất phải tham chiếu ít nhất một chỉ tiêu, dạng {ten_chi_tieu}.")
    ch = is_clickhouse(domain)

    def one(name: str) -> str:
        if name in _path:
            raise QueryError(f"Tham chiếu vòng tròn: {' → '.join(_path + (name,))}.")
        m = metrics.get(name)
        if m is None:
            raise QueryError(f"Không có chỉ tiêu {name} trong bảng này.")
        agg = m.get("aggregation") or "COUNT_ROWS"
        conds = []
        for fn in m.get("default_filters") or []:
            if fn not in filter_exprs:
                raise QueryError(f"Chỉ tiêu {name} dùng điều kiện lọc {fn} không có trong bảng này.")
            conds.append(f"({filter_exprs[fn]})")
        if agg == "DERIVED":
            inner = build_derived_expr(domain, m.get("raw_expr"), metrics, filter_exprs, _path + (name,))
            if conds:
                raise QueryError(f"Chỉ tiêu dẫn xuất {name} có điều kiện luôn lọc — không lồng vào chỉ tiêu dẫn xuất khác được.")
            return inner
        if agg == "RAW":
            if conds:
                raise QueryError(f"Chỉ tiêu tự viết {name} có điều kiện luôn lọc — không mở vào chỉ tiêu dẫn xuất được; "
                                 "viết thẳng công thức có điều kiện (countIf…).")
            return guard(m.get("raw_expr") or "")
        col = ident(domain, m["column"], for_query=False) if m.get("column") else None
        if agg != "COUNT_ROWS" and not col:
            raise QueryError(f"Chỉ tiêu {name} chưa chọn cột.")
        if not conds:
            return build_metric_expr(domain, agg, m.get("column"), None)
        where = " AND ".join(conds)
        if ch:
            return f"countIf({where})" if agg == "COUNT_ROWS" else _IF_SQL[agg].format(c=col, w=where)
        return f"{_FILTER_SQL[agg].format(c=col)} FILTER (WHERE {where})"

    return _REF.sub(lambda mt: f"({one(mt.group(1))})", body)


async def count_where(domain: str, table: str, exprs: list[str]) -> int:
    where = " AND ".join(f"({guard(e)})" for e in exprs if e)
    rows = await run(domain, f"SELECT count(*) FROM {ident(domain, table)}" + (f" WHERE {where}" if where else ""))
    return int(rows[0][0]) if rows else 0


async def eval_metric(domain: str, table: str, expr: str, filter_exprs: list[str]) -> Any:
    where = " AND ".join(f"({guard(e)})" for e in filter_exprs if e)
    rows = await run(domain, f"SELECT {guard(expr)} FROM {ident(domain, table)}" + (f" WHERE {where}" if where else ""))
    return jsonable(rows[0][0]) if rows else None


# ───────────────────────── giá trị cột ─────────────────────────

async def distinct_values(domain: str, table: str, column: str, label_column: str | None,
                          q: str | None, limit: int = 50) -> dict:
    t, c = ident(domain, table), ident(domain, column)
    as_text = (lambda x: f"toString({x})") if is_clickhouse(domain) else (lambda x: f"CAST({x} AS TEXT)")
    lab = ident(domain, label_column) if label_column else None
    select_label = f", min({as_text(lab)}) AS label" if lab else ", NULL AS label"
    where, params = "", {}
    if q and q.strip():
        conds = [f"{as_text(c)} ILIKE :q"] + ([f"{as_text(lab)} ILIKE :q"] if lab else [])
        where, params = " WHERE " + " OR ".join(conds), {"q": f"%{q.strip()}%"}
    rows = await run(domain, f"SELECT {c} AS v{select_label}, count(*) AS n FROM {t}{where} "
                             f"GROUP BY v ORDER BY n DESC LIMIT {int(limit)}", params)
    total = await run(domain, f"SELECT count(DISTINCT {c}) FROM {t}")
    return {"distinct": int(total[0][0]) if total else 0,
            "values": [{"value": jsonable(v), "label": jsonable(lb), "count": int(n)} for v, lb, n in rows]}


# ───────────────────────── quan hệ ─────────────────────────

def _present(domain: str, col_sql: str, db_type: str) -> str:
    """Điều kiện "có giá trị": khác NULL, và với cột chữ thì khác chuỗi rỗng (dữ liệu nguồn hay để '')."""
    cond = f"{col_sql} IS NOT NULL"
    if type_family(db_type) == "string":
        cond += f" AND {col_sql} != ''"
    return cond


async def verify_relationship(domain: str, from_table: str, from_column: str, from_type: str,
                              to_table: str, to_column: str, to_type: str) -> dict:
    ft, fc = ident(domain, from_table), ident(domain, from_column)
    tt, tc = ident(domain, to_table), ident(domain, to_column)
    types_match = type_family(from_type) == type_family(to_type)

    target = await run(domain, f"SELECT count(*), count({tc}), count(DISTINCT {tc}) FROM {tt}")
    target_rows, target_nonnull, target_distinct = (int(x) for x in target[0])
    target_unique = target_nonnull > 0 and target_nonnull == target_distinct

    present = _present(domain, fc, from_type)
    source = await run(domain, f"SELECT count(*), count(DISTINCT {fc}) FROM {ft} WHERE {present}")
    from_rows, from_distinct = (int(x) for x in source[0])

    orphans, samples, error = None, [], None
    if types_match:
        subq = f"SELECT {tc} FROM {tt} WHERE {tc} IS NOT NULL"
        try:
            orphans = int((await run(domain, f"SELECT count(*) FROM {ft} WHERE {present} AND {fc} NOT IN ({subq})"))[0][0])
            if orphans:
                samples = [jsonable(r[0]) for r in await run(
                    domain, f"SELECT DISTINCT {fc} FROM {ft} WHERE {present} AND {fc} NOT IN ({subq}) LIMIT 5")]
        except QueryError as exc:
            error = str(exc)
    if target_unique:
        cardinality = "one_to_one" if from_rows and from_rows == from_distinct else "many_to_one"
    else:
        cardinality = "many_to_many"
    if orphans is None:
        orphan_ratio = None
    elif from_rows == 0:
        orphan_ratio = 0.0
    else:
        orphan_ratio = round(orphans / from_rows, 6)
    return {
        "target_unique": target_unique, "target_rows": target_rows, "target_distinct": target_distinct,
        "from_rows": from_rows, "orphans": orphans,
        "orphan_ratio": orphan_ratio,
        "orphan_samples": samples, "types_match": types_match,
        "from_type": base_type(from_type), "to_type": base_type(to_type),
        "cardinality": cardinality, "error": error,
        "passed": bool(target_unique and types_match and error is None),
    }


# ───────────────────────── grain ─────────────────────────

GRAINS = ("instant", "hour", "day", "week", "month", "quarter", "year")


def suggest_grain(row_count: int, off_hour: int, off_midnight: int, family: str) -> str | None:
    if not row_count:
        return None
    if family == "date" or off_midnight == 0:
        return "day"
    if off_hour == 0:
        return "hour"
    return "instant"


async def grain_profile(domain: str, table: str, time_column: str, time_type: str,
                        row_kind_column: str | None) -> list[dict]:
    t, tcol = ident(domain, table), ident(domain, time_column)
    family = type_family(time_type)
    if family not in ("date", "timestamp"):
        raise QueryError(f"Cột {time_column} không phải cột ngày / ngày giờ (kiểu {base_type(time_type)}).")
    kind_sel = f"{ident(domain, row_kind_column)} AS kind" if row_kind_column else "NULL AS kind"
    group = " GROUP BY kind ORDER BY n DESC LIMIT 20" if row_kind_column else ""
    if family == "date":
        off = "0 AS off_hour, 0 AS off_midnight"
    elif is_clickhouse(domain):
        off = (f"countIf(toMinute({tcol}) != 0 OR toSecond({tcol}) != 0) AS off_hour, "
               f"countIf(toHour({tcol}) != 0 OR toMinute({tcol}) != 0 OR toSecond({tcol}) != 0) AS off_midnight")
    else:
        off = (f"COUNT(*) FILTER (WHERE EXTRACT(MINUTE FROM {tcol}) <> 0 OR EXTRACT(SECOND FROM {tcol}) <> 0) AS off_hour, "
               f"COUNT(*) FILTER (WHERE CAST({tcol} AS TIME) <> TIME '00:00') AS off_midnight")
    as_text = (lambda x: f"toString({x})") if is_clickhouse(domain) else (lambda x: f"CAST({x} AS TEXT)")
    rows = await run(domain, f"SELECT {kind_sel}, count(*) AS n, {as_text(f'min({tcol})')}, {as_text(f'max({tcol})')}, "
                             f"{off} FROM {t} WHERE {tcol} IS NOT NULL{group}")
    out = []
    for kind, n, tmin, tmax, off_hour, off_midnight in rows:
        n, off_hour, off_midnight = int(n), int(off_hour or 0), int(off_midnight or 0)
        out.append({"row_kind_value": jsonable(kind), "row_count": n, "min_time": jsonable(tmin),
                    "max_time": jsonable(tmax), "off_the_hour": off_hour, "off_midnight": off_midnight,
                    "suggested_grain": suggest_grain(n, off_hour, off_midnight, family)})
    return out
