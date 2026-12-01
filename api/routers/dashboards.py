"""
API dashboard (prefix /api/v1/dashboards). Chỉ lưu bố cục (danh sách ô trỏ tới truy vấn đã lưu); số liệu của từng ô vẫn
chạy qua /dictionary/{domain}/explore như trang Khám phá, nên luôn là số mới nhất.
"""
from __future__ import annotations

import logging
from datetime import datetime
from typing import Literal, Optional

from fastapi import APIRouter, HTTPException, Query
from pydantic import BaseModel, Field
from sqlalchemy import select

from api.models.dashboard import Dashboard
from api.models.saved_query import SavedQuery
from api.routers.data_dictionary import _bad_request, _need_domain
from db.connection import get_internal_db_context

logger = logging.getLogger(__name__)
router = APIRouter(prefix="/dashboards", tags=["Dashboards"])


class Tile(BaseModel):
    id: str = Field(..., min_length=1, max_length=64)
    saved_query_id: int
    title: Optional[str] = Field(None, max_length=255)
    viz: Literal["auto", "bar", "hbar", "line", "single", "table"] = "auto"
    w: Literal[1, 2] = 1


class DashFilter(BaseModel):
    id: str = Field(..., min_length=1, max_length=64)
    label: str = Field(..., min_length=1, max_length=255)
    view: Optional[str] = None          # chủ đề lấy trường
    table: str
    column: str
    values: list[str] = []              # giá trị mặc định khi mở dashboard


class DashboardIn(BaseModel):
    name: str = Field(..., min_length=1, max_length=255)
    description: Optional[str] = None
    tiles: list[Tile] = []
    filters: list[DashFilter] = []
    created_by: Optional[str] = None


def _out(r: Dashboard) -> dict:
    return {"id": r.id, "domain": r.domain, "name": r.name, "description": r.description, "tiles": r.tiles or [],
            "filters": r.filters or [],
            "created_by": r.created_by, "created_at": r.created_at, "updated_at": r.updated_at}


async def _check(db, domain: str, body: DashboardIn, self_id: int | None) -> None:
    other = (await db.execute(select(Dashboard).where(Dashboard.domain == domain,
                                                      Dashboard.name == body.name.strip()))).scalars().first()
    if other and other.id != self_id:
        raise _bad_request(f"Đã có dashboard tên “{body.name.strip()}”.")
    ids = {t.saved_query_id for t in body.tiles}
    if ids:
        have = {r.id for r in (await db.execute(select(SavedQuery).where(SavedQuery.id.in_(ids),
                                                                         SavedQuery.domain == domain))).scalars()}
        missing = ids - have
        if missing:
            raise _bad_request(f"Không có truy vấn đã lưu #{', #'.join(map(str, sorted(missing)))}.")


@router.get("")
async def list_dashboards(domain: str = Query("qldt")):
    _need_domain(domain)
    async with get_internal_db_context() as db:
        rows = (await db.execute(select(Dashboard).where(Dashboard.domain == domain)
                                 .order_by(Dashboard.updated_at.desc()))).scalars().all()
    return [_out(r) for r in rows]


@router.post("")
async def create_dashboard(body: DashboardIn, domain: str = Query("qldt")):
    _need_domain(domain)
    async with get_internal_db_context() as db:
        await _check(db, domain, body, None)
        row = Dashboard(domain=domain, name=body.name.strip(), description=body.description,
                        tiles=[t.model_dump() for t in body.tiles], filters=[f.model_dump() for f in body.filters],
                        created_by=body.created_by)
        db.add(row)
        await db.commit()
        await db.refresh(row)
    logger.info("[Dashboard] tạo %s/%s bởi %s", domain, row.name, body.created_by)
    return _out(row)


@router.put("/{dashboard_id}")
async def update_dashboard(dashboard_id: int, body: DashboardIn):
    async with get_internal_db_context() as db:
        row = await db.get(Dashboard, dashboard_id)
        if row is None:
            raise HTTPException(status_code=404, detail="Không tìm thấy dashboard này.")
        await _check(db, row.domain, body, dashboard_id)
        row.name, row.description = body.name.strip(), body.description
        row.tiles = [t.model_dump() for t in body.tiles]
        row.filters = [f.model_dump() for f in body.filters]
        row.updated_at = datetime.utcnow()
        await db.commit()
        await db.refresh(row)
    return _out(row)


@router.delete("/{dashboard_id}")
async def delete_dashboard(dashboard_id: int):
    async with get_internal_db_context() as db:
        row = await db.get(Dashboard, dashboard_id)
        if row is None:
            raise HTTPException(status_code=404, detail="Không tìm thấy dashboard này.")
        await db.delete(row)
        await db.commit()
    return {"message": "Đã xoá dashboard."}
