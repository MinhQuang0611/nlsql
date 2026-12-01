"""
Lint câu SQL theo từ điển nghiệp vụ — chạy ở node sql_check sau EXPLAIN, không gọi LLM.

Kế hoạch (state.semantic_plan) đã kiểm với từ điển, nhưng LLM ở sql_gen vẫn tự gõ lại thành SQL nên
có thể chép sai mã, quên điều kiện mặc định của chỉ tiêu, nối nhầm cột. EXPLAIN chỉ kiểm cú pháp.
Ở đây sqlglot tách SQL thành cấu trúc rồi code so với kế hoạch và từ điển:

  1. mỗi giá trị lọc trong kế hoạch phải có trong SQL (đúng cột, đúng giá trị);
  2. điều kiện "luôn lọc" của chỉ tiêu trong kế hoạch phải có;
  3. giá trị lọc (= / IN) trên cột danh sách đóng phải thuộc danh sách;
  4. JOIN giữa hai bảng đã khai mà có quan hệ đã duyệt thì phải dùng đúng quan hệ đó;
  5. SUM / AVG / MIN / MAX trên cột đo lường phải nằm trong phép gộp cho phép;
  6. không SELECT cột cá nhân ra từng dòng (đếm, lọc, gom nhóm theo nó thì được);
  8. không JOIN bảng mà không dùng cột nào của nó (làm lặp / mất dòng);
  9. không vừa GROUP BY cột X vừa gộp có điều kiện trên X (countIf(X = …) ra 0 ở nhóm khác);
  7. quy tắc có điều kiện trong kế hoạch: câu đếm phải chứa đúng điều kiện (cột, phép so, ngưỡng) của quy
     tắc; câu hỏi về một đối tượng phải SELECT đủ các cột trong điều kiện để code tự so ngưỡng.

Chỉ chặn khi CHẮC CHẮN sai. Cột không rõ thuộc bảng nào, câu sqlglot không đọc được, bảng chưa khai
→ bỏ qua: chặn nhầm một câu đúng tệ hơn để lọt một câu mà các bước sau còn bắt được.
Lọc qua cột nối tương đương (SinhVien.maNganh thay cho Nganh.ma, có quan hệ đã duyệt) được tính là đúng.
Giá trị kế hoạch ghi lọc kiểu "chứa" (cột chữ tự do như họ tên) thì ILIKE / LIKE có chứa giá trị đó là đúng.
"""
from __future__ import annotations

import logging
from typing import Any

import sqlglot
from sqlglot import exp

from semantic.dictionary import PII_PROTECTION, Dictionary, value_key
from semantic.ranking import strip_ties
from utils.text_norm import normalize

logger = logging.getLogger(__name__)

_AGG = {exp.Sum: "SUM", exp.Avg: "AVG", exp.Min: "MIN", exp.Max: "MAX"}
_CMP = {exp.GT: ">", exp.GTE: ">=", exp.LT: "<", exp.LTE: "<=", exp.NEQ: "!="}
_FLIP = {">": "<", ">=": "<=", "<": ">", "<=": ">=", "!=": "!="}
_NO_VALUE = object()


def _literal(node: exp.Expression) -> Any:
    if isinstance(node, exp.Literal):
        if node.is_string:
            return node.this
        number = float(node.this)
        return int(number) if number.is_integer() else number
    if isinstance(node, exp.Neg) and isinstance(node.this, exp.Literal) and not node.this.is_string:
        value = _literal(node.this)
        return -value
    return _NO_VALUE


def _show(value: Any) -> str:
    return str(value) if isinstance(value, (int, float)) else f"'{value}'"


