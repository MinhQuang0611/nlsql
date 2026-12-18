"""
API phản hồi câu trả lời (prefix /api/v1/feedback) — vòng phản hồi kiểu Cortex Analyst: người dùng bấm 👍 / 👎 dưới câu
trả lời; /chat tự gắn cờ câu đáng ngờ (auto_flag). Quản trị viên xem ở Quy định nghiệp vụ › Câu hỏi cần xem.

Máy gắn cờ theo kết quả của chính luồng hỏi đáp (không đoán theo chữ của câu trả lời): không trả lời được, phải hỏi lại,
phiếu còn "Cần lưu ý", 0 dòng, lỗi chạy truy vấn, người dùng hỏi lại gần như cùng câu ngay sau đó.
"""
from __future__ import annotations

import logging
from datetime import datetime
from difflib import SequenceMatcher
from typing import Any, Literal, Optional

from fastapi import APIRouter, HTTPException, Query
from fastapi.encoders import jsonable_encoder
from pydantic import BaseModel, Field
from sqlalchemy import func, or_, select

from api.models.chat_feedback import ChatFeedback
from db.connection import get_internal_db_context
from utils.text_norm import normalize

logger = logging.getLogger(__name__)
router = APIRouter(prefix="/feedback", tags=["Feedback"])

REASONS = {
    "understand": "Hiểu sai câu hỏi",
    "filter": "Lọc / thời gian sai",
    "number": "Số liệu sai",
    "missing": "Thiếu thông tin",
}
_MAX_ROWS = 20
_REPEAT_RATIO = 0.85   # hai câu hỏi liền nhau giống nhau từ mức này → coi là hỏi lại


class FeedbackIn(BaseModel):
    answer_id: Optional[str] = Field(None, max_length=64)
    domain: Optional[str] = Field(None, max_length=32)
    session_id: Optional[str] = Field(None, max_length=128)
    question: str = Field(..., min_length=1, max_length=4000)
    answer: Optional[str] = Field(None, max_length=20000)
    sql: Optional[str] = Field(None, max_length=20000)
    data: Optional[list[dict[str, Any]]] = None
    explanation: Optional[dict[str, Any]] = None
    rating: Literal["up", "down"]
    reasons: list[str] = Field(default_factory=list)
    comment: Optional[str] = Field(None, max_length=2000)


class FeedbackPatch(BaseModel):
    status: Literal["open", "resolved", "ignored"]
    resolution: Optional[str] = Field(None, max_length=2000)
    resolved_by: Optional[str] = Field(None, max_length=255)


def _subject_of(explanation: Optional[dict]) -> Optional[str]:
    ref = (explanation or {}).get("plan_ref") or {}
    return ref.get("view") or None


def _row(r: ChatFeedback, full: bool = False) -> dict:
    out = {
        "id": r.id, "answer_id": r.answer_id, "domain": r.domain, "question": r.question, "subject": r.subject,
        "rating": r.rating, "reasons": r.reasons or [], "comment": r.comment, "auto_reasons": r.auto_reasons or [],
        "status": r.status, "resolution": r.resolution, "resolved_by": r.resolved_by,
        "row_count": r.row_count, "created_at": r.created_at, "updated_at": r.updated_at,
    }
    if full:
        out.update({"answer": r.answer, "sql": r.sql, "data": r.data or [], "explanation": r.explanation,
                    "session_id": r.session_id})
    return out


def _open_filter():
    """Hàng chờ: chưa xử lý, và người dùng báo sai — hoặc máy gắn cờ mà người dùng chưa bấm 👍."""
    flagged = func.coalesce(func.jsonb_typeof(ChatFeedback.auto_reasons), "null") == "array"   # dòng máy gắn cờ
    return (ChatFeedback.status == "open") & or_(
        ChatFeedback.rating == "down",
        ChatFeedback.rating.is_(None) & flagged,
    )


def _view_filter(view: str):
    if view == "open":
        return _open_filter()
    if view == "done":
        return ChatFeedback.status.in_(["resolved", "ignored"])
    if view == "good":
        return ChatFeedback.rating == "up"
    return None


@router.post("")
async def submit_feedback(body: FeedbackIn) -> dict:
    reasons = [x for x in body.reasons if x in REASONS] if body.rating == "down" else []
    data = jsonable_encoder((body.data or [])[:_MAX_ROWS])
    async with get_internal_db_context() as db:
        row = None
        if body.answer_id:
            row = (await db.execute(select(ChatFeedback).where(ChatFeedback.answer_id == body.answer_id))).scalar_one_or_none()
        if row is None:
            row = ChatFeedback(answer_id=body.answer_id, domain=body.domain, session_id=body.session_id,
                               question=body.question, answer=body.answer, sql=body.sql, data=data,
                               row_count=len(body.data or []), explanation=body.explanation,
                               subject=_subject_of(body.explanation), status="open")
            db.add(row)
        row.rating = body.rating
        row.reasons = reasons
        row.comment = (body.comment or "").strip() or None
        if body.rating == "down" and row.status != "open":
            row.status = "open"   # đã xử lý mà người dùng vẫn báo sai → mở lại
        await db.flush()
        return {"id": row.id, "status": row.status}


