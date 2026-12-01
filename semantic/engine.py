"""
Bộ máy truy vấn ngữ nghĩa duy nhất — như API truy vấn của Cube: mọi nơi cần số liệu (chatbot nhánh B, trang Khám phá,
về sau là chỉ tiêu dẫn xuất / view) đều dựng SQL ở đây, nên cùng một câu hỏi luôn ra cùng một con số.

Truy vấn (dict):
  root        bảng gốc (bảng chứa chỉ tiêu)
  metrics     tên chỉ tiêu của bảng gốc; "__rows__" = đếm số dòng
  dimensions  [{table, column, grain?}] — grain: day / week / month / quarter / year (dimension group của Looker)
  filters     [{table, column, op, values, any_order?}]
              op: = / IN (giá trị theo kiểu cột), NAME (chứa — tên người, any_order cho phép đảo thứ tự từ),
                  CONTAINS / NOT CONTAINS, != / NOT IN / > / >= / < / <= / IS NULL / IS NOT NULL
  segments    [{table, filter}] — điều kiện lọc đã khai (segment của Cube)
  rules       [tên quy tắc] — quy tắc nghiệp vụ có ngưỡng (bảng expert_rule), dịch từ điều kiện đã duyệt, nối AND / OR
  calcs       phép tính sau tổng hợp trên chỉ tiêu đầu tiên (như table calculation của Looker), chỉ ở naming chatbot:
              {"type": "pct_total"} — tỉ trọng % trên tổng mọi nhóm (cột ti_trong_phan_tram);
              {"type": "change", "dim": i} — so với kỳ trước theo cột phân nhóm thứ i (ky_truoc, chenh_lech,
              ti_le_thay_doi_phan_tram), xếp theo kỳ tăng dần
  outer_filter {"dim": i, "values": [...]} — lọc SAU khi tính (tỉ trọng của riêng CNTT trên tổng mọi ngành)
  apply_defaults  áp điều kiện mặc định của chủ đề (Dictionary.subject_defaults, từng chỉ tiêu một)
  sort        {key, dir}; limit; with_ties (LIMIT … WITH TIES, chỉ xếp theo chỉ tiêu)
  naming      "explore" (cột d0, m:<tên>) | "chatbot" (tên cột thật, tên chỉ tiêu — như compile_plan cũ)

Chỉ nối theo quan hệ đã duyệt, chiều nhiều → một (semantic.compile._join_tree) nên dòng của bảng gốc không bị nhân.
Chỉ tiêu mang điều kiện riêng khác nhau (luôn lọc của chỉ tiêu + mặc định của chủ đề) thì ra nhiều câu, người gọi ghép
theo cột phân nhóm (statements); cùng điều kiện thì gộp một câu.
"""
from __future__ import annotations

from dataclasses import dataclass, field
from typing import Any

from semantic import access
from semantic.compile import _join_tree, _q, _qualify
from semantic.dictionary import Dictionary, value_key
from utils import dictionary_queries as dq

ROW_COUNT = "__rows__"
GRAINS = {
    "day": ("Ngày", "toDate({})"),
    "week": ("Tuần", "toMonday({})"),
    "month": ("Tháng", "toStartOfMonth({})"),
    "quarter": ("Quý", "toStartOfQuarter({})"),
    "year": ("Năm", "toYear({})"),
}
CONTAINS_OPS = {"CONTAINS", "NOT CONTAINS"}


class QueryError(ValueError):
    pass


class AccessDenied(QueryError):
    """Người hỏi không được xem (semantic/access.py). Là QueryError nên mọi nơi gọi bộ máy báo lỗi như nhau; ai cần
    phân biệt (chatbot nói rõ là do quyền) thì bắt riêng lớp này."""


def is_time(data_type: str | None) -> bool:
    return dq.type_family(data_type or "") in ("date", "timestamp")


def subject_of(d: Dictionary, root: str) -> dict | None:
    return next((x for x in d.subjects or [] if root in x.get("base_tables", [])), None)


# Phép gom → dạng có điều kiện của ClickHouse (combinator -If). Đẩy điều kiện riêng của từng chỉ tiêu vào trong phép
# gom để nhiều chỉ tiêu khác điều kiện vẫn nằm trong MỘT câu (chatbot cần một câu; Cube cũng sinh filtered measure).
_AGG_IF = {"count": "countIf", "sum": "sumIf", "avg": "avgIf", "min": "minIf", "max": "maxIf",
           "uniq": "uniqIf", "uniqexact": "uniqExactIf"}
_IF_AGGS = {"countif", "sumif", "avgif", "minif", "maxif", "uniqif", "uniqexactif"}


