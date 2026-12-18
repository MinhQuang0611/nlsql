"""
Khám phá dữ liệu (kiểu Explore của Looker / Playground của Cube) trên từ điển nghiệp vụ.

Một "view" = bảng gốc + mọi bảng nối được theo chiều nhiều → một (đúng cây nối nhánh B dùng, semantic.compile._join_tree),
nên chọn trường ở bảng nối vào không làm nhân dòng của bảng gốc. Đo lường chỉ lấy chỉ tiêu của bảng gốc (cộng "Số dòng"):
chỉ tiêu của bảng nối vào sẽ bị đếm lặp khi nối từ bảng nhiều sang bảng một.

Mỗi chỉ tiêu mang điều kiện luôn lọc riêng (vd chỉ tính sinh viên đang học) — chỉ tiêu khác điều kiện thì chạy câu riêng
rồi ghép theo các cột phân nhóm, để con số khớp đúng cách chatbot tính.
"""
from __future__ import annotations

import re
import time
from collections import deque
from typing import Any

from semantic import engine
from semantic.compile import _DOWN
from semantic.dictionary import Dictionary
from utils import dictionary_queries as dq

ROW_COUNT = "__rows__"          # đo lường có sẵn: đếm số dòng của bảng gốc
MAX_LIMIT = 1000
MERGE_CAP = 20000               # trần số dòng mỗi câu khi phải ghép nhiều câu
ExploreError = engine.QueryError  # giữ tên cũ cho router


is_time = engine.is_time


def reachable(d: Dictionary, root: str) -> dict[str, tuple[str, str, str] | None]:
    """{bảng: (bảng cha, cột ở cha, cột ở bảng này)} cho mọi bảng nối được từ root theo chiều nhiều → một (BFS)."""
    edges: dict[str, list[tuple[str, str, str]]] = {}
    for r in d.relationships:
        if r.from_table not in d.tables or r.to_table not in d.tables:
            continue
        if r.cardinality in _DOWN:
            edges.setdefault(r.from_table, []).append((r.to_table, r.from_column, r.to_column))
        if r.cardinality == "one_to_one":
            edges.setdefault(r.to_table, []).append((r.from_table, r.to_column, r.from_column))
    parent: dict[str, tuple[str, str, str] | None] = {root: None}
    queue = deque([root])
    while queue:
        node = queue.popleft()
        for nxt, col_here, col_next in edges.get(node, []):
            if nxt not in parent:
                parent[nxt] = (node, col_here, col_next)
                queue.append(nxt)
    return parent


def fields(d: Dictionary, root: str) -> dict:
    """Danh sách trường cho cột chọn trường: bảng gốc trước, bảng nối vào theo thứ tự nối."""
    if root not in d.tables:
        raise ExploreError(f"Bảng {root} chưa khai ở trang Semantic Layer.")
    parent = reachable(d, root)
    depth = {root: 0}
    for t in parent:  # BFS order: cha luôn đứng trước con
        if parent[t]:
            depth[t] = depth[parent[t][0]] + 1
    out = []
    for t in parent:
        dt = d.tables[t]
        via = parent[t]
        out.append({
            "name": t,
            "label": dt.display_name or t,
            "depth": depth[t],
            "via": {"parent": via[0], "parent_column": via[1], "column": via[2]} if via else None,
            "columns": [{
                "name": c.name,
                "label": c.display_name or c.name,
                "data_type": c.data_type,
                "role": c.semantic_role,
                "description": c.description,
                "pii": bool(c.is_pii),
                "time": is_time(c.data_type),
            } for c in dt.columns],
            "filters": [{
                "name": f["name"],
                "label": f.get("description") or f["name"],
                "expr": f.get("expr") or "",
            } for f in dt.filters or [] if f.get("expr")],
        })
    rt = d.tables[root]
    metrics = [{"name": ROW_COUNT, "label": "Số dòng", "description": f"Đếm số dòng của bảng {rt.display_name or root}.",
                "agg": "COUNT_ROWS", "default_filters": []}]
    metrics += [{
        "name": m["name"],
        "label": m.get("label") or m["name"],
        "description": m.get("description") or "",
        "agg": m.get("agg") or "",
        "default_filters": m.get("default_filters") or [],
    } for m in rt.metrics or [] if m.get("expr")]
    subject = _subject_of(d, root)
    label_of = {(t.name, f.get("name")): f.get("description") or f.get("name") for t in d.tables.values()
                for f in t.filters or []}
    return {"root": root, "label": rt.display_name or root, "tables": out, "metrics": metrics,
            "subject": {"label": subject["label"],
                        "defaults": [label_of.get((x["table"], x["filter"]), x["filter"])
                                     for x in subject.get("default_filters") or []],
                        "exempt": subject.get("exempt_metrics") or []} if subject else None}


