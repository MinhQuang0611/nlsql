"""
API truy vấn đã lưu (prefix /api/v1/saved-queries) cho trang Khám phá. Chỉ lưu / đọc định nghĩa truy vấn; chạy vẫn qua
/dictionary/{domain}/explore như mọi truy vấn khác.
"""
from __future__ import annotations

import logging
from datetime import datetime
from typing import Any, Optional

from fastapi import APIRouter, HTTPException, Query
from pydantic import BaseModel, Field
from sqlalchemy import select

from api.models.saved_query import SavedQuery
from api.routers.data_dictionary import _bad_request, _need_domain
from db.connection import get_internal_db_context

logger = logging.getLogger(__name__)
router = APIRouter(prefix="/saved-queries", tags=["Saved queries"])


class SavedQueryIn(BaseModel):
    name: str = Field(..., min_length=1, max_length=255)
    description: Optional[str] = None
    query: dict[str, Any]
    created_by: Optional[str] = None


def _out(r: SavedQuery) -> dict:
    return {"id": r.id, "domain": r.domain, "name": r.name, "description": r.description, "query": r.query,
            "created_by": r.created_by, "created_at": r.created_at, "updated_at": r.updated_at}


def _check(body: SavedQueryIn) -> None:
    q = body.query
    if not (q.get("view") or q.get("root")):
        raise _bad_request("Truy vấn chưa chọn chủ đề hay bảng.")
    if not (q.get("metrics") or q.get("dimensions")):
        raise _bad_request("Truy vấn chưa chọn trường nào.")


async def _name_taken(db, domain: str, name: str, self_id: int | None) -> bool:
    row = (await db.execute(select(SavedQuery).where(SavedQuery.domain == domain, SavedQuery.name == name))).scalars().first()
    return bool(row and row.id != self_id)


@router.get("")
async def list_saved(domain: str = Query("qldt")):
    _need_domain(domain)
    async with get_internal_db_context() as db:
        rows = (await db.execute(select(SavedQuery).where(SavedQuery.domain == domain)
                                 .order_by(SavedQuery.updated_at.desc()))).scalars().all()
    return [_out(r) for r in rows]


@router.post("")
async def create_saved(body: SavedQueryIn, domain: str = Query("qldt")):
    _need_domain(domain)
    _check(body)
    async with get_internal_db_context() as db:
        if await _name_taken(db, domain, body.name.strip(), None):
            raise _bad_request(f"Đã có truy vấn tên “{body.name.strip()}”.")
        row = SavedQuery(domain=domain, name=body.name.strip(), description=body.description, query=body.query,
                         created_by=body.created_by)
        db.add(row)
        await db.commit()
        await db.refresh(row)
    logger.info("[SavedQuery] lưu %s/%s bởi %s", domain, row.name, body.created_by)
    return _out(row)


@router.put("/{query_id}")
async def update_saved(query_id: int, body: SavedQueryIn):
    _check(body)
    async with get_internal_db_context() as db:
        row = await db.get(SavedQuery, query_id)
        if row is None:
            raise HTTPException(status_code=404, detail="Không tìm thấy truy vấn này.")
        if await _name_taken(db, row.domain, body.name.strip(), query_id):
            raise _bad_request(f"Đã có truy vấn tên “{body.name.strip()}”.")
        row.name, row.description, row.query = body.name.strip(), body.description, body.query
        row.updated_at = datetime.utcnow()
        await db.commit()
        await db.refresh(row)
    return _out(row)


@router.delete("/{query_id}")
async def delete_saved(query_id: int):
    async with get_internal_db_context() as db:
        row = await db.get(SavedQuery, query_id)
        if row is None:
            raise HTTPException(status_code=404, detail="Không tìm thấy truy vấn này.")
        await db.delete(row)
        await db.commit()
    return {"message": "Đã xoá truy vấn."}