def push_condition(expr_sql: str, cond_sql: str) -> str | None:
    """
    Thêm điều kiện vào mọi phép gom trong biểu thức: COUNT(*) → countIf(c); COUNT(x) → countIf(x IS NOT NULL AND c);
    COUNT(DISTINCT x) → uniqExactIf(x, c); sum/avg/min/max(x) → sumIf/…(x, c); countIf(a) → countIf((a) AND (c));
    sumIf(x, a) → sumIf(x, (a) AND (c)). Gặp phép gom lạ (quantile…) thì trả None — người gọi tách câu.
    """
    import sqlglot
    from sqlglot import exp

    try:
        tree = sqlglot.parse_one(expr_sql, read="clickhouse")
        cond = sqlglot.parse_one(cond_sql, read="clickhouse")
    except Exception:
        return None
    failed = False

    def both(a):
        return exp.And(this=exp.Paren(this=a.copy()), expression=exp.Paren(this=cond.copy()))

    def fn(name, *args):
        return exp.Anonymous(this=name, expressions=list(args))

    def rewrite(node):
        nonlocal failed
        if isinstance(node, exp.CountIf):  # countIf(a) → countIf((a) AND (c))
            return fn("countIf", both(node.this))
        if isinstance(node, exp.CombinedAggFunc):  # sumIf(x, a) / avgIf / uniqExactIf… → điều kiện ở tham số cuối
            name = node.this if isinstance(node.this, str) else str(node.this)
            args = [x.copy() for x in node.expressions]
            if not name.lower().endswith("if") or not args:
                failed = True
                return node
            args[-1] = both(args[-1])
            return fn(name, *args)
        if isinstance(node, exp.AnonymousAggFunc):  # uniqExact(x) / uniq(x) → uniqExactIf(x, c)
            low = str(node.this).lower()
            if low in _AGG_IF:
                return fn(_AGG_IF[low], *[x.copy() for x in node.expressions], cond.copy())
            failed = True
            return node
        if isinstance(node, exp.Count):
            arg = node.this
            if isinstance(arg, exp.Distinct):
                return fn("uniqExactIf", arg.expressions[0].copy(), cond.copy())
            if arg is None or isinstance(arg, exp.Star):
                return fn("countIf", cond.copy())
            return fn("countIf", exp.And(this=exp.Paren(this=exp.Not(this=exp.Is(this=arg.copy(), expression=exp.Null()))),
                                         expression=exp.Paren(this=cond.copy())))
        for klass, name in ((exp.Sum, "sumIf"), (exp.Avg, "avgIf"), (exp.Min, "minIf"), (exp.Max, "maxIf")):
            if isinstance(node, klass) and not isinstance(node, exp.Anonymous):
                return fn(name, node.this.copy(), cond.copy())
        if isinstance(node, exp.Anonymous):
            low = str(node.this).lower()
            if low in _IF_AGGS:
                args = [a.copy() for a in node.expressions]
                if not args:
                    failed = True
                    return node
                args[-1] = both(args[-1])
                return fn(node.this, *args)
            if low in _AGG_IF:
                return fn(_AGG_IF[low], *[a.copy() for a in node.expressions], cond.copy())
            if low in {"quantile", "median", "grouparray", "any", "argmax", "argmin", "stddevpop", "varpop"} or \
                    low.startswith(("quantile", "uniq", "group")):
                failed = True
        if isinstance(node, exp.AggFunc) and not isinstance(
                node, (exp.Count, exp.Sum, exp.Avg, exp.Min, exp.Max, exp.CountIf, exp.CombinedAggFunc, exp.AnonymousAggFunc)):
            failed = True
        return node

    out = tree.transform(rewrite)
    return None if failed else out.sql(dialect="clickhouse")


@dataclass
class Built:
    root: str
    columns: list[dict]                      # mô tả từng cột kết quả, theo thứ tự (key, alias, kind, label…)
    statements: list[tuple[str, list[str]]]  # (sql, tên chỉ tiêu) — nhiều câu khi chỉ tiêu khác điều kiện riêng
    dim_count: int
    sort_key: str
    desc: bool
    defaults: dict[str, list[dict]] = field(default_factory=dict)
    notes: dict[str, list[str]] = field(default_factory=dict)
    seg_defs: list[tuple[str, dict]] = field(default_factory=list)
    metrics: list[dict] = field(default_factory=list)
    access: list[str] = field(default_factory=list)   # giới hạn theo quyền đã áp (chữ, cho phần giải thích)

    @property
    def keys(self) -> list[str]:
        return [c["key"] for c in self.columns]