def view_fields(d: Dictionary, name: str) -> dict:
    """Trường của một chủ đề (view, như explore của Looker / view của Cube): chỉ các thành phần chủ đề đưa ra, nhóm theo
    bảng; chỉ tiêu ghi bảng gốc của nó. `reach` = bảng nào dùng được với chỉ tiêu của bảng gốc nào (nối nhiều → một) —
    giao diện làm mờ trường không nối được với chỉ tiêu đang chọn, như Looker."""
    from semantic.compile import _join_tree
    from semantic.views import member_label
    from semantic.views import views as list_views

    v = next((x for x in list_views(d) if x.name == name), None)
    if v is None:
        raise ExploreError(f"Không có chủ đề {name}.")
    by: dict[str, list[str]] = {}
    for m in v.dimensions:
        t, c = m.split(".", 1)
        by.setdefault(t, []).append(c)
    depth: dict[str, int] = {t: 0 for t in v.base_tables if t in d.tables}
    via: dict[str, dict | None] = {t: None for t in depth}
    for base in list(depth):
        parent = reachable(d, base)
        for t in parent:  # BFS: cha luôn trước con
            if t in depth or not parent[t]:
                continue
            depth[t] = depth[parent[t][0]] + 1
            via[t] = {"parent": parent[t][0], "parent_column": parent[t][1], "column": parent[t][2]}
    tables = []
    for t in v.tables:
        if t not in d.tables or (not by.get(t) and t not in v.base_tables):
            continue
        dt = d.tables[t]
        cols = [dt.column(c) for c in by.get(t, [])]
        tables.append({
            "name": t, "label": dt.display_name or t, "depth": depth.get(t, 1), "via": via.get(t),
            "base": t in v.base_tables,
            "columns": [{"name": c.name, "label": member_label(d, v, f"{t}.{c.name}"), "data_type": c.data_type,
                         "role": c.semantic_role, "description": c.description, "pii": bool(c.is_pii),
                         "time": is_time(c.data_type)} for c in cols if c],
            "filters": [{"name": f["name"], "label": f.get("description") or f["name"], "expr": f.get("expr") or ""}
                        for f in dt.filters or [] if f.get("expr")],
        })
    metrics = []
    for n in v.measures:
        found = d.metric(n)
        if found:
            mt, m = found
            metrics.append({"name": n, "label": m.get("label") or n, "description": m.get("description") or "",
                            "agg": m.get("agg") or "", "default_filters": m.get("default_filters") or [],
                            "table": mt.name})
    roots = {m["table"] for m in metrics}
    reach = {t["name"]: sorted(r for r in roots if r == t["name"] or _join_tree(d, r, {t["name"]}) is not None)
             for t in tables}
    subject = next((s for s in d.subjects or [] if s["name"] == name), None)
    label_of = {(t.name, f.get("name")): f.get("description") or f.get("name") for t in d.tables.values()
                for f in t.filters or []}
    return {"root": None, "view": v.name, "label": v.label, "tables": tables, "metrics": metrics, "reach": reach,
            "subject": {"label": subject["label"],
                        "defaults": [label_of.get((x["table"], x["filter"]), x["filter"])
                                     for x in subject.get("default_filters") or []],
                        "exempt": subject.get("exempt_metrics") or []} if subject else None}


def _mask(value: Any) -> Any:
    """Che thông tin cá nhân: giữ chữ đầu mỗi từ ("Nguyễn Văn An" → "N••• V••• A•••"), số thì giữ 2 đầu 2 cuối."""
    if value is None:
        return None
    s = str(value)
    if s.replace(" ", "").isdigit() and len(s) > 4:
        return s[:2] + "•" * (len(s) - 4) + s[-2:]
    return " ".join((w[0] + "•••") if w else w for w in s.split(" "))


