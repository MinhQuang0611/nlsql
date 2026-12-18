"""
API chủ đề (prefix /api/v1/subject-areas) cho tab "Chủ đề" ở trang Quy định nghiệp vụ của wren-ui.

Chỉ nhận bảng đã khai (đã Lưu) trên trang Semantic Layer, và điều kiện mặc định phải là điều kiện lọc đã đặt tên của
bảng đó, dạng chọn cột (= / IN) — code cần biết cột của điều kiện để quyết định nhả hay áp. Mỗi bảng chỉ là bảng
chính của một chủ đề, để chỉ tiêu nào cũng ra đúng một chủ đề. Luồng hỏi đáp đọc bảng này qua semantic/dictionary.py.
"""
from __future__ import annotations

import logging

from fastapi import APIRouter, HTTPException, Query
from sqlalchemy import select

from api.models.data_dictionary import DatasetDictionary
from api.models.subject_area import SubjectArea
from api.models.view_example import ViewExample
from api.routers.data_dictionary import _bad_request, _need_domain
from pydantic import BaseModel, Field

from api.schemas.subject_area import SubjectAreaIn, SubjectAreaOut
from db.connection import get_internal_db_context
from semantic.dictionary import Dictionary, load_dictionary
from semantic.views import View, _aliases, compact_members, drop_reason, effective_members, weight
from semantic.views import views as list_views

logger = logging.getLogger(__name__)
router = APIRouter(prefix="/subject-areas", tags=["Subject areas"])


async def _saved_tables(db, domain: str) -> dict[str, DatasetDictionary]:
    rows = (await db.execute(select(DatasetDictionary).where(DatasetDictionary.domain == domain))).scalars().all()
    return {r.dataset_name: r for r in rows}


def _filter_ok(f: dict) -> bool:
    conds = f.get("conditions") or []
    return f.get("mode", "builder") == "builder" and bool(conds) and all(
        c.get("column") and c.get("op") in ("=", "IN") and c.get("values") for c in conds)


def _out(row: SubjectArea, saved: dict[str, DatasetDictionary], d: Dictionary | None = None) -> dict:
    """Kèm biểu thức hiện tại của điều kiện mặc định (đọc lại từ bảng, vì điều kiện lọc có thể đã sửa) và thành phần
    view đang dùng (khai tay, hoặc tự gợi ý khi chưa khai)."""
    defaults = []
    for ref in row.default_filters or []:
        ds = saved.get(ref.get("table"))
        f = next((f for f in (ds.filters if ds else []) or [] if f.get("name") == ref.get("filter")), None)
        defaults.append({**ref, "expr": (f or {}).get("expr"), "description": (f or {}).get("description"),
                         "missing": f is None})
    effective = None
    if d is not None:
        effective, _ = effective_members(d, {"base_tables": [t for t in row.base_tables or [] if t in d.tables],
                                             "tables": [t for t in row.tables or [] if t in d.tables],
                                             "members": row.members})
        v = View(row.name, row.label, None, [], [], effective["dimensions"], labels=effective.get("labels") or {})
        _aliases(d, v)
        effective = {**effective, "aliases": v.alias}
    full = next((x for x in list_views(d) if x.name == row.name), None) if d is not None else None
    return ({c.name: getattr(row, c.name) for c in SubjectArea.__table__.columns}
            | {"default_filters": defaults, "members_effective": effective,
               "weight": weight(d, full) if full is not None else None})