def build(d: Dictionary, q: dict) -> Built:
    root = q.get("root")
    if root not in d.tables:
        raise QueryError(f"Bảng {root} chưa khai ở trang Semantic Layer.")
    rt = d.tables[root]
    dims = q.get("dimensions") or []
    metric_names = q.get("metrics") or []
    flts = q.get("filters") or []
    segs = q.get("segments") or []
    rule_defs = []
    for name in q.get("rules") or []:
        r = d.rule(name)
        if r is None or not r.get("conditions"):
            raise QueryError(f"Không có quy tắc {name}.")
        rule_defs.append(r)
    rule_tables = {c["table"] for r in rule_defs for c in r["conditions"]}
    apply_defaults = q.get("apply_defaults", True)
    naming = q.get("naming") or "explore"
    chatbot = naming == "chatbot"
    if not dims and not metric_names:
        raise QueryError("Chọn ít nhất một trường.")

    def col_of(table: str, column: str):
        t = d.tables.get(table)
        c = t.column(column) if t else None
        if c is None:
            raise QueryError(f"Không có cột {table}.{column} trong từ điển.")
        return c

    for x in dims + flts:
        col_of(x["table"], x["column"])
    seg_defs: list[tuple[str, dict]] = []
    for x in segs:
        f = next((f for f in (d.tables[x["table"]].filters if x["table"] in d.tables else []) or []
                  if f.get("name") == x["filter"]), None)
        if not f or not f.get("expr"):
            raise QueryError(f"Không có điều kiện lọc {x['table']}.{x['filter']}.")
        seg_defs.append((x["table"], f))

    # đo lường
    metrics: list[dict] = []
    for name in metric_names:
        if name == ROW_COUNT:
            metrics.append({"name": ROW_COUNT, "label": "Số dòng", "expr": "count()", "default_filters": []})
            continue
        m = next((m for m in rt.metrics or [] if m.get("name") == name and m.get("expr")), None)
        if m is None:
            raise QueryError(f"Chỉ tiêu {name} không thuộc bảng {root}.")
        metrics.append(m)

    # điều kiện mặc định của chủ đề — đúng hàm chatbot dùng, từng chỉ tiêu một
    defaults: dict[str, list[dict]] = {}
    notes: dict[str, list[str]] = {}
    talked = [{"table": x["table"], "column": x["column"], "value": x.get("values") or [], "phrase": ""} for x in flts]
    talked += [{"table": t, "column": c["column"], "value": c.get("values") or [], "phrase": ""}
               for t, f in seg_defs for c in f.get("conditions") or [] if c.get("column")]
    talked += [{"table": c["table"], "column": c["column"], "value": c.get("values") or [], "phrase": ""}
               for r in rule_defs for c in r["conditions"] if c.get("column")]
    base_plan = {"tables": sorted({root} | {x["table"] for x in dims + flts + segs} | rule_tables),
                 "values": talked, "group_by": [{"table": x["table"], "column": x["column"]} for x in dims]}
    for m in metrics or [None]:
        key = m["name"] if m else ""
        if not apply_defaults:
            defaults[key], notes[key] = [], []
            continue
        _, added, why = d.subject_defaults({**base_plan, "metric": None if not m or m["name"] == ROW_COUNT else m["name"]}, [])
        defaults[key], notes[key] = added, [w.replace("kế hoạch", "truy vấn") for w in why]

    # Giới hạn theo quyền của người hỏi (semantic/access.py — access_policy của Cube): kiểm thành phần được hỏi, lấy bộ
    # lọc dòng. Đặt ở đây — chỗ duy nhất dựng SQL — nên chatbot, Khám phá, Dashboard đều qua; AI không gỡ được.
    scope = None
    ctx = access.current()
    if ctx is not None:
        asked = [f"{x['table']}.{x['column']}" for x in dims + flts] + \
                [n for n in metric_names if n != ROW_COUNT] + list(q.get("rules") or [])
        try:
            scope = access.resolve(d, q.get("view"), asked, ctx)
        except access.Denied as exc:
            raise AccessDenied(str(exc)) from exc
    acc_filters = scope.filters if scope else []
    for x in acc_filters:
        col_of(x["table"], x["column"])

    # cây nối nhiều → một
    need = {x["table"] for x in dims + flts + segs + acc_filters} | rule_tables | \
           {v["table"] for vs in defaults.values() for v in vs}
    tree = _join_tree(d, root, need - {root})
    if tree is None:
        bad = sorted(t for t in need - {root} if _join_tree(d, root, {t}) is None)
        far = sorted(set(bad) & {x["table"] for x in acc_filters})
        if far:
            raise AccessDenied(f"Không áp được giới hạn quyền: bảng {root} không nối được tới {', '.join(far)} "
                               "theo quan hệ đã duyệt.")
        raise QueryError(f"Không nối được {', '.join(bad)} từ {root} theo chiều nhiều → một.")
    alias = {root: "t0"}
    order: list[str] = []
    pending = dict(tree)
    while pending:
        for t, (par, _, _) in list(pending.items()):
            if par in alias:
                alias[t] = f"t{len(alias)}"
                order.append(t)
                del pending[t]
    joins = [f"INNER JOIN {_q(t)} AS {alias[t]} ON {alias[tree[t][0]]}.{_q(tree[t][1])} = {alias[t]}.{_q(tree[t][2])}"
             for t in order]

    # cột phân nhóm
    columns: list[dict] = []
    dim_sql: list[str] = []
    names = [x["column"] for x in dims]
    for i, x in enumerate(dims):
        c = col_of(x["table"], x["column"])
        ref = f"{alias[x['table']]}.{_q(c.name)}"
        grain = x.get("grain")
        label = c.display_name or c.name
        if grain:
            if grain not in GRAINS or not is_time(c.data_type):
                raise QueryError(f"Độ mịn {grain} không dùng được cho cột {x['table']}.{c.name}.")
            label = f"{label} · {GRAINS[grain][0]}"
            ref = GRAINS[grain][1].format(ref)
        if chatbot:  # tên cột như compile_plan cũ: tên cột; trùng tên giữa hai bảng thì thêm tên bảng
            out = c.name if names.count(c.name) == 1 else f"{x['table']}_{c.name}"
            out = f"{out}_{grain}" if grain else out
        else:
            out = f"d{i}"
        dim_sql.append(ref)
        columns.append({"key": f"d{i}", "alias": out, "label": label, "table": x["table"],
                        "table_label": d.tables[x["table"]].display_name or x["table"],
                        "column": c.name, "grain": grain, "kind": "dimension", "pii": bool(c.is_pii),
                        "numeric": c.numeric and not grain, "data_type": c.data_type})

    # điều kiện chung: bộ lọc + điều kiện lọc đã khai
    def filter_sql(x: dict) -> str:
        c = col_of(x["table"], x["column"])
        op = (x.get("op") or "=").upper()
        vals = [v for v in (x.get("values") or []) if v is not None and str(v) != ""]
        ref = f"{alias[x['table']]}.{_q(c.name)}"
        if op in ("=", "IN") and vals:
            lits = [c.literal(v) for v in vals]
            return f"({ref} = {lits[0]})" if len(lits) == 1 else f"({ref} IN ({', '.join(lits)}))"
        if op == "NAME":
            if not vals:
                raise QueryError(f"Bộ lọc trên {c.display_name or c.name} chưa có giá trị.")
            return "(" + " OR ".join(f"({d.name_like(x['table'], c.name, v, ref, bool(x.get('any_order')))})"
                                     for v in vals) + ")"
        if op in CONTAINS_OPS:
            if not vals:
                raise QueryError(f"Bộ lọc trên {c.display_name or c.name} chưa có giá trị.")
            likes = " OR ".join(f"positionCaseInsensitiveUTF8(toString({ref}), {dq.literal(v, 'String')}) > 0" for v in vals)
            return f"(NOT ({likes}))" if op == "NOT CONTAINS" else f"({likes})"
        try:
            cond = dq.build_condition(d.domain, c.name, c.data_type or "String", op, vals)
        except dq.QueryError as exc:
            raise QueryError(str(exc)) from exc
        qc = _qualify(cond, alias[x["table"]])
        if qc is None:
            raise QueryError(f"Không dịch được bộ lọc trên {c.name}.")
        return f"({qc})"

    where: list[str] = [filter_sql(x) for x in flts]
    # bộ lọc quyền: AND các nhóm; mỗi nhóm OR các chính sách cho phép; mỗi chính sách AND các bộ lọc của nó
    for grp in (scope.groups if scope else []):
        alts = ["(" + " AND ".join(filter_sql(f) for f in alt) + ")" for alt in grp]
        where.append(alts[0] if len(alts) == 1 else "(" + " OR ".join(alts) + ")")
    for t, f in seg_defs:
        cond = _qualify(f["expr"], alias[t])
        if cond is None:
            raise QueryError(f"Không dịch được điều kiện lọc {t}.{f['name']}.")
        where.append(f"({cond})")
    for r in rule_defs:
        # điều kiện đã duyệt của quy tắc — đúng cột, phép so, ngưỡng; không để LLM tự viết lại
        parts = []
        for c in r["conditions"]:
            cond = _qualify(c["expr"], alias[c["table"]])
            if cond is None:
                raise QueryError(f"Không dịch được điều kiện của quy tắc {r['name']}.")
            parts.append(f"({cond})")
        where.append("(" + (" OR " if r.get("combine") == "OR" else " AND ").join(parts) + ")")

    def default_sql(added: list[dict]) -> list[str]:
        out = []
        for v in added:
            col = d.tables[v["table"]].column(v["column"])
            vals = v["value"] if isinstance(v["value"], list) else [v["value"]]
            lits = [col.literal(x) for x in vals]
            ref = f"{alias[v['table']]}.{_q(v['column'])}"
            out.append(f"({ref} = {lits[0]})" if len(lits) == 1 else f"({ref} IN ({', '.join(lits)}))")
        return out

    def metric_sql(m: dict | None) -> list[str]:
        out = []
        for n in (m or {}).get("default_filters") or []:
            f = next((f for f in rt.filters or [] if f.get("name") == n), None)
            cond = _qualify(f["expr"], "t0") if f and f.get("expr") else None
            if cond is None:
                raise QueryError(f"Chỉ tiêu {m['name']} dùng điều kiện lọc {n} đã bị xoá.")
            out.append(f"({cond})")
        return out

    # gom chỉ tiêu cùng bộ điều kiện riêng vào một câu
    groups: dict[tuple, list[dict]] = {}
    extra: dict[tuple, list[str]] = {}
    for m in metrics:
        conds = metric_sql(m) + default_sql(defaults[m["name"]])
        groups.setdefault(tuple(conds), []).append(m)
        extra[tuple(conds)] = conds
    filter_label = {(t.name, f.get("name")): f.get("description") or f.get("name")
                    for t in d.tables.values() for f in t.filters or []}
    for m in metrics:
        columns.append({
            "key": f"m:{m['name']}", "alias": m["name"] if chatbot else f"m:{m['name']}",
            "label": m.get("label") or m["name"], "metric": m["name"], "kind": "measure", "numeric": True,
            "always": [filter_label.get((root, n), n) for n in m.get("default_filters") or []],
            "subject_always": sorted({filter_label.get((v["table"], v.get("filter")), v.get("filter") or v["column"])
                                      for v in defaults[m["name"]]}),
        })

    sort = q.get("sort") or {}
    keys = [c["key"] for c in columns]
    sort_key = sort.get("key") if sort.get("key") in keys else next((k for k in keys if k.startswith("m:")), keys[0])
    desc = (sort.get("dir") or ("desc" if sort_key.startswith("m:") else "asc")) == "desc"
    alias_of = {c["key"]: c["alias"] for c in columns}
    limit = q.get("limit")
    with_ties = bool(q.get("with_ties"))
    calcs = [c for c in q.get("calcs") or [] if c.get("type") in ("pct_total", "change")] if chatbot else []
    change = next((c for c in calcs if c["type"] == "change" and 0 <= int(c.get("dim", -1)) < len(dim_sql)), None)
    outer = q.get("outer_filter") if chatbot else None

    def time_order(i: int, by: str | None) -> str:
        """Biểu thức xếp theo thời gian của cột chia nhóm thứ i: chính cột đó, hoặc cột xếp của nó (tên kỳ → mã kỳ, như
        order_by_field của Looker) — cột xếp không nằm trong GROUP BY nên lấy min(), một tên kỳ ứng đúng một mã kỳ."""
        c = columns[i]
        if not by or by == c["column"]:
            return _q(c["alias"])
        col = col_of(c["table"], by)
        return f"min({alias[c['table']]}.{_q(col.name)})"

    def sql_for(ms: list[dict], own: list[str], cap: int | None, ordered: bool, pushed: dict | None = None) -> str:
        sel = [f"{ref} AS {_q(columns[i]['alias'])}" for i, ref in enumerate(dim_sql)]
        for m in ms:
            expr = (pushed or {}).get(m["name"]) or ("count()" if m["name"] == ROW_COUNT else _qualify(m["expr"], "t0"))
            if expr is None:
                raise QueryError(f"Không dịch được công thức của chỉ tiêu {m['name']}.")
            sel.append(f"{expr} AS {_q(m['name'] if chatbot else 'm:' + m['name'])}")
        if calcs and ms and dim_sql:
            # Phép tính sau tổng hợp trên chỉ tiêu đầu (window function chạy sau GROUP BY, trước ORDER BY / LIMIT nên
            # tổng là tổng MỌI nhóm, kể cả nhóm bị cắt ở LIMIT).
            m0 = _q(ms[0]["name"])
            if any(c["type"] == "pct_total" for c in calcs):
                sel.append(f"round({m0} * 100.0 / nullIf(sum({m0}) OVER (), 0), 2) AS `ti_trong_phan_tram`")
            if change:
                order_by = time_order(int(change["dim"]), change.get("sort"))
                sel.append(f"lagInFrame(toNullable({m0}), 1, NULL) OVER (ORDER BY {order_by} ASC "
                           "ROWS BETWEEN 1 PRECEDING AND CURRENT ROW) AS `ky_truoc`")
                sel.append(f"{m0} - `ky_truoc` AS `chenh_lech`")
                sel.append("round(`chenh_lech` * 100.0 / nullIf(`ky_truoc`, 0), 2) AS `ti_le_thay_doi_phan_tram`")
        sql = f"SELECT {', '.join(sel)}\nFROM {_q(root)} AS t0"
        if joins:
            sql += "\n" + "\n".join(joins)
        conds = own + where
        if conds:
            sql += "\nWHERE " + "\n  AND ".join(conds)
        if dim_sql:
            sql += "\nGROUP BY " + ", ".join(dim_sql)
        if chatbot:
            time_dim = q.get("order_by_dim")
            if change and ms:  # so với kỳ trước: xếp theo kỳ tăng dần, không cắt top
                sql += f"\nORDER BY {time_order(int(change['dim']), change.get('sort'))} ASC"
            elif time_dim is not None and 0 <= int(time_dim) < len(dim_sql) and not cap:
                # chuỗi thời gian (theo tháng / quý / năm / học kỳ) mà câu hỏi không đòi xếp hạng: theo thời gian tăng dần
                sql += f"\nORDER BY {time_order(int(time_dim), q.get('order_by_col'))} ASC"
            # như compile_plan cũ: chỉ xếp khi có chia nhóm, xếp theo chỉ tiêu (WITH TIES tính trên đúng khoá này)
            elif dim_sql and ms:
                sql += f"\nORDER BY {_q(ms[0]['name'])} {'DESC' if desc else 'ASC'}"
                if cap and not outer:
                    sql += f"\nLIMIT {int(cap)}" + (" WITH TIES" if with_ties else "")
            if outer and 0 <= int(outer.get("dim", -1)) < len(dim_sql) and outer.get("values"):
                # lọc sau khi tính tỉ trọng: tử số là nhóm được hỏi, mẫu số là tổng mọi nhóm
                c = columns[int(outer["dim"])]
                col = d.tables[c["table"]].column(c["column"])
                lits = ", ".join(col.literal(v) for v in outer["values"])
                sql = f"SELECT *\nFROM (\n{sql}\n) AS q\nWHERE {_q(c['alias'])} IN ({lits})"
            return sql
        if ordered:
            by = [f"{_q(alias_of[sort_key])} {'DESC' if desc else 'ASC'}"]
            by += [_q(alias_of[f"d{i}"]) for i in range(len(dim_sql)) if f"d{i}" != sort_key]
            sql += "\nORDER BY " + ", ".join(by)
        if cap:
            sql += f"\nLIMIT {int(cap)}"
        return sql

    statements: list[tuple[str, list[str]]] = []
    merge_cap = q.get("merge_cap")
    if len(groups) > 1 and q.get("single", chatbot):
        # Nhiều chỉ tiêu khác điều kiện riêng → một câu: điều kiện riêng đẩy vào trong phép gom (countIf / sumIf…).
        pushed: dict[str, str] = {}
        for key, ms in groups.items():
            for m in ms:
                base = "count()" if m["name"] == ROW_COUNT else _qualify(m["expr"], "t0")
                own = extra[key]
                expr = base if not own or base is None else push_condition(base, " AND ".join(own))
                if expr is None:
                    raise QueryError(f"Không gộp được chỉ tiêu {m['name']} vào cùng câu với chỉ tiêu khác điều kiện.")
                pushed[m["name"]] = expr
        statements.append((sql_for(metrics, [], limit, True, pushed), [m["name"] for m in metrics]))
        return Built(root=root, columns=columns, statements=statements, dim_count=len(dim_sql), sort_key=sort_key,
                     desc=desc, defaults=defaults, notes=notes, seg_defs=seg_defs, metrics=metrics,
                 access=scope.notes if scope else [])
    if len(groups) <= 1:
        ms = next(iter(groups.values()), [])
        own = next(iter(extra.values()), None)
        if own is None:  # chỉ có phân nhóm: áp mặc định của chủ đề như một câu liệt kê
            own = default_sql(defaults.get("", []))
        statements.append((sql_for(ms, own, limit, True), [m["name"] for m in ms]))
    else:
        for key, ms in groups.items():
            statements.append((sql_for(ms, extra[key], merge_cap, False), [m["name"] for m in ms]))

    return Built(root=root, columns=columns, statements=statements, dim_count=len(dim_sql), sort_key=sort_key,
                 desc=desc, defaults=defaults, notes=notes, seg_defs=seg_defs, metrics=metrics,
                 access=scope.notes if scope else [])