def _sort_key(v: Any):
    return (v is None, v if isinstance(v, (int, float)) else str(v) if v is not None else "")


def _allowed_dims(d: Dictionary, view: str | None) -> set[str] | None:
    """Thành phần chiều người hỏi được xem trong chủ đề (semantic/access.py); None = không giới hạn."""
    from semantic import access
    from semantic.views import views as list_views

    if access.current() is None:
        return None
    v = next((x for x in list_views(d) if x.name == view), None) if view else None
    return set(v.dimensions) if v else set()


def _check_members(d: Dictionary, req: dict) -> None:
    """Người bị giới hạn chỉ hỏi qua chủ đề, và chỉ các trường chủ đề đưa ra cho họ (như Cube: truy vấn qua view chỉ
    dùng được thành phần của view). Không giới hạn thì như cũ."""
    from semantic import access
    from semantic.views import views as list_views

    if access.current() is None:
        return
    v = next((x for x in list_views(d) if x.name == req.get("view")), None) if req.get("view") else None
    if v is None:
        raise ExploreError("Bạn chỉ xem được dữ liệu qua các chủ đề được cấp quyền.")
    dims = set(v.dimensions)
    for x in (req.get("dimensions") or []) + (req.get("filters") or []):
        if f"{x.get('table')}.{x.get('column')}" not in dims:
            raise ExploreError(f"Bạn không có quyền dùng trường {x.get('table')}.{x.get('column')} trong chủ đề này.")
    for n in req.get("metrics") or []:
        if n not in v.measures:
            raise ExploreError(f"Bạn không có quyền xem chỉ tiêu {n} trong chủ đề này.")


def _subject_of(d: Dictionary, root: str) -> dict | None:
    return next((x for x in d.subjects or [] if root in x.get("base_tables", [])), None)


def _parts(d: Dictionary, req: dict) -> list[tuple[str, list[str]]]:
    """[(bảng gốc, chỉ tiêu)] — truy vấn theo chủ đề có thể chọn chỉ tiêu ở nhiều bảng gốc; mỗi bảng một phần."""
    names = req.get("metrics") or []
    if not req.get("view"):
        return [(req.get("root"), names)]
    if not names:
        tables = [x["table"] for x in (req.get("dimensions") or []) + (req.get("filters") or []) + (req.get("segments") or [])]
        root = engine.listing_root(d, tables)
        if root is None:
            raise ExploreError("Các trường đã chọn không nằm trên cùng một đường nối — bỏ bớt trường.")
        return [(root, [])]
    groups: dict[str, list[str]] = {}
    for n in names:
        found = d.metric(n)
        if not found:
            raise ExploreError(f"Không có chỉ tiêu {n}.")
        groups.setdefault(found[0].name, []).append(n)
    return list(groups.items())


