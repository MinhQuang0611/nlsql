"""Đăng nhập / đổi mật khẩu (api/auth.py). Bảng tài khoản: app_user (mật khẩu băm scrypt — utils/passwords.py)."""
from __future__ import annotations

import asyncio
import logging
from datetime import datetime

from fastapi import APIRouter, HTTPException, Request
from pydantic import BaseModel, Field
from sqlalchemy import select

from api import auth
from api.models.app_user import AppUser
from config import get_settings
from db.connection import get_internal_db_context
from semantic import access
from utils.passwords import hash_password, verify_password

logger = logging.getLogger(__name__)

router = APIRouter(prefix="/auth", tags=["Auth"])

MIN_PASSWORD = 8


class LoginIn(BaseModel):
    username: str = Field(..., min_length=1, max_length=64)
    password: str = Field(..., min_length=1, max_length=256)


class PasswordIn(BaseModel):
    old_password: str = Field(..., min_length=1, max_length=256)
    new_password: str = Field(..., min_length=MIN_PASSWORD, max_length=256)


def _user_out(u: AppUser) -> dict:
    return {"username": u.username, "full_name": u.full_name, "role": u.role, "groups": u.groups or [],
            "attributes": u.attributes or {}, "must_change_password": bool(u.must_change_password)}


class DemoIn(BaseModel):
    username: str = Field(..., min_length=1, max_length=64)


@router.get("/config")
async def auth_config():
    """Giao diện hỏi có bắt đăng nhập không (AUTH_REQUIRED) và các tài khoản có nút đăng nhập nhanh (AUTH_DEMO_ACCOUNTS)."""
    settings = get_settings()
    names = settings.demo_accounts()
    demo = []
    if names:
        async with get_internal_db_context() as db:
            rows = (await db.execute(select(AppUser).where(AppUser.username.in_(names), AppUser.active.is_(True)))).scalars().all()
        by = {u.username: u for u in rows}
        demo = [{"username": u.username, "full_name": u.full_name, "role": u.role, "groups": u.groups or [],
                 "attributes": u.attributes or {}} for n in names if (u := by.get(n))]
    return {"required": settings.auth_required, "demo": demo}


@router.post("/demo-login")
async def demo_login(body: DemoIn):
    """TẠM cho demo: vào bằng một tài khoản trong AUTH_DEMO_ACCOUNTS mà không cần mật khẩu. Tài khoản ngoài danh sách →
    403. Xoá AUTH_DEMO_ACCOUNTS trong .env là tắt."""
    if body.username not in get_settings().demo_accounts():
        raise HTTPException(status_code=403, detail="Tài khoản này không có đăng nhập nhanh.")
    async with get_internal_db_context() as db:
        u = (await db.execute(select(AppUser).where(AppUser.username == body.username, AppUser.active.is_(True)))).scalar_one_or_none()
        if u is None:
            raise HTTPException(status_code=403, detail="Tài khoản không còn hoạt động.")
        u.last_login_at = datetime.utcnow()
        await db.commit()
        await db.refresh(u)
    logger.warning("[Auth] đăng nhập nhanh (demo) bằng %s", u.username)
    token, exp = auth.issue(u.username, u.role)
    # đăng nhập nhanh không bắt đổi mật khẩu (tài khoản demo có thể chưa có mật khẩu)
    return {"token": token, "expires_at": exp, "user": {**_user_out(u), "must_change_password": False}}


@router.post("/login")
async def login(body: LoginIn, request: Request):
    ip = request.client.host if request.client else "?"
    keys = (f"u:{body.username.lower()}", f"ip:{ip}")
    if auth.locked(*keys):
        raise HTTPException(status_code=429, detail="Sai mật khẩu quá nhiều lần — thử lại sau 5 phút.")
    async with get_internal_db_context() as db:
        u = (await db.execute(select(AppUser).where(AppUser.username == body.username))).scalar_one_or_none()
        # scrypt chạy trong luồng riêng (chậm có chủ ý); tài khoản không có / chưa đặt mật khẩu ("!") vẫn trả cùng lỗi
        ok = bool(u and u.active and u.password_hash and u.password_hash != "!" and
                  await asyncio.to_thread(verify_password, body.password, u.password_hash))
        if not ok:
            auth.failed(*keys)
            raise HTTPException(status_code=401, detail="Sai tên đăng nhập hoặc mật khẩu.")
        auth.succeeded(*keys)
        u.last_login_at = datetime.utcnow()
        await db.commit()
        await db.refresh(u)
    token, exp = auth.issue(u.username, u.role)
    return {"token": token, "expires_at": exp, "user": _user_out(u)}


@router.get("/me")
async def me():
    """Người đang đăng nhập (null khi chưa) và người đang được xem với quyền của (null khi không đóng vai)."""
    u = auth.current_user()
    ctx = access.current()
    out = None
    if u is not None:
        async with get_internal_db_context() as db:
            row = (await db.execute(select(AppUser).where(AppUser.username == u.username))).scalar_one_or_none()
        out = _user_out(row) if row else None
    return {"user": out, "required": get_settings().auth_required,
            "viewing_as": {"username": ctx.username, "full_name": ctx.full_name, "groups": list(ctx.groups),
                           "sudo": ctx.sudo} if ctx else None}


@router.post("/password")
async def change_password(body: PasswordIn):
    u = auth.current_user()
    if u is None:
        raise HTTPException(status_code=401, detail="Cần đăng nhập.")
    async with get_internal_db_context() as db:
        row = (await db.execute(select(AppUser).where(AppUser.username == u.username))).scalar_one_or_none()
        if row is None or not await asyncio.to_thread(verify_password, body.old_password, row.password_hash or ""):
            raise HTTPException(status_code=400, detail="Mật khẩu hiện tại không đúng.")
        if body.new_password == body.old_password:
            raise HTTPException(status_code=400, detail="Mật khẩu mới phải khác mật khẩu cũ.")
        row.password_hash = await asyncio.to_thread(hash_password, body.new_password)
        row.must_change_password = False
        await db.commit()
    return {"ok": True}