async def _validate(db, domain: str, body: SubjectAreaIn, self_id: int | None) -> None:
    saved = await _saved_tables(db, domain)
    for t in body.base_tables + body.tables:
        if t not in saved:
            raise _bad_request(f"Bảng {t} chưa khai trên trang Semantic Layer.")
    if set(body.base_tables) & set(body.tables):
        raise _bad_request("Một bảng không thể vừa là bảng chính vừa là bảng đi kèm.")
    for ref in body.default_filters:
        if ref.table not in body.base_tables + body.tables:
            raise _bad_request(f"Điều kiện mặc định {ref.filter}: bảng {ref.table} không thuộc chủ đề.")
        f = next((f for f in saved[ref.table].filters or [] if f.get("name") == ref.filter), None)
        if f is None:
            raise _bad_request(f"Bảng {ref.table} không có điều kiện lọc {ref.filter}.")
        if not _filter_ok(f):
            raise _bad_request(f"Điều kiện {ref.filter} phải là dạng chọn cột với phép = hoặc IN "
                               "(điều kiện viết tay không biết thuộc cột nào để nhả khi câu hỏi nhắc tới).")
    metrics = {m["name"] for t in body.base_tables for m in saved[t].metrics or []}
    for m in body.exempt_metrics:
        if m not in metrics:
            raise _bad_request(f"Chỉ tiêu {m} không thuộc bảng chính nào của chủ đề.")
    if body.members is not None:
        d = await load_dictionary(domain)
        inside = set(body.base_tables + body.tables)
        for m in body.members.dimensions:
            t, _, c = m.partition(".")
            if t not in inside:
                raise _bad_request(f"Thành phần {m}: bảng {t} không thuộc chủ đề.")
            if not d or t not in d.tables or d.tables[t].column(c) is None:
                raise _bad_request(f"Thành phần {m}: bảng {t} không có cột {c}.")
        view_metrics = {m["name"] for t in inside for m in saved[t].metrics or []}
        for k in body.members.labels:
            if k not in body.members.dimensions:
                raise _bad_request(f"Đặt tên cho {k} nhưng trường này không được chọn.")
        for m in body.members.measures:
            if m not in view_metrics:
                raise _bad_request(f"Chỉ tiêu {m} không thuộc bảng nào của chủ đề.")
        for s in body.members.segments:
            r = d.rule(s) if d else None
            if r is None:
                raise _bad_request(f"Không có quy tắc {s}.")
            outside = set(d.rule_tables(r)) - inside
            if outside:
                raise _bad_request(f"Quy tắc {s} dùng bảng {', '.join(sorted(outside))} ngoài chủ đề.")
    if body.access_policy is not None:
        from semantic import access

        d = await load_dictionary(domain)
        subject = {"name": body.name, "base_tables": body.base_tables, "tables": body.tables,
                   "members": body.members.model_dump() if body.members is not None else None}
        errs = access.validate(d, subject, body.access_policy) if d else ["Chưa khai bảng nào."]
        if errs:
            raise _bad_request("Chính sách quyền chưa hợp lệ: " + " ".join(errs))
    others = (await db.execute(select(SubjectArea).where(SubjectArea.domain == domain))).scalars().all()
    for o in others:
        if o.id == self_id:
            continue
        if o.name == body.name:
            raise _bad_request(f"Đã có chủ đề tên mã {body.name}.")
        both = set(o.base_tables or []) & set(body.base_tables)
        if both:
            raise _bad_request(f"Bảng {', '.join(sorted(both))} đã là bảng chính của chủ đề \"{o.label}\".")


def _fields(body: SubjectAreaIn) -> dict:
    out = {**body.model_dump(), "default_filters": [r.model_dump() for r in body.default_filters],
           "members": body.members.model_dump() if body.members is not None else None}
    if body.access_policy is None:
        out.pop("access_policy")  # form không gửi chính sách thì giữ nguyên, không xoá mất quyền đã khai
    return out


def _clear_cache(domain: str) -> None:
    from semantic import dictionary as _sd
    _sd._cache.pop(domain, None)


@router.get("", response_model=list[SubjectAreaOut])
async def list_subjects(domain: str = Query("qldt")):
    _need_domain(domain)
    async with get_internal_db_context() as db:
        rows = (await db.execute(
            select(SubjectArea).where(SubjectArea.domain == domain).order_by(SubjectArea.id))).scalars().all()
        saved = await _saved_tables(db, domain)
    d = await load_dictionary(domain)
    return [_out(r, saved, d) for r in rows]


