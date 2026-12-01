"""
Trang Phân quyền: tài khoản, nhóm, thuộc tính (như Admin › Users / User attributes của Looker) và người hỏi hiện tại.

Chính sách thì khai trên từng chủ đề (subject_area.access_policy, xem semantic/access.py). Ở đây chỉ quản lý người:
một quản trị tạo tài khoản rồi gán nhóm + thuộc tính + mật khẩu tạm cho từng người (đăng nhập: api/routers/auth.py).
Không đặt mật khẩu thì "!" — chưa đăng nhập được, quản trị vẫn "Xem với quyền của" (header X-View-As) để thử.
Ghi / xoá tài khoản: chỉ quản trị (api/access_middleware.py ADMIN_ONLY).
"""
from __future__ import annotations

import re
from typing import Any, Optional

from fastapi import APIRouter, HTTPException, Query
from pydantic import BaseModel, Field
from sqlalchemy import select

from api.access_middleware import clear_cache
from api.models.app_user import ROLES, AppUser
from db.connection import get_internal_db_context
from semantic import access
from utils.passwords import hash_password

router = APIRouter(prefix="/access", tags=["Access"])

_NAME = re.compile(r"^[A-Za-z0-9_.\-]{2,64}$")
_KEY = re.compile(r"^[A-Za-z_][A-Za-z0-9_]{0,63}$")


class UserIn(BaseModel):
    username: str = Field(..., min_length=2, max_length=64)
    full_name: str = Field(..., min_length=1, max_length=255)
    role: str = "viewer"
    groups: list[str] = []
    attributes: dict[str, Any] = {}
    active: bool = True
    password: Optional[str] = Field(default=None, min_length=8, max_length=256)  # mật khẩu tạm — đổi ở lần đăng nhập đầu


class UserPatch(BaseModel):
    full_name: Optional[str] = Field(default=None, min_length=1, max_length=255)
    role: Optional[str] = None
    groups: Optional[list[str]] = None
    attributes: Optional[dict[str, Any]] = None
    active: Optional[bool] = None
    password: Optional[str] = Field(default=None, min_length=8, max_length=256)  # đặt lại mật khẩu (tạm)


def _bad(msg: str) -> HTTPException:
    return HTTPException(status_code=400, detail=msg)


def _out(u: AppUser) -> dict:
    return {"id": u.id, "username": u.username, "full_name": u.full_name, "role": u.role,
            "groups": u.groups or [], "attributes": u.attributes or {}, "active": u.active,
            "has_password": bool(u.password_hash and u.password_hash != "!"),
            "last_login_at": u.last_login_at.isoformat() + "Z" if u.last_login_at else None,
            "must_change_password": bool(u.must_change_password)}


def _clean_groups(groups: list[str]) -> list[str]:
    out = []
    for g in groups:
        g = (g or "").strip()
        if not g:
            continue
        if not _KEY.match(g):
            raise _bad(f"Tên nhóm {g!r} chỉ gồm chữ không dấu, số và dấu gạch dưới.")
        if g not in out:
            out.append(g)
    return out


def _clean_attributes(attrs: dict[str, Any]) -> dict[str, Any]:
    out: dict[str, Any] = {}
    for k, v in attrs.items():
        k = (k or "").strip()
        if not _KEY.match(k):
            raise _bad(f"Tên thuộc tính {k!r} chỉ gồm chữ không dấu, số và dấu gạch dưới.")
        if isinstance(v, list):
            vals = [str(x).strip() for x in v if str(x).strip()]
            if vals:
                out[k] = vals if len(vals) > 1 else vals[0]
        elif v is not None and str(v).strip():
            out[k] = str(v).strip() if not isinstance(v, (int, float, bool)) else v
    return out


@router.get("/me")
async def me():
    """Người hỏi của request này (header X-View-As); null = không giới hạn."""
    ctx = access.current()
    if ctx is None:
        return None
    return {"username": ctx.username, "full_name": ctx.full_name, "groups": list(ctx.groups),
            "attributes": ctx.attributes}