def listing_root(d: Dictionary, tables: list[str]) -> str | None:
    """Bảng gốc cho câu liệt kê / tra một đối tượng: bảng đầu tiên (theo thứ tự ưu tiên) mà từ đó nối được tới mọi bảng
    còn lại theo chiều nhiều → một — "danh sách sinh viên học lực xuất sắc" → KqhtTichLuy (→ SinhVien → Nganh)."""
    need = set(tables)
    for t in dict.fromkeys(tables):
        if t in d.tables and _join_tree(d, t, need - {t}) is not None:
            return t
    for t in d.tables:  # bảng ngoài danh sách nối được tới tất cả (bảng cầu)
        if _join_tree(d, t, need - {t}) is not None and need - {t}:
            return t
    return None


def _merge_values(values: list[dict]) -> list[dict]:
    """Điều kiện "=" / "chứa" của phiếu → bộ lọc của bộ máy; cùng cột (cùng kiểu khớp) thì gộp, bỏ trùng."""
    merged: dict[tuple[str, str, bool], list[Any]] = {}
    any_order = {(v["table"], v["column"]) for v in values if v.get("any_order")}
    for v in values:
        k = (v["table"], v["column"], v.get("match") == "contains")
        items = v["value"] if isinstance(v["value"], list) else [v["value"]]
        have = merged.setdefault(k, [])
        have += [x for x in items if value_key(x) not in {value_key(y) for y in have}]
    return [{"table": t, "column": c, "op": "NAME" if contains else "IN", "values": items, "any_order": (t, c) in any_order}
            for (t, c, contains), items in merged.items()]