@router.get("/options")
async def options(domain: str = Query("qldt")):
    """Bảng đã khai cùng điều kiện lọc và chỉ tiêu của từng bảng — để form chọn."""
    _need_domain(domain)
    async with get_internal_db_context() as db:
        saved = await _saved_tables(db, domain)
    d = await load_dictionary(domain)
    cols = lambda t: [{"name": c.name, "label": c.display_name or c.name, "role": c.semantic_role,
                       "described": c.filled, "pii": bool(c.is_pii)}
                      for c in (d.tables[t].columns if d and t in d.tables else [])]
    return [{"name": t, "label": ds.display_name or t, "columns": cols(t),
             "filters": [{"name": f["name"], "description": f.get("description") or "", "expr": f.get("expr") or "",
                          "mode": f.get("mode") or "builder", "conditions": f.get("conditions") or [],
                          "usable": _filter_ok(f)} for f in ds.filters or []],
             "metrics": [{"name": m["name"], "label": m.get("label") or m["name"]} for m in ds.metrics or []]}
            for t, ds in sorted(saved.items())]


class CompactIn(BaseModel):
    base_tables: list[str]
    tables: list[str] = []


@router.post("/members/compact")
async def members_compact(body: CompactIn, domain: str = Query("qldt")):
    """Gợi ý gọn thành phần cho chủ đề (bỏ cột kỹ thuật, cột không dùng, khoá ngoại trùng nghĩa) — chỉ gợi ý, chưa lưu."""
    _need_domain(domain)
    d = await load_dictionary(domain)
    if d is None:
        raise _bad_request("Chưa khai bảng nào ở trang Semantic Layer.")
    return compact_members(d, [t for t in body.base_tables if t in d.tables], [t for t in body.tables if t in d.tables])


# Ngưỡng gợi ý cho người khai (chỉ gợi ý, admin xác nhận): cột gần như trống thì AI chẳng lọc được gì.
_FILL_LOW = 0.05


@router.post("/members/signals")
async def members_signals(body: CompactIn, domain: str = Query("qldt")):
    """Thông tin giúp người khai quyết giữ / bỏ từng trường của chủ đề — tính từ dữ liệu và khai báo, không gọi AI:
    % dòng có dữ liệu, đã mô tả / có cách gọi chưa, thông tin cá nhân, trùng qua khoá ngoại, cột kỹ thuật. Kèm danh sách
    ĐỀ XUẤT bỏ, mỗi trường một lý do; `sure` = thừa chắc chắn (kỹ thuật / không dùng / trùng / gần như trống) — giao diện
    tick sẵn; còn lại (thông tin cá nhân, chưa mô tả) là "cân nhắc", không tick sẵn."""
    from api.routers.data_dictionary import column_stats

    _need_domain(domain)
    d = await load_dictionary(domain)
    if d is None:
        raise _bad_request("Chưa khai bảng nào ở trang Semantic Layer.")
    base = [t for t in body.base_tables if t in d.tables]
    others = [t for t in body.tables if t in d.tables]
    fields, suggest, totals = {}, [], {}
    for t in base + others:
        try:
            stats = await column_stats(domain, t)
        except Exception:  # thống kê lỗi không được chặn màn chọn trường
            stats = {"total": 0, "columns": {}}
        total = int(stats.get("total") or 0)
        totals[t] = total
        entity = set(d.entity_columns(t))
        for col in d.tables[t].columns:
            m = f"{t}.{col.name}"
            st = (stats.get("columns") or {}).get(col.name)
            fill = (st["filled"] / total) if st and total else None
            reason = drop_reason(d, base, others, m)
            info = {"fill": round(fill, 4) if fill is not None else None, "described": bool(col.filled),
                    "aliases": len(col.value_aliases or {}), "pii": bool(col.is_pii), "entity": col.name in entity,
                    "reason": reason[1] if reason else None, "kind": reason[0] if reason else None}
            fields[m] = info
            if reason:
                suggest.append({"member": m, "kind": reason[0], "reason": reason[1], "sure": True})
            elif col.name in entity:
                continue
            elif fill is not None and fill < _FILL_LOW:
                suggest.append({"member": m, "kind": "empty", "reason": f"chỉ {fill * 100:.1f}% dòng có dữ liệu",
                                "sure": True})
            elif col.is_pii:
                suggest.append({"member": m, "kind": "pii", "reason": "thông tin cá nhân — ít khi hỏi thống kê",
                                "sure": False})
            elif not col.filled:
                suggest.append({"member": m, "kind": "undescribed", "reason": "chưa có mô tả — AI khó dùng đúng",
                                "sure": False})
    return {"fields": fields, "suggest": suggest, "totals": totals, "fill_low": _FILL_LOW}