@router.get("/users")
async def list_users():
    async with get_internal_db_context() as db:
        rows = (await db.execute(select(AppUser).order_by(AppUser.role, AppUser.username))).scalars().all()
    if access.current() is not None:
        # người đang bị giới hạn chỉ cần danh sách để đổi người xem — không lộ thuộc tính của người khác
        return [{"username": u.username, "full_name": u.full_name, "groups": u.groups or []} for u in rows if u.active]
    return [_out(u) for u in rows]


@router.get("/vocabulary")
async def vocabulary(domain: str = Query("qldt")):
    """Nhóm và thuộc tính đang được dùng (trong chính sách của các chủ đề và trên tài khoản) — cho ô chọn ở giao diện."""
    from semantic.dictionary import load_dictionary

    d = await load_dictionary(domain)
    groups: set[str] = set()
    attrs: dict[str, set[str]] = {}
    for s in (d.subjects if d else []) or []:
        for p in access.policies_of(s):
            groups.update(g for g in access.policy_groups(p) if g != "*")
            for f in (p.get("row_level") or {}).get("filters") or []:
                for v in f.get("values") or []:
                    m = access._TEMPLATE.match(v.strip()) if isinstance(v, str) else None
                    if m:
                        attrs.setdefault(m.group(1), set()).add(f.get("member") or "")
    async with get_internal_db_context() as db:
        rows = (await db.execute(select(AppUser))).scalars().all()
    for u in rows:
        groups.update(u.groups or [])
        for k in (u.attributes or {}):
            attrs.setdefault(k, set())
    return {"groups": sorted(groups), "attributes": {k: sorted(x for x in v if x) for k, v in sorted(attrs.items())}}


@router.post("/users")
async def create_user(body: UserIn):
    if not _NAME.match(body.username):
        raise _bad("Tên đăng nhập chỉ gồm chữ không dấu, số, dấu chấm, gạch ngang, gạch dưới (2–64 ký tự).")
    if body.role not in ROLES:
        raise _bad(f"Vai trò phải là một trong: {', '.join(ROLES)}.")
    async with get_internal_db_context() as db:
        if (await db.execute(select(AppUser).where(AppUser.username == body.username))).scalar_one_or_none():
            raise _bad(f"Đã có tài khoản {body.username}.")
        u = AppUser(username=body.username, full_name=body.full_name.strip(), role=body.role,
                    groups=_clean_groups(body.groups), attributes=_clean_attributes(body.attributes),
                    active=body.active, must_change_password=True,
                    password_hash=hash_password(body.password) if body.password else "!")
        db.add(u)
        await db.commit()
        await db.refresh(u)
    clear_cache()
    return _out(u)


@router.put("/users/{user_id}")
async def update_user(user_id: str, body: UserPatch):
    async with get_internal_db_context() as db:
        u = (await db.execute(select(AppUser).where(AppUser.id == user_id))).scalar_one_or_none()
        if u is None:
            raise HTTPException(status_code=404, detail="Không có tài khoản này.")
        if body.full_name is not None:
            u.full_name = body.full_name.strip()
        if body.role is not None:
            if body.role not in ROLES:
                raise _bad(f"Vai trò phải là một trong: {', '.join(ROLES)}.")
            u.role = body.role
        if body.groups is not None:
            u.groups = _clean_groups(body.groups)
        if body.attributes is not None:
            u.attributes = _clean_attributes(body.attributes)
        if body.active is not None:
            u.active = body.active
        if body.password:
            # như Looker "Reset password": mật khẩu tạm, người đó phải đổi ở lần đăng nhập tới
            u.password_hash, u.must_change_password = hash_password(body.password), True
        await db.commit()
        await db.refresh(u)
    clear_cache()
    return _out(u)


@router.delete("/users/{user_id}")
async def delete_user(user_id: str):
    """Chỉ xoá được tài khoản người hỏi (viewer) tạo ở trang này; tài khoản làm mô hình thì tắt (active = false)."""
    async with get_internal_db_context() as db:
        u = (await db.execute(select(AppUser).where(AppUser.id == user_id))).scalar_one_or_none()
        if u is None:
            raise HTTPException(status_code=404, detail="Không có tài khoản này.")
        if u.role != "viewer":
            raise _bad("Tài khoản làm mô hình không xoá ở đây — tắt tài khoản thay vì xoá.")
        await db.delete(u)
        await db.commit()
    clear_cache()
    return {"ok": True}