def from_plan(plan: dict, d: Dictionary) -> dict | None:
    """
    Phiếu kế hoạch của chatbot (semantic_plan) → truy vấn của bộ máy. None nếu phiếu không dịch được bằng code.

    Dạng phiếu dịch được:
      - có chỉ tiêu (một hoặc nhiều; nhiều bảng thì trả {"parts": [...]} — mỗi bảng một truy vấn, ghép theo cột chia nhóm);
      - có quy tắc đếm ("bao nhiêu sinh viên học lực xuất sắc") — điều kiện quy tắc thành bộ lọc;
      - liệt kê (plan["columns"]) — chỉ có cột, không phép gom;
      - quy tắc hỏi về MỘT đối tượng (rule_mode = entity) — lấy đúng các cột điều kiện của đối tượng đó để code so ngưỡng.
    Bộ lọc: điều kiện "=" / "chứa" (values, invalid_values) và phép so (comparisons: > >= < <= !=).
    """
    if plan.get("clarification") or plan.get("unanswerable"):
        return None
    values = (plan.get("values") or []) + (plan.get("invalid_values") or [])
    comparisons = [{"table": c["table"], "column": c["column"], "op": c["op"],
                    "values": c["value"] if isinstance(c["value"], list) else [c["value"]]}
                   for c in plan.get("comparisons") or []]
    group = [{"table": g["table"], "column": g["column"], "grain": g.get("grain")} for g in plan.get("group_by") or []]
    rule = d.rule(plan["rule"]) if plan.get("rule") else None
    rules = [rule["name"]] if rule and plan.get("rule_mode") != "entity" else []
    filter_tables = [v["table"] for v in values] + [c["table"] for c in comparisons]
    rule_tables = [c["table"] for c in rule["conditions"]] if rule else []

    def listing(cols: list[dict]) -> dict | None:
        root = listing_root(d, [c["table"] for c in cols] + rule_tables + filter_tables)
        if root is None:
            return None
        return {"root": root, "metrics": [], "dimensions": cols, "filters": _merge_values(values) + comparisons,
                "segments": [], "rules": rules, "apply_defaults": False, "naming": "chatbot",
                "limit": None, "with_ties": False}

    if rule and plan.get("rule_mode") == "entity":
        # Câu hỏi về một đối tượng ("sinh viên B21… có bị cảnh báo không"): SELECT đúng các cột điều kiện của quy tắc
        # (tên cột thật — answer_notes so ngưỡng theo tên cột), lọc đúng đối tượng; không lọc theo điều kiện quy tắc.
        cols = list({(c["table"], c["column"]): {"table": c["table"], "column": c["column"]}
                     for c in rule["conditions"] if c.get("column")}.values())
        return listing(cols) if values else None
    metric = plan.get("metric")
    if not metric:
        cols = [{"table": c["table"], "column": c["column"]} for c in plan.get("columns") or []]
        return listing(cols) if cols else None
    found = d.metric(metric)
    if not found or not found[1].get("expr"):
        return None
    names = [metric] + [n for n in (plan.get("metrics") or []) if n != metric]
    roots: dict[str, list[str]] = {}
    for n in names:
        f2 = d.metric(n)
        if not f2 or not f2[1].get("expr"):
            return None
        roots.setdefault(f2[0].name, []).append(n)
    multi = len(names) > 1
    if multi:
        # Nhiều chỉ tiêu: điều kiện mặc định của chủ đề tính lại cho TỪNG chỉ tiêu (chỉ tiêu được miễn / tự lọc cột đó
        # thì không áp) — như trang Khám phá; node schema đã thêm mặc định của chỉ tiêu chính vào values thì bỏ ra.
        # Chỉ tiêu chính tự lọc cột của mặc định (so_sinh_vien lọc Đang học) thì node schema đã nhả cho cả câu — nhưng
        # chỉ tiêu bổ sung (ty_le_nu) vẫn cần, nên luôn tính lại; chỉ bỏ hẳn khi câu hỏi có từ nhả ("toàn bộ").
        values = [v for v in values if v.get("source") != "default"]
    filters = _merge_values(values) + comparisons

    def query(root: str, ms: list[str], ordered: bool) -> dict:
        return {
            "root": root,
            "metrics": ms,
            "dimensions": group,
            "filters": filters,
            "segments": [],
            "rules": rules,
            # một chỉ tiêu: mặc định của chủ đề đã được node schema thêm vào values (source = default)
            "apply_defaults": multi and not plan.get("release_word"),
            "sort": {"key": f"m:{ms[0]}", "dir": "asc" if plan.get("order") == "asc" else "desc"},
            "limit": int(plan["top_n"]) if ordered and plan.get("top_n") else None,
            "with_ties": ordered and bool(plan.get("top_n")),
            "naming": "chatbot",
        }

    sorts = time_sorts(d)
    if not plan.get("order") and not plan.get("top_n"):
        # chia nhóm theo thời gian, không xếp hạng → xếp theo thời gian (cột ngày có độ mịn, cột kỳ / năm, tên kỳ)
        time_i = next((i for i, g in enumerate(group) if g.get("grain") or (g["table"], g["column"]) in sorts), None)
    else:
        time_i = None
    if len(roots) == 1:
        q1 = _apply_calc(d, plan, query(found[0].name, names, True), values)
        if time_i is not None:
            q1["order_by_dim"] = time_i
            g = group[time_i]
            by = sorts.get((g["table"], g["column"]))
            if by and by != g["column"]:
                q1["order_by_col"] = by   # tên kỳ xếp theo mã kỳ (order_by_field của Looker)
        return q1
    # Chỉ tiêu ở nhiều bảng ("số sinh viên và GPA trung bình theo ngành"): mỗi bảng gom riêng rồi ghép theo cột chia nhóm
    # — như Looker (symmetric aggregates) / Cube (nhiều cube trong một view): nối thẳng hai bảng rồi đếm sẽ bị nhân dòng.
    parts = [query(root, ms, False) for root, ms in roots.items()]
    return {"parts": parts, "metrics": names, "order": "asc" if plan.get("order") == "asc" else "desc",
            "top_n": int(plan["top_n"]) if plan.get("top_n") else None}