class TryIn(BaseModel):
    question: str = Field(..., min_length=3, max_length=1000)


@router.post("/{subject_id}/try")
async def try_question(subject_id: int, body: TryIn):
    """Hỏi thử trong đúng chủ đề này, như chatbot trả lời (quy định nghiệp vụ liên quan, câu mẫu đã duyệt, gợi ý giá trị),
    rồi chạy phiếu ra số — để người khai biết sửa mô tả / thành phần xong chatbot hiểu đúng chưa. Gọi AI (như một câu chat)."""
    from agents import view_planner
    from agents.knowledge_agent import _search_knowledge

    row = await _subject_row(subject_id)
    d = await load_dictionary(row.domain)
    if d is None:
        raise _bad_request("Chưa khai bảng nào ở trang Semantic Layer.")
    question = body.question.strip()
    try:
        _, knowledge = _search_knowledge(question)
    except Exception:
        knowledge = []
    out = await view_planner.plan(question, d, "", "", None, force_view=row.name, knowledge=knowledge)
    if out is None:
        return {"unanswerable": "Chủ đề này không lập được phiếu cho câu hỏi — kiểm tra thành phần cho AI, mô tả chỉ "
                                "tiêu / trường, hoặc thêm câu mẫu."}
    plan = out[1]
    if plan.get("clarification"):
        return {"clarification": plan["clarification"], "options": plan.get("clarification_options") or []}
    if plan.get("unanswerable"):
        return {"unanswerable": plan["unanswerable"]}
    return {"query": plan.get("view_query"), "preview": await _preview(d, row.domain, plan),
            "notes": plan.get("warnings") or [], "knowledge": plan.get("knowledge_used") or [],
            "example_id": plan.get("example_id"), "reason": plan.get("reason")}


@router.get("/segments")
async def segments(domain: str = Query("qldt")):
    """Quy tắc nghiệp vụ (segment) cùng các bảng nó dùng — để form chọn thành phần view."""
    _need_domain(domain)
    d = await load_dictionary(domain)
    return [{"name": r["name"], "label": r["label"], "tables": d.rule_tables(r)} for r in (d.rules if d else [])]


@router.post("", response_model=SubjectAreaOut)
async def create_subject(body: SubjectAreaIn, domain: str = Query("qldt")):
    _need_domain(domain)
    async with get_internal_db_context() as db:
        await _validate(db, domain, body, None)
        row = SubjectArea(domain=domain, **_fields(body))
        db.add(row)
        await db.commit()
        await db.refresh(row)
        saved = await _saved_tables(db, domain)
    _clear_cache(domain)
    logger.info("[SubjectAreas] tạo %s/%s bởi %s", domain, row.name, body.updated_by)
    return _out(row, saved, await load_dictionary(domain))