class _Query:
    """Bảng, bí danh và các điều kiện = / IN của một câu SQL, cột đã quy về (bảng, cột) thật."""

    def __init__(self, tree: exp.Expression, d: Dictionary):
        self.tree, self.d = tree, d
        ctes = {c.alias_or_name for c in tree.find_all(exp.CTE)}
        self.alias: dict[str, str] = {}
        for t in tree.find_all(exp.Table):
            if t.name and t.name not in ctes:
                self.alias[t.alias_or_name] = t.name
                self.alias.setdefault(t.name, t.name)
        self.tables = set(self.alias.values())
        self.values: dict[tuple[str, str], set[str]] = {}      # (bảng, cột) → giá trị đã lọc bằng = / IN
        self.raw: dict[tuple[str, str], list[Any]] = {}
        for node in tree.find_all(exp.EQ, exp.In):
            for col, vals in self._equality(node):
                self.values.setdefault(col, set()).update(value_key(v) for v in vals)
                self.raw.setdefault(col, []).extend(vals)
        self.likes: dict[tuple[str, str], list[str]] = {}               # (bảng, cột) → mẫu LIKE / ILIKE
        for node in tree.find_all(exp.Like, exp.ILike):
            if isinstance(node.this, exp.Column) and isinstance(node.expression, exp.Literal) and node.expression.is_string:
                col = self.resolve(node.this)
                if col:
                    self.likes.setdefault(col, []).append(node.expression.this)
        self.compares: dict[tuple[str, str], set[tuple[str, str]]] = {}   # (bảng, cột) → {(phép so, giá trị)}
        for cls, op in _CMP.items():
            for node in tree.find_all(cls):
                for side, other, o in ((node.left, node.right, op), (node.right, node.left, _FLIP[op])):
                    if isinstance(side, exp.Column) and _literal(other) is not _NO_VALUE:
                        col = self.resolve(side)
                        if col:
                            self.compares.setdefault(col, set()).add((o, value_key(_literal(other))))
        self.selected: set[tuple[str, str]] = set()
        as_name: dict[str, set[tuple[str, str]]] = {}   # bí danh trong SELECT → cột thật ("gioiTinh AS gt")
        for select in tree.find_all(exp.Select):
            for proj in select.expressions:
                cols = {r for r in (self.resolve(c) for c in proj.find_all(exp.Column)) if r}
                self.selected |= cols
                if isinstance(proj, exp.Alias):
                    as_name.setdefault(proj.alias, set()).update(cols)
        self.grouped: set[tuple[str, str]] = set()        # (bảng, cột) có trong GROUP BY
        for group in tree.find_all(exp.Group):
            for e in group.expressions:
                for col in e.find_all(exp.Column):
                    r = self.resolve(col)
                    if r:
                        self.grouped.add(r)
                    elif not col.table and col.name in as_name:
                        self.grouped |= as_name[col.name]

    def resolve(self, col: exp.Column) -> tuple[str, str] | None:
        if col.table:
            table = self.alias.get(col.table)
            return (table, col.name) if table else None
        # Cột không ghi bảng: chỉ quy về bảng khi đúng một bảng đã khai trong câu có cột này.
        owners = [t for t in self.tables if t in self.d.tables and self.d.tables[t].column(col.name)]
        return (owners[0], col.name) if len(owners) == 1 else None

    def _equality(self, node: exp.Expression):
        if isinstance(node, exp.In) and isinstance(node.this, exp.Column) and not node.args.get("query"):
            col = self.resolve(node.this)
            vals = [_literal(e) for e in node.expressions]
            if col and vals and all(v is not _NO_VALUE for v in vals):
                yield col, vals
        elif isinstance(node, exp.EQ):
            for side, other in ((node.left, node.right), (node.right, node.left)):
                if isinstance(side, exp.Column):
                    value = _literal(other)
                    col = self.resolve(side)
                    if col and value is not _NO_VALUE:
                        yield col, [value]

    def grouped_on(self, table: str, column: str) -> bool:
        """Có GROUP BY theo cột này (tính cả cột nối tương đương qua quan hệ đã duyệt)."""
        if (table, column) in self.grouped:
            return True
        return any(((r.from_table, r.from_column) == (table, column) and (r.to_table, r.to_column) in self.grouped)
                   or ((r.to_table, r.to_column) == (table, column) and (r.from_table, r.from_column) in self.grouped)
                   for r in self.d.relationships)

    def filtered(self, table: str, column: str) -> set[str]:
        """Giá trị đã lọc trên cột, tính cả cột nối tương đương qua quan hệ đã duyệt."""
        out = set(self.values.get((table, column), set()))
        for r in self.d.relationships:
            if (r.from_table, r.from_column) == (table, column):
                out |= self.values.get((r.to_table, r.to_column), set())
            if (r.to_table, r.to_column) == (table, column):
                out |= self.values.get((r.from_table, r.from_column), set())
        return out