@router.get("/counts")
async def feedback_counts(domain: Optional[str] = Query(None)) -> dict:
    async with get_internal_db_context() as db:
        out = {}
        for view in ("open", "done", "good"):
            stmt = select(func.count()).select_from(ChatFeedback).where(_view_filter(view))
            if domain:
                stmt = stmt.where(ChatFeedback.domain == domain)
            out[view] = (await db.execute(stmt)).scalar_one()
        return out


@router.get("")
async def list_feedback(domain: Optional[str] = Query(None), view: str = Query("open"),
                        limit: int = Query(200, ge=1, le=1000)) -> list[dict]:
    async with get_internal_db_context() as db:
        stmt = select(ChatFeedback).order_by(ChatFeedback.created_at.desc()).limit(limit)
        cond = _view_filter(view)
        if cond is not None:
            stmt = stmt.where(cond)
        if domain:
            stmt = stmt.where(ChatFeedback.domain == domain)
        return [_row(r) for r in (await db.execute(stmt)).scalars().all()]


@router.get("/{fid}")
async def get_feedback(fid: int) -> dict:
    async with get_internal_db_context() as db:
        row = await db.get(ChatFeedback, fid)
        if row is None:
            raise HTTPException(status_code=404, detail="Không có phản hồi này.")
        return _row(row, full=True)


@router.patch("/{fid}")
async def update_feedback(fid: int, body: FeedbackPatch) -> dict:
    async with get_internal_db_context() as db:
        row = await db.get(ChatFeedback, fid)
        if row is None:
            raise HTTPException(status_code=404, detail="Không có phản hồi này.")
        row.status = body.status
        row.resolution = (body.resolution or "").strip() or None if body.status != "open" else None
        row.resolved_by = body.resolved_by if body.status != "open" else None
        await db.flush()
        return _row(row, full=True)


# ── máy tự gắn cờ (gọi từ /chat) ─────────────────────────────────────────────────────────────────────────────────
def _previous_question(history: list[dict], current: str) -> Optional[str]:
    """Câu người dùng hỏi ngay trước câu hiện tại (lịch sử client gửi có kèm câu hiện tại ở cuối)."""
    asked = [m.get("content") or "" for m in history if m.get("role") == "user"]
    if asked and normalize(asked[-1]) == normalize(current):
        asked = asked[:-1]
    return asked[-1] if asked else None


def flag_reasons(state: dict, explanation: Optional[dict], history: list[dict]) -> list[str]:
    """Lý do đáng xem lại, rút từ kết quả của luồng hỏi đáp. Câu chào / quy chế / FAQ không gắn cờ."""
    intent = state.get("intent")
    if intent not in ("data_query", "unanswerable", "ambiguous") or state.get("faq_hit"):
        return []
    out: list[str] = []
    if intent == "unanswerable":
        out.append("Chưa trả lời được")
    if intent == "ambiguous":
        out.append("Phải hỏi lại người dùng")
    if state.get("executor_error"):
        out.append("Lỗi chạy truy vấn")
    elif state.get("final_sql") and not (state.get("query_result") or []):
        out.append("Kết quả 0 dòng")
    warnings = ((explanation or {}).get("plan") or {}).get("warnings") or []
    if warnings:
        out.append("Có mục Cần lưu ý: " + "; ".join(str(w) for w in warnings)[:300])
    prev = _previous_question(history, state.get("user_query") or "")
    if prev and SequenceMatcher(None, normalize(prev), normalize(state.get("user_query") or "")).ratio() >= _REPEAT_RATIO:
        out.append(f"Người dùng hỏi lại câu gần giống câu trước: “{prev[:120]}”")
    return out


async def auto_flag(answer_id: str, state: dict, response: Any, history: list[dict]) -> None:
    """Ghi câu đáng ngờ vào hàng chờ. Lỗi ở đây không được làm hỏng câu trả lời."""
    try:
        explanation = getattr(response, "explanation", None)
        reasons = flag_reasons(state, explanation, history)
        if not reasons:
            return
        rows = list(getattr(response, "data", None) or [])
        async with get_internal_db_context() as db:
            db.add(ChatFeedback(
                answer_id=answer_id, domain=state.get("domain"), session_id=state.get("session_id"),
                question=state.get("user_query") or "", answer=getattr(response, "answer", None),
                sql=getattr(response, "sql", None), data=jsonable_encoder(rows[:_MAX_ROWS]), row_count=len(rows),
                explanation=jsonable_encoder(explanation) if explanation else None, subject=_subject_of(explanation),
                auto_reasons=reasons, status="open", created_at=datetime.utcnow(),
            ))
        logger.info("[Feedback] gắn cờ câu trả lời %s: %s", answer_id, reasons)
    except Exception as exc:
        logger.warning("[Feedback] không gắn cờ được: %s", exc)