@router.put("/{subject_id}", response_model=SubjectAreaOut)
async def update_subject(subject_id: int, body: SubjectAreaIn):
    async with get_internal_db_context() as db:
        row = await db.get(SubjectArea, subject_id)
        if row is None:
            raise HTTPException(status_code=404, detail="Không tìm thấy chủ đề này.")
        await _validate(db, row.domain, body, subject_id)
        for k, v in _fields(body).items():
            setattr(row, k, v)
        await db.commit()
        await db.refresh(row)
        saved = await _saved_tables(db, row.domain)
    _clear_cache(row.domain)
    logger.info("[SubjectAreas] sửa %s/%s bởi %s", row.domain, row.name, body.updated_by)
    return _out(row, saved, await load_dictionary(row.domain))


@router.delete("/{subject_id}")
async def delete_subject(subject_id: int):
    async with get_internal_db_context() as db:
        row = await db.get(SubjectArea, subject_id)
        if row is None:
            raise HTTPException(status_code=404, detail="Không tìm thấy chủ đề này.")
        domain = row.domain
        await db.delete(row)
        await db.commit()
    _clear_cache(domain)
    return {"message": "Đã xoá chủ đề."}


# ───────────────────────── câu hỏi mẫu của chủ đề (golden query) ─────────────────────────
#
# Phòng nghiệp vụ duyệt "câu hỏi → phiếu đúng". Lập phiếu thử bằng chính luồng chatbot (agents/view_planner.py, trong
# đúng chủ đề này), chạy thử ra số để kiểm, sửa nếu cần rồi lưu. Chatbot: câu trùng câu mẫu thì dùng thẳng phiếu đã
# duyệt; câu khác thì các câu mẫu gần nhất được đưa vào prompt.

from typing import Any, Optional  # noqa: E402

from pydantic import BaseModel, Field  # noqa: E402

_OPS = {"=", "!=", ">", ">=", "<", "<=", "contains"}


class ExampleDraftIn(BaseModel):
    question: str = Field(..., min_length=3, max_length=1000)


class ExamplePreviewIn(BaseModel):
    question: str = Field(..., min_length=3, max_length=1000)
    query: dict[str, Any]


class ExampleIn(ExamplePreviewIn):
    note: Optional[str] = None
    updated_by: Optional[str] = None


async def _subject_row(subject_id: int) -> SubjectArea:
    async with get_internal_db_context() as db:
        row = await db.get(SubjectArea, subject_id)
    if row is None:
        raise HTTPException(status_code=404, detail="Không tìm thấy chủ đề này.")
    return row


def _example_out(e: ViewExample) -> dict:
    return {"id": e.id, "subject": e.subject, "question": e.question, "query": e.query, "note": e.note,
            "updated_by": e.updated_by, "updated_at": e.updated_at}