async def run(d: Dictionary, domain: str, req: dict) -> dict:
    """Chạy truy vấn khám phá qua bộ máy chung (semantic/engine.py) — cùng bộ máy chatbot dùng. Theo chủ đề mà chọn chỉ
    tiêu ở nhiều bảng gốc thì mỗi bảng gom riêng rồi ghép theo cột phân nhóm (không nhân dòng)."""
    limit = max(1, min(int(req.get("limit") or 100), MAX_LIMIT))
    if req.get("totals") and req.get("dimensions") and req.get("metrics"):
        # Dòng tổng (Totals của Looker): chạy lại đúng truy vấn đó KHÔNG chia nhóm — tỉ lệ / trung bình ra đúng, không
        # cộng dồn các dòng.
        out = await run(d, domain, {**req, "totals": False})
        tot = await run(d, domain, {**req, "totals": False, "dimensions": [], "sort": None, "limit": 1})
        out["totals"] = {c["key"]: (tot["rows"][0][i] if tot["rows"] else None)
                         for i, c in enumerate(tot["columns"]) if c["kind"] == "measure"}
        out["sql"] = out["sql"] + [f"-- dòng tổng\n{s}" for s in tot["sql"]]
        return out
    _check_members(d, req)
    parts = _parts(d, req)
    if len(parts) > 1:
        return await _run_parts(d, domain, req, parts, limit)
    req = {**req, "root": parts[0][0]}
    q = {
        "root": req.get("root"),
        "metrics": req.get("metrics") or [],
        "dimensions": req.get("dimensions") or [],
        "filters": req.get("filters") or [],
        "segments": req.get("segments") or [],
        "apply_defaults": req.get("apply_defaults", True),
        "sort": req.get("sort") or {},
        "limit": limit + 1,
        "merge_cap": MERGE_CAP + 1,
        "naming": "explore",
        "view": req.get("view"),
    }
    try:
        built = engine.build(d, q)
    except engine.QueryError as exc:
        raise ExploreError(str(exc)) from exc
    columns, keys, sort_key, desc = built.columns, built.keys, built.sort_key, built.desc
    defaults, notes, seg_defs, metrics = built.defaults, built.notes, built.seg_defs, built.metrics
    root = q["root"]
    subject = (next((s for s in d.subjects or [] if s["name"] == req["view"]), None) if req.get("view")
               else _subject_of(d, root))
    n_dim = built.dim_count

    started = time.monotonic()
    statements = [sql for sql, _ in built.statements]
    truncated = False
    try:
        if len(built.statements) == 1:
            rows = [list(r) for r in await dq.run(domain, statements[0])]
            truncated = len(rows) > limit
            rows = rows[:limit]
        else:
            merged: dict[tuple, dict] = {}
            for sql, ms in built.statements:
                part = await dq.run(domain, sql)
                truncated = truncated or len(part) > MERGE_CAP
                for r in part[:MERGE_CAP]:
                    k = tuple(dq.jsonable(v) for v in r[:n_dim])
                    row = merged.setdefault(k, {f"d{i}": v for i, v in enumerate(r[:n_dim])})
                    for j, name in enumerate(ms):
                        row[f"m:{name}"] = r[n_dim + j]
            rows = sorted(([row.get(k) for k in keys] for row in merged.values()),
                          key=lambda r: _sort_key(r[keys.index(sort_key)]), reverse=desc)
            truncated = truncated or len(rows) > limit
            rows = rows[:limit]
    except dq.QueryError as exc:
        raise ExploreError(str(exc)) from exc
    return _finish(d, req, columns, rows, statements, defaults, notes, seg_defs, metrics, subject, truncated, limit,
                   sort_key, desc, started)


async def _run_parts(d: Dictionary, domain: str, req: dict, parts: list[tuple[str, list[str]]], limit: int) -> dict:
    builts = []
    for root, ms in parts:
        try:
            builts.append(engine.build(d, {
                "root": root, "metrics": ms, "dimensions": req.get("dimensions") or [],
                "filters": req.get("filters") or [], "segments": req.get("segments") or [],
                "apply_defaults": req.get("apply_defaults", True), "limit": None, "merge_cap": MERGE_CAP + 1,
                "naming": "explore", "single": False, "view": req.get("view"),
            }))
        except engine.QueryError as exc:
            raise ExploreError(str(exc)) from exc
    n_dim = builts[0].dim_count
    by_metric = {c["metric"]: c for b in builts for c in b.columns if c["kind"] == "measure"}
    columns = [c for c in builts[0].columns if c["kind"] == "dimension"] + \
              [by_metric[n] for n in req.get("metrics") or [] if n in by_metric]
    keys = [c["key"] for c in columns]
    sort = req.get("sort") or {}
    sort_key = sort.get("key") if sort.get("key") in keys else next(k for k in keys if k.startswith("m:"))
    desc = (sort.get("dir") or ("desc" if sort_key.startswith("m:") else "asc")) == "desc"
    started = time.monotonic()
    statements, merged, truncated = [], {}, False
    try:
        for b in builts:
            for sql, ms in b.statements:
                statements.append(sql)
                part = await dq.run(domain, sql)
                truncated = truncated or len(part) > MERGE_CAP
                for r in part[:MERGE_CAP]:
                    k = tuple(dq.jsonable(v) for v in r[:n_dim])
                    row = merged.setdefault(k, {f"d{i}": v for i, v in enumerate(r[:n_dim])})
                    for j, name in enumerate(ms):
                        row[f"m:{name}"] = r[n_dim + j]
    except dq.QueryError as exc:
        raise ExploreError(str(exc)) from exc
    rows = sorted(([row.get(k) for k in keys] for row in merged.values()),
                  key=lambda r: _sort_key(r[keys.index(sort_key)]), reverse=desc)
    truncated = truncated or len(rows) > limit
    rows = rows[:limit]
    defaults, notes = {}, {}
    for b in builts:
        defaults.update(b.defaults)
        notes.update(b.notes)
    subject = next((s for s in d.subjects or [] if s["name"] == req.get("view")), None)
    return _finish(d, req, columns, rows, statements, defaults, notes, builts[0].seg_defs,
                   [m for b in builts for m in b.metrics], subject, truncated, limit, sort_key, desc, started)