def _need_values(q: _Query, table: str, column: str, values: list[Any], why: str) -> str | None:
    have = q.filtered(table, column)
    missing = [v for v in values if value_key(v) not in have]
    if not missing:
        return None
    want = ", ".join(_show(v) for v in values)
    got = sorted(q.values.get((table, column), set()))
    detail = f" (SQL đang lọc {', '.join(got)})" if got else ""
    return f"Thiếu điều kiện {table}.{column} {'IN (' + want + ')' if len(values) > 1 else '= ' + want} {why}{detail}."


def _same_column_groups(plan: dict) -> dict[tuple[str, str], list[dict]]:
    """
    Các cụm kế hoạch cùng lọc MỘT cột ("nam và nữ" → gioiTinh = 'Nam', gioiTinh = 'Nữ'). Một cột không thể bằng hai
    giá trị cùng lúc, nên chúng là "một trong các giá trị" (IN) hoặc "tách theo từng giá trị" (GROUP BY), không phải AND.
    """
    groups: dict[tuple[str, str], list[dict]] = {}
    for v in (plan.get("values") or []) + (plan.get("invalid_values") or []):
        if v.get("match") != "contains":
            groups.setdefault((v["table"], v["column"]), []).append(v)
    return {k: vs for k, vs in groups.items() if len(vs) > 1}


def _check_plan(q: _Query, d: Dictionary, plan: dict) -> list[str]:
    issues = []
    for (table, column), vs in _same_column_groups(plan).items():
        vals = []
        for v in vs:
            for x in v["value"] if isinstance(v["value"], list) else [v["value"]]:
                if value_key(x) not in {value_key(y) for y in vals}:
                    vals.append(x)
        t = d.tables.get(table)
        c = t.column(column) if t else None
        # Cột danh sách đóng (giới tính, trạng thái): GROUP BY cho ra đủ từng giá trị, đúng ý "bao nhiêu nam và nữ".
        # Cột mở (mã ngành: hàng chục giá trị) thì phải lọc IN, không thì các giá trị được hỏi lẫn giữa cả trăm dòng.
        if c is not None and c.enum_values() and q.grouped_on(table, column):
            continue
        phrases = ", ".join(f'"{v["phrase"]}"' for v in vs)
        how = f", hoặc GROUP BY {table}.{column} để tách từng giá trị" if c is not None and c.enum_values() else ""
        issue = _need_values(q, table, column, vals,
                             f"theo kế hoạch (cụm {phrases}; một cột không thể bằng nhiều giá trị cùng lúc — lọc IN{how})")
        if issue:
            issues.append(issue)
    multi = set(_same_column_groups(plan))
    # Tỉ trọng của một nhóm ("CNTT chiếm bao nhiêu %"): điều kiện của nhóm đó CỐ Ý không nằm trong WHERE (mẫu số là tổng
    # mọi nhóm) mà lọc ở lớp ngoài sau khi tính — chỉ cần SQL có chia theo cột đó.
    of = ((plan.get("calc") or {}).get("of") or {}) if (plan.get("calc") or {}).get("type") == "percent_of_total" else {}
    share_col = (of.get("table"), of.get("column")) if of.get("table") else None
    for v in (plan.get("values") or []) + (plan.get("invalid_values") or []):
        if (v["table"], v["column"]) in multi and v.get("match") != "contains":
            continue  # đã kiểm theo nhóm ở trên
        if share_col and (v["table"], v["column"]) == share_col and q.grouped_on(*share_col):
            continue
        t = d.tables.get(v["table"])
        if t and t.column(v["column"]) is None:
            continue  # cột không tồn tại (kế hoạch cũ / lỗi chọn cột): không bắt SQL lọc cột không có
        vals = v["value"] if isinstance(v["value"], list) else [v["value"]]
        if all(x is None or (isinstance(x, str) and not x.strip("%").strip()) for x in vals):
            continue  # giá trị rỗng trong kế hoạch: không bắt SQL lọc rỗng
        if v.get("match") == "contains":
            want = normalize(str(v["value"]))
            pats = q.likes.get((v["table"], v["column"]), [])
            if any(want in normalize(pt) for pt in pats) or value_key(v["value"]) in q.filtered(v["table"], v["column"]):
                continue
            if d.is_person_name(v["table"], v["column"]) and want.split() and all(
                    any(w in normalize(pt) for pt in pats) for w in want.split()):
                continue  # họ tên lọc từng chữ, không theo thứ tự ("Nam" và "Hoàng")
            issues.append(f"Thiếu điều kiện {v['table']}.{v['column']} ILIKE '%{v['value']}%' theo kế hoạch "
                          f"(cụm \"{v['phrase']}\").")
            continue
        issue = _need_values(q, v["table"], v["column"], vals, f'theo kế hoạch (cụm "{v["phrase"]}")')
        if issue:
            issues.append(issue)
    rule = d.rule(plan["rule"]) if plan.get("rule") else None
    if rule and plan.get("rule_mode") == "entity":
        for c in rule["conditions"]:
            if (c["table"], c["column"]) not in q.selected:
                issues.append(f'Câu hỏi về một đối tượng theo quy tắc {rule["name"]}: phải SELECT cột '
                              f"{c['table']}.{c['column']} để hệ thống so với ngưỡng.")
    elif rule:
        for c in rule["conditions"]:
            vals = c.get("values") or []
            if c["op"] in ("=", "IN"):
                issue = _need_values(q, c["table"], c["column"], vals, f"— điều kiện của quy tắc {rule['name']}")
            elif c["op"] in _FLIP and vals:
                ok = (c["op"], value_key(vals[0])) in q.compares.get((c["table"], c["column"]), set())
                issue = None if ok else (f"Thiếu điều kiện {c['table']}.{c['expr']} của quy tắc {rule['name']} "
                                         "(phải giữ đúng cột, phép so và ngưỡng đã duyệt).")
            else:
                issue = None  # NOT IN / IS NULL: không kiểm
            if issue:
                issues.append(issue)
    if plan.get("metric"):
        for dc in d.default_comparisons(plan["metric"]):
            if (dc["op"], value_key(dc["value"])) not in q.compares.get((dc["table"], dc["column"]), set()):
                issues.append(f"Thiếu điều kiện {dc['table']}.{dc['column']} {dc['op']} {dc['value']} — điều kiện luôn lọc "
                              f"{dc['filter']} của chỉ tiêu {plan['metric']}.")
        for dc in d.default_conditions(plan["metric"]):
            issue = _need_values(q, dc["table"], dc["column"], dc["values"],
                                 f"— điều kiện luôn lọc {dc['filter']} của chỉ tiêu {plan['metric']}")
            if issue:
                issues.append(issue)
    return issues