def _validate_query(d: Dictionary, subject: SubjectArea, q: dict) -> dict:
    """Phiếu chỉ được dùng thành phần của chủ đề; trả phiếu đã chuẩn hoá."""
    from semantic.views import views as list_views

    v = next((x for x in list_views(d) if x.name == subject.name), None)
    if v is None:
        raise _bad_request("Chủ đề chưa có thành phần nào cho AI.")
    inside = set(v.tables)
    measures = [m for m in q.get("measures") or []]
    for m in measures:
        found = d.metric(m)
        if not found or found[0].name not in inside:
            raise _bad_request(f"Chỉ tiêu {m} không thuộc bảng nào của chủ đề.")
    dims = [m for m in q.get("dimensions") or []]
    filters = []
    for m in dims + [f.get("member") or "" for f in q.get("filters") or []]:
        t, _, c = m.partition(".")
        if t not in inside or t not in d.tables or d.tables[t].column(c) is None:
            raise _bad_request(f"Trường {m} không thuộc chủ đề.")
    for f in q.get("filters") or []:
        op = f.get("op") or "="
        if op not in _OPS:
            raise _bad_request(f"Phép so {op} không hợp lệ.")
        val = f.get("value")
        if val is None or val == "" or val == []:
            raise _bad_request(f"Điều kiện trên {f.get('member')} chưa có giá trị.")
        filters.append({"member": f["member"], "op": op, "value": val, "phrase": f.get("phrase") or ""})
    seg = q.get("segment") or None
    if seg and seg not in v.segments:
        raise _bad_request(f"Quy tắc {seg} không thuộc chủ đề.")
    if not measures and not dims:
        raise _bad_request("Phiếu cần ít nhất một chỉ tiêu hoặc một trường.")
    order = q.get("order") if q.get("order") in ("asc", "desc") else None
    top_n = int(q["top_n"]) if q.get("top_n") else None
    out = {"measures": measures, "dimensions": dims, "filters": filters, "segment": seg,
           "segment_mode": q.get("segment_mode") if q.get("segment_mode") in ("count", "entity") else None,
           "order": order, "top_n": top_n}
    # Các ô thời gian / phép tính / phạm vi của phiếu (agents/view_planner.py) — trước đây bị bỏ khi lưu câu mẫu.
    from semantic import timeframe

    periods = [str(p).strip() for p in q.get("period_range") or [] if str(p).strip()]
    bad = [p for p in periods if not timeframe.find_phrases([p])]
    if bad:
        raise _bad_request(f"Cụm thời gian {', '.join(map(repr, bad))} không hiểu được (ví dụ 'năm nay', 'kỳ trước').")
    if periods:
        out["period_range"] = periods
    if q.get("period_by") in ("year", "semester"):
        out["period_by"] = q["period_by"]
    for key in ("time_dimension", "calc_of"):
        m = q.get(key)
        if m:
            t, _, c = str(m).partition(".")
            if t not in inside or t not in d.tables or d.tables[t].column(c) is None:
                raise _bad_request(f"Trường {m} không thuộc chủ đề.")
            out[key] = m
    if q.get("time_dimension"):
        if q.get("date_range"):
            if not timeframe.parse_date_range(str(q["date_range"])):
                raise _bad_request(f"Khoảng ngày {q['date_range']!r} không hiểu được.")
            out["date_range"] = str(q["date_range"])
        if q.get("granularity") in ("day", "week", "month", "quarter", "year"):
            out["granularity"] = q["granularity"]
    if q.get("calc") in ("percent_of_total", "change_vs_previous"):
        out["calc"] = q["calc"]
    if str(q.get("all_scope_phrase") or "").strip():
        out["all_scope_phrase"] = str(q["all_scope_phrase"]).strip()
    return out


async def _preview(d: Dictionary, domain: str, plan: dict) -> dict:
    """Chạy thử phiếu bằng đúng bộ máy chatbot dùng; trả SQL, ≤ 50 dòng và các điều kiện hệ thống tự áp thêm."""
    import sqlglot

    from semantic.compile import compile_plan
    from utils import dictionary_queries as dq

    applied = [{"label": v.get("phrase") or v["column"], "member": f'{v["table"]}.{v["column"]}', "value": v["value"],
                "source": v["source"], "note": v.get("time_note")}
               for v in plan.get("values") or [] if v.get("source") in ("default", "time")]
    sql = compile_plan(plan, d)
    if not sql:
        return {"sql": None, "columns": [], "rows": [], "applied": applied,
                "note": "Bộ máy truy vấn chưa dịch được phiếu này ra SQL — chatbot sẽ báo lỗi với câu hỏi kiểu này."}
    run_sql = sql if "LIMIT" in sql.upper() else f"{sql}\nLIMIT 50"
    try:
        rows = await dq.run(domain, run_sql)
    except dq.QueryError as exc:
        return {"sql": sql, "columns": [], "rows": [], "applied": applied, "note": f"Chạy thử lỗi: {exc}"}
    try:
        cols = [e.alias_or_name for e in sqlglot.parse_one(sql, read="clickhouse").expressions]
    except Exception:
        cols = [f"cột {i + 1}" for i in range(len(rows[0]) if rows else 0)]
    return {"sql": sql, "columns": cols, "rows": [[dq.jsonable(x) for x in r] for r in rows[:50]],
            "applied": applied, "note": None}