def _finish(d: Dictionary, req: dict, columns: list[dict], rows: list, statements: list[str], defaults: dict,
            notes: dict, seg_defs: list, metrics: list[dict], subject: dict | None, truncated: bool, limit: int,
            sort_key: str, desc: bool, started: float) -> dict:
    """Che thông tin cá nhân và giải thích điều kiện mặc định của chủ đề cho từng đo lường."""
    dims, flts = req.get("dimensions") or [], req.get("filters") or []
    filter_label = {(t.name, f.get("name")): f.get("description") or f.get("name")
                    for t in d.tables.values() for f in t.filters or []}
    apply_defaults = req.get("apply_defaults", True)

    pii = [i for i, c in enumerate(columns) if c.get("pii")]
    out_rows = []
    for r in rows:
        r = [dq.jsonable(v) for v in r]
        for i in pii:
            r[i] = _mask(r[i])
        out_rows.append(r)
    applied = sorted({filter_label.get((v["table"], v.get("filter")), v.get("filter") or v["column"])
                      for vs in defaults.values() for v in vs})
    # Vì sao từng đo lường có / không áp mặc định — để giao diện nói đúng, không gạch bỏ nhầm.
    default_cols: set[tuple[str, str]] = set()
    for ref in (subject or {}).get("default_filters") or []:
        f = next((f for f in (d.tables[ref["table"]].filters if ref["table"] in d.tables else []) or []
                  if f.get("name") == ref["filter"]), None) or {}
        default_cols |= {(ref["table"], c["column"]) for c in f.get("conditions") or [] if c.get("column")}
    query_cols = {(x["table"], x["column"]) for x in dims + flts}
    query_cols |= {(t, c["column"]) for t, f in seg_defs for c in f.get("conditions") or [] if c.get("column")}
    talked_by_query = bool(default_cols & query_cols)
    exempt = set((subject or {}).get("exempt_metrics") or [])
    states = []
    for m in metrics or [None]:
        key = m["name"] if m else ""
        if not (subject and subject.get("default_filters")):
            break
        if not apply_defaults:
            state = "off"
        elif defaults.get(key):
            state = "applied"
        elif m and m["name"] in exempt:
            state = "exempt"
        elif talked_by_query or not m:
            state = "talked"
        else:
            state = "own"   # chỉ tiêu tự lọc / tự tính trên cột đó (vd "Số sinh viên đang học")
        states.append({"label": (m.get("label") or m["name"]) if m else "Danh sách", "state": state})
    return {
        "columns": columns,
        "rows": out_rows,
        "sql": statements,
        "subject": {
            "label": subject["label"] if subject else None,
            "has_defaults": bool(subject and subject.get("default_filters")),
            "enabled": bool(apply_defaults),
            "applied": applied,
            "notes": sorted({n for ns in notes.values() for n in ns}),
            "states": states,
        },
        "truncated": truncated,
        "limit": limit,
        "sort": {"key": sort_key, "dir": "desc" if desc else "asc"},
        "elapsed_ms": int((time.monotonic() - started) * 1000),
    }


DRILL_LIMIT = 500