def _apply_calc(d: Dictionary, plan: dict, q: dict, values: list[dict]) -> dict:
    """Phép tính sau tổng hợp của phiếu (plan["calc"]) → calcs / outer_filter của truy vấn.
      percent_of_total + of (Bảng.cột): "CNTT chiếm bao nhiêu %" — bỏ điều kiện CNTT khỏi WHERE, chia theo cột đó,
        tính tỉ trọng trên tổng mọi nhóm rồi mới lọc lấy CNTT; không có of mà có chia nhóm thì tỉ trọng từng nhóm.
      change_vs_previous: so với kỳ trước theo cột kỳ / năm đang chia nhóm (thời gian do node schema dịch)."""
    calc = plan.get("calc") or {}
    kind = calc.get("type")
    if kind == "percent_of_total":
        of = calc.get("of") or {}
        key = (of.get("table"), of.get("column"))
        picked = [v for v in values if (v["table"], v["column"]) == key and v.get("match") != "contains"]
        if of and picked:
            items = [x for v in picked for x in (v["value"] if isinstance(v["value"], list) else [v["value"]])]
            rest = [v for v in values if v not in picked]
            q["filters"] = _merge_values(rest) + [f for f in q["filters"] if f["op"] not in ("IN", "NAME")]
            dims = q["dimensions"]
            if not any((g["table"], g["column"]) == key for g in dims):
                dims = dims + [{"table": key[0], "column": key[1], "grain": None}]
            q["dimensions"] = dims
            q["outer_filter"] = {"dim": next(i for i, g in enumerate(dims) if (g["table"], g["column"]) == key),
                                 "values": items}
        if q["dimensions"]:
            q["calcs"] = [{"type": "pct_total"}]
    elif kind == "change_vs_previous":
        sorts = time_sorts(d)
        i = next((i for i, g in enumerate(q["dimensions"]) if (g["table"], g["column"]) in sorts), None)
        if i is not None:
            g = q["dimensions"][i]
            by = sorts[(g["table"], g["column"])]
            q["calcs"] = [{"type": "change", "dim": i, **({"sort": by} if by != g["column"] else {})}]
    return q