@router.get("/{subject_id}/examples")
async def list_examples(subject_id: int):
    row = await _subject_row(subject_id)
    async with get_internal_db_context() as db:
        items = (await db.execute(select(ViewExample).where(ViewExample.domain == row.domain,
                                                            ViewExample.subject == row.name)
                                  .order_by(ViewExample.id))).scalars().all()
    return [_example_out(e) for e in items]


@router.post("/{subject_id}/examples/draft")
async def draft_example(subject_id: int, body: ExampleDraftIn):
    """Lập phiếu thử cho câu hỏi bằng chính luồng chatbot (một lượt AI), trong đúng chủ đề này, rồi chạy thử."""
    from agents import view_planner
    from agents.schema_agent import _metric_candidates

    row = await _subject_row(subject_id)
    d = await load_dictionary(row.domain)
    if d is None:
        raise _bad_request("Chưa khai bảng nào ở trang Semantic Layer.")
    cands = await _metric_candidates(d, [body.question])
    out = await view_planner.plan(body.question, d, "", "", cands, force_view=row.name, use_examples=False)
    if out is None:
        raise _bad_request("Chủ đề này chưa có thành phần nào cho AI.")
    plan = out[1]
    if plan.get("clarification"):
        return {"clarification": plan["clarification"], "options": plan.get("clarification_options") or []}
    if plan.get("unanswerable"):
        return {"unanswerable": plan["unanswerable"]}
    return {"query": plan.get("view_query"), "preview": await _preview(d, row.domain, plan)}


@router.post("/{subject_id}/examples/preview")
async def preview_example(subject_id: int, body: ExamplePreviewIn):
    """Chạy thử phiếu (người duyệt đã sửa) — không gọi AI."""
    from agents import view_planner

    row = await _subject_row(subject_id)
    d = await load_dictionary(row.domain)
    q = _validate_query(d, row, body.query)
    out = view_planner.plan_from_view_query(d, row.name, q, [body.question])
    if out is None:
        raise _bad_request("Không dựng được phiếu.")
    return {"query": q, "preview": await _preview(d, row.domain, out[1])}


@router.post("/{subject_id}/examples")
async def create_example(subject_id: int, body: ExampleIn):
    row = await _subject_row(subject_id)
    d = await load_dictionary(row.domain)
    q = _validate_query(d, row, body.query)
    async with get_internal_db_context() as db:
        e = ViewExample(domain=row.domain, subject=row.name, question=body.question.strip(), query=q, note=body.note,
                        updated_by=body.updated_by)
        db.add(e)
        await db.commit()
        await db.refresh(e)
    _clear_cache(row.domain)
    logger.info("[SubjectAreas] thêm câu mẫu %s/%s bởi %s", row.domain, row.name, body.updated_by)
    return _example_out(e)


@router.put("/examples/{example_id}")
async def update_example(example_id: int, body: ExampleIn):
    async with get_internal_db_context() as db:
        e = await db.get(ViewExample, example_id)
        if e is None:
            raise HTTPException(status_code=404, detail="Không tìm thấy câu mẫu này.")
        subject = (await db.execute(select(SubjectArea).where(SubjectArea.domain == e.domain,
                                                              SubjectArea.name == e.subject))).scalars().first()
        if subject is None:
            raise _bad_request("Chủ đề của câu mẫu đã bị xoá.")
        d = await load_dictionary(e.domain)
        e.question, e.query = body.question.strip(), _validate_query(d, subject, body.query)
        e.note, e.updated_by = body.note, body.updated_by
        await db.commit()
        await db.refresh(e)
        domain = e.domain
    _clear_cache(domain)
    return _example_out(e)


@router.delete("/examples/{example_id}")
async def delete_example(example_id: int):
    async with get_internal_db_context() as db:
        e = await db.get(ViewExample, example_id)
        if e is None:
            raise HTTPException(status_code=404, detail="Không tìm thấy câu mẫu này.")
        domain = e.domain
        await db.delete(e)
        await db.commit()
    _clear_cache(domain)
    return {"message": "Đã xoá câu mẫu."}