def _check_closed_lists(q: _Query, d: Dictionary, plan: dict | None) -> list[str]:
    allowed_missing = {(v["table"], v["column"], value_key(x))
                       for v in (plan or {}).get("invalid_values") or []
                       for x in (v["value"] if isinstance(v["value"], list) else [v["value"]])}
    issues = []
    for (table, column), vals in q.raw.items():
        t = d.tables.get(table)
        c = t.column(column) if t else None
        if not c or not c.enum_values():
            continue
        ok = {value_key(v) for v in c.enum_values()} | set(c.value_aliases)
        for v in dict.fromkeys(vals):
            if value_key(v) not in ok and (table, column, value_key(v)) not in allowed_missing:
                shown = " | ".join(_show(x) for x in c.enum_values()[:20])
                issues.append(f"Giá trị {_show(v)} không có trong danh sách đóng của {table}.{column}: {shown}.")
    return issues


def _check_joins(q: _Query, d: Dictionary) -> list[str]:
    approved: dict[frozenset, set[frozenset]] = {}
    for r in d.relationships:
        pair = frozenset((r.from_table, r.to_table))
        approved.setdefault(pair, set()).add(frozenset(((r.from_table, r.from_column), (r.to_table, r.to_column))))
    issues = []
    for join in q.tree.find_all(exp.Join):
        on = join.args.get("on")
        if on is None:
            continue
        for eq in on.find_all(exp.EQ):
            if not (isinstance(eq.left, exp.Column) and isinstance(eq.right, exp.Column)):
                continue
            a, b = q.resolve(eq.left), q.resolve(eq.right)
            if not a or not b or a[0] == b[0] or a[0] not in d.tables or b[0] not in d.tables:
                continue
            allowed = approved.get(frozenset((a[0], b[0])))
            if allowed and frozenset((a, b)) not in allowed:
                right = " hoặc ".join(" = ".join(f"{t}.{c}" for t, c in sorted(p)) for p in allowed)
                issues.append(f"JOIN {a[0]}.{a[1]} = {b[0]}.{b[1]} không phải quan hệ đã duyệt; dùng {right}.")
    return issues