def _drill_columns(d: Dictionary, root: str, metric: dict) -> list[dict]:
    """Cột của danh sách chi tiết (drill fields của Looker): mã + tên sinh viên nếu nối được, mã + tên của bảng gốc,
    cột kỳ / năm của bảng gốc, cột mà chỉ tiêu tính trên đó — tối đa 6 cột."""
    from semantic.compile import _join_tree

    out: list[tuple[str, str]] = []

    def add(t: str, c: str | None):
        if c and t in d.tables and d.tables[t].column(c) and (t, c) not in out:
            out.append((t, c))

    if "SinhVien" in d.tables and (root == "SinhVien" or _join_tree(d, root, {"SinhVien"}) is not None):
        for c in d.entity_columns("SinhVien"):
            add("SinhVien", c)
    for c in d.entity_columns(root):
        add(root, c)
    period = d.tables[root].period
    if period:
        add(period["table"], period["column"])
    expr = metric.get("expr") or ""
    for col in d.tables[root].columns:
        if col.name and re.search(rf"\b{re.escape(col.name)}\b", expr) and col.semantic_role == "measure":
            add(root, col.name)
            break
    return [{"table": t, "column": c} for t, c in out[:6]]


async def drill(d: Dictionary, domain: str, req: dict) -> dict:
    """Danh sách các dòng tạo nên một con số (bấm vào ô đo lường — drill-down của Looker): cùng bộ lọc của truy vấn, giá
    trị của dòng được bấm, điều kiện luôn lọc của chỉ tiêu và mặc định của chủ đề như lúc tính con số đó. Chỉ tiêu tỉ lệ
    dẫn xuất thì hiện các dòng của tử số."""
    from utils.dictionary_queries import derived_refs

    name = req.get("metric")
    found = d.metric(name) if name else None
    if not found:
        raise ExploreError("Không có chỉ tiêu này.")
    mt, m = found
    if m.get("aggregation") in ("DERIVED", "RAW") and derived_refs(m.get("raw_expr")):
        num = next((r for r in derived_refs(m.get("raw_expr")) if d.metric(r)), None)
        if num:
            mt, m = d.metric(num)
    root = mt.name
    filters = list(req.get("filters") or [])
    for x in req.get("row") or []:
        if x.get("grain") or x.get("value") is None:
            continue  # cột thời gian đã gom theo ngày / tháng… — không lọc lại được bằng "="
        filters.append({"table": x["table"], "column": x["column"], "op": "=", "values": [x["value"]]})
    segments = list(req.get("segments") or []) + [{"table": root, "filter": f} for f in m.get("default_filters") or []]
    if req.get("apply_defaults", True):
        talked = [{"table": f["table"], "column": f["column"], "value": f.get("values") or [], "phrase": ""} for f in filters]
        _, added, _ = d.subject_defaults({"metric": m["name"], "tables": sorted({root} | {f["table"] for f in filters}),
                                          "values": talked, "group_by": []}, [])
        filters += [{"table": v["table"], "column": v["column"], "op": "IN",
                     "values": v["value"] if isinstance(v["value"], list) else [v["value"]]} for v in added]
    cols = _drill_columns(d, root, m)
    allowed = _allowed_dims(d, req.get("view"))
    if allowed is not None:
        cols = [c for c in cols if f"{c['table']}.{c['column']}" in allowed]
    if not cols:
        raise ExploreError("Bảng này chưa khai cột mã / tên để liệt kê." if allowed is None
                           else "Không có cột nào bạn được xem để liệt kê chi tiết.")
    limit = max(1, min(int(req.get("limit") or 100), DRILL_LIMIT))
    try:
        built = engine.build(d, {"root": root, "metrics": [], "dimensions": cols, "filters": filters,
                                 "segments": segments, "apply_defaults": False, "limit": limit + 1,
                                 "naming": "explore", "view": req.get("view")})
    except engine.QueryError as exc:
        raise ExploreError(str(exc)) from exc
    sql = built.statements[0][0]
    try:
        rows = [list(r) for r in await dq.run(domain, sql)]
    except dq.QueryError as exc:
        raise ExploreError(str(exc)) from exc
    pii = [i for i, c in enumerate(built.columns) if c.get("pii")]
    out = []
    for r in rows[:limit]:
        r = [dq.jsonable(v) for v in r]
        for i in pii:
            r[i] = _mask(r[i])
        out.append(r)
    return {"metric": {"name": m["name"], "label": m.get("label") or m["name"]}, "columns": built.columns,
            "rows": out, "truncated": len(rows) > limit, "limit": limit, "sql": sql,
            "query": {"root": root, "dimensions": cols, "filters": filters, "segments": segments}}