def time_sorts(d: Dictionary) -> dict[tuple[str, str], str]:
    """Cột kỳ / năm dùng làm trục thời gian → cột để xếp theo thời gian, như order_by_field của Looker: cột kỳ / năm khai
    ở bảng (tab Thời gian) và cột mã kỳ / năm của bảng lịch xếp theo chính nó; cột TÊN kỳ của bảng lịch ("Học kỳ 1 Năm
    học 2025 - 2026") xếp theo mã kỳ — xếp theo chữ thì "Học kỳ 2 … 2023" đứng sau "Học kỳ 1 … 2025"."""
    from config import get_settings

    out = {(t.period["table"], t.period["column"]): t.period["column"] for t in d.tables.values() if t.period}
    cal = get_settings().SEMANTIC_CALENDARS.get(d.domain, {})
    if cal.get("table") in d.tables:
        for key in ("year", "code"):
            if cal.get(key):
                out[(cal["table"], cal[key])] = cal[key]
        if cal.get("label") and cal.get("code"):
            out[(cal["table"], cal["label"])] = cal["code"]
    return out


def build_parts(d: Dictionary, q: dict, with_access: bool = False):
    """Truy vấn nhiều bảng gốc (from_plan → {"parts"}) thành MỘT câu: mỗi phần một câu con đã gom, nối theo cột chia
    nhóm (không chia nhóm thì ghép ngang). Thiếu nhóm ở phần nào thì chỉ tiêu của phần đó là NULL, không thành 0."""
    built = [build(d, p) for p in q["parts"]]
    if any(len(b.statements) != 1 for b in built):
        raise QueryError("Một phần của truy vấn nhiều bảng không gộp được thành một câu.")
    dims = [c["alias"] for c in built[0].columns if c["kind"] == "dimension"]
    if any([c["alias"] for c in b.columns if c["kind"] == "dimension"] != dims for b in built):
        raise QueryError("Các phần của truy vấn nhiều bảng chia nhóm khác nhau.")
    sel = [_q(a) for a in dims] + [f"p{i}.{_q(n)} AS {_q(n)}" for i, b in enumerate(built) for n in b.statements[0][1]]
    sql = f"SELECT {', '.join(sel)}\nFROM (\n{built[0].statements[0][0]}\n) AS p0"
    for i, b in enumerate(built[1:], start=1):
        sub = f"(\n{b.statements[0][0]}\n) AS p{i}"
        sql += f"\nLEFT JOIN {sub} USING ({', '.join(_q(a) for a in dims)})" if dims else f"\nCROSS JOIN {sub}"
    first = q["metrics"][0]
    if dims:
        sql += f"\nORDER BY {_q(first)} {'ASC' if q.get('order') == 'asc' else 'DESC'}"
    # LIMIT ghi sẵn (bước chạy chỉ thêm LIMIT khi câu chưa có) để SETTINGS đứng cuối câu đúng cú pháp ClickHouse.
    sql += f"\nLIMIT {int(q['top_n'])}" + (" WITH TIES" if dims else "") if q.get("top_n") else "\nLIMIT 1000"
    sql += "\nSETTINGS join_use_nulls = 1"
    if with_access:  # kèm giới hạn theo quyền đã áp ở từng phần (chữ, cho phần giải thích)
        return sql, list(dict.fromkeys(n for b in built for n in b.access))
    return sql