def _check_aggregations(q: _Query, d: Dictionary) -> list[str]:
    issues = []
    for cls, name in _AGG.items():
        for node in q.tree.find_all(cls):
            if not isinstance(node.this, exp.Column):
                continue
            col = q.resolve(node.this)
            t = d.tables.get(col[0]) if col else None
            c = t.column(col[1]) if t else None
            if c and c.semantic_role == "measure" and c.aggregations and name not in c.aggregations:
                issues.append(f"{name}({col[0]}.{col[1]}) không hợp lệ — cột này chỉ cho phép {', '.join(c.aggregations)}.")
    return issues


def _check_personal(q: _Query, d: Dictionary) -> list[str]:
    if not PII_PROTECTION:  # tạm tắt bảo vệ cột cá nhân (config.semantic_pii_protection)
        return []
    issues = []
    for select in q.tree.find_all(exp.Select):
        grouped = {q.resolve(c) for g in (select.args.get("group") or exp.Group()).expressions
                   for c in g.find_all(exp.Column)}
        for proj in select.expressions:
            if isinstance(proj, exp.Star) or (isinstance(proj, exp.Column) and isinstance(proj.this, exp.Star)):
                pii = [f"{t}.{c.name}" for t in q.tables if t in d.tables for c in d.tables[t].columns if c.is_pii]
                if pii:
                    issues.append(f"SELECT * lấy cả cột cá nhân ({', '.join(pii[:5])}…) — chỉ chọn cột cần dùng.")
                continue
            for col in proj.find_all(exp.Column):
                if col.find_ancestor(exp.AggFunc, exp.Select) and isinstance(col.find_ancestor(exp.AggFunc, exp.Select), exp.AggFunc):
                    continue  # nằm trong COUNT/… → đếm, không lộ giá trị
                r = q.resolve(col)
                t = d.tables.get(r[0]) if r else None
                c = t.column(r[1]) if t else None
                if c and c.is_pii and r not in grouped:
                    issues.append(f"Không được SELECT cột cá nhân {r[0]}.{r[1]} ra từng dòng — chỉ dùng để lọc, đếm hoặc gom nhóm.")
    return list(dict.fromkeys(issues))


def _inside(node: exp.Expression, ancestor: exp.Expression | None) -> bool:
    while node is not None:
        if node is ancestor:
            return True
        node = node.parent
    return False


def _unused_joins(tree: exp.Expression, d: Dictionary) -> list[exp.Join]:
    out = []
    for select in tree.find_all(exp.Select):
        for j in select.args.get("joins") or []:
            t = j.this
            on = j.args.get("on")
            words = " ".join(str(j.args.get(k) or "") for k in ("kind", "side", "method", "strictness")).upper()
            if not isinstance(t, exp.Table) or on is None or "SEMI" in words or "ANTI" in words:
                continue
            name, dt = t.alias_or_name, d.tables.get(t.name)
            if not any(not _inside(col, on) and (col.table == name or (not col.table and dt is not None
                                                                        and dt.column(col.name) is not None))
                       for col in select.find_all(exp.Column)):
                out.append(j)
    return out


def unused_join_tables(sql: str, d: Dictionary, dialect: str = "clickhouse") -> list[str]:
    try:
        return [j.this.name for j in _unused_joins(sqlglot.parse_one(strip_ties(sql), read=dialect), d)]
    except Exception:
        return []


def remove_unused_joins(sql: str, d: Dictionary, dialect: str = "clickhouse") -> str | None:
    """Bỏ các JOIN không dùng cột nào (câu hỏi không yêu cầu điều kiện "phải có dòng ở bảng kia"). None nếu không có gì bỏ."""
    try:
        tree = sqlglot.parse_one(strip_ties(sql), read=dialect)
    except Exception:
        return None
    joins = _unused_joins(tree, d)
    if not joins:
        return None
    for j in joins:
        j.pop()
    return tree.sql(dialect=dialect)


def _check_group_vs_conditional(q: _Query) -> list[str]:
    """
    GROUP BY cột X cùng lúc với phép gộp có điều kiện trên chính X (countIf(X = 'Nam'), SUM(CASE WHEN X = … )): mỗi nhóm
    chỉ có một giá trị X nên phép gộp có điều kiện ra 0 ở mọi nhóm khác ("0 nam" ở dòng của nhóm Nữ). Luôn sai: chọn
    một trong hai cách, GROUP BY X hoặc countIf theo từng giá trị.
    """
    issues = []
    for node in q.tree.find_all(exp.EQ):
        for side in (node.left, node.right):
            col = q.resolve(side) if isinstance(side, exp.Column) else None
            if col is None or col not in q.grouped:
                continue
            p, in_agg = node.parent, False
            while p is not None and not isinstance(p, (exp.Where, exp.Having, exp.Join, exp.Select)):
                name = (p.name or "").lower() if isinstance(p, exp.Anonymous) else ""
                if isinstance(p, exp.AggFunc) or name.endswith("if"):
                    in_agg = True
                    break
                p = p.parent
            if in_agg:
                issues.append(f"GROUP BY {col[0]}.{col[1]} cùng lúc với phép gộp có điều kiện trên chính cột đó "
                              f"({node.sql()}): mỗi nhóm chỉ có một giá trị nên ra 0 ở các nhóm khác. Chọn một cách: "
                              f"GROUP BY {col[1]}, hoặc bỏ GROUP BY và đếm countIf theo từng giá trị.")
    return list(dict.fromkeys(issues))


def _check_unused_joins(tree: exp.Expression, d: Dictionary) -> list[str]:
    """
    Bảng chỉ có mặt trong JOIN mà không dùng cột nào ở chỗ khác (SELECT, WHERE, GROUP BY, ORDER BY, ON của JOIN khác)
    thì không góp gì vào kết quả, chỉ làm LẶP dòng (một sinh viên nhiều dòng lớp → đếm hai lần) hoặc MẤT dòng
    (INNER JOIN bỏ người không có dòng ở bảng kia). Bảng cầu nối dùng cột ở ON của JOIN kế tiếp nên không bị bắt.
    """
    issues = []
    for select in tree.find_all(exp.Select):
        for j in select.args.get("joins") or []:
            t = j.this
            on = j.args.get("on")
            words = " ".join(str(j.args.get(k) or "") for k in ("kind", "side", "method", "strictness")).upper()
            if not isinstance(t, exp.Table) or on is None or "SEMI" in words or "ANTI" in words:
                continue  # bảng con, USING, ARRAY JOIN, semi / anti join: không xét
            name, dt = t.alias_or_name, d.tables.get(t.name)
            used = False
            for col in select.find_all(exp.Column):
                if _inside(col, on):
                    continue
                if col.table == name or (not col.table and dt is not None and dt.column(col.name) is not None):
                    used = True
                    break
            if not used:
                issues.append(f"Bảng {t.name} chỉ được JOIN mà không dùng cột nào: bỏ JOIN này. JOIN thừa làm lặp dòng "
                              "(đếm sai) hoặc mất dòng.")
    return issues


def lint_sql(sql: str, d: Dictionary, plan: dict | None, dialect: str = "clickhouse") -> list[str]:
    """Danh sách lỗi (rỗng = qua). Viết để gửi lại cho LLM sửa."""
    try:
        tree = sqlglot.parse_one(strip_ties(sql), read=dialect)
    except Exception as exc:  # EXPLAIN đã qua mà sqlglot không đọc được — không đoán
        logger.info("[Lint] sqlglot không đọc được câu SQL, bỏ qua lint: %s", exc)
        return []
    q = _Query(tree, d)
    issues = _check_plan(q, d, plan) if plan else []
    issues += (_check_closed_lists(q, d, plan) + _check_joins(q, d) + _check_unused_joins(tree, d)
               + _check_group_vs_conditional(q) + _check_aggregations(q, d) + _check_personal(q, d))
    return list(dict.fromkeys(issues))
