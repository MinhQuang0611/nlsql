"""
Người hỏi của mỗi request — như securityContext của Cube.

Hai đường, đều tra nhóm + thuộc tính ở bảng app_user phía server (không tin thứ trình duyệt gửi):
  1. Đăng nhập: `Authorization: Bearer <JWT>` (api/auth.py). Tài khoản vai trò viewer (người hỏi) luôn bị giới hạn theo
     quyền của chính họ; vai trò làm mô hình (editor / approver / admin) không giới hạn dữ liệu.
  2. "Xem với quyền của": `X-View-As: <tên đăng nhập>` — Sudo as user của Looker / Playground security context của Cube.
     Chỉ quản trị dùng được; khi chưa đăng nhập thì chỉ được lúc AUTH_REQUIRED=false (giống dev mode của Cube).

AUTH_REQUIRED=true: mọi /api/v1 (trừ đăng nhập) cần token. Người bị giới hạn chỉ dùng được các chức năng hỏi dữ liệu
(danh sách ALLOWED — như quyền access_data / explore của Looker); còn lại 403 — mặc định là chặn.
"""
from __future__ import annotations

import dataclasses
import json
import logging
import re
import time

from api import auth
from config import get_settings
from semantic import access

logger = logging.getLogger(__name__)

HEADER = b"x-view-as"
_TTL = 30  # giây — sửa nhóm / thuộc tính ở trang Phân quyền thì tối đa 30 giây sau có hiệu lực
_cache: dict[str, tuple[float, tuple[auth.AuthUser, access.AccessContext] | None]] = {}

# không cần đăng nhập
PUBLIC = [(m, re.compile(p)) for m, p in [
    ("POST", r"^/api/v1/auth/(login|demo-login)$"),
    ("GET", r"^/api/v1/auth/(config|me)$"),
]]

# (phương thức, đường dẫn) người bị giới hạn được gọi. Ngoài danh sách = 403.
ALLOWED = [(m, re.compile(p)) for m, p in [
    ("POST", r"^/api/v1/((qldt|tcns)/)?chat(/stream)?$"),
    ("POST", r"^/api/v1/chat_to_chart$"),
    ("GET", r"^/api/v1/chat/suggestions$"),
    ("POST", r"^/api/v1/chart$"),
    ("GET", r"^/api/v1/dictionary/[^/]+/explore-views$"),
    ("GET", r"^/api/v1/dictionary/[^/]+/explore/views/[^/]+/fields$"),
    ("POST", r"^/api/v1/dictionary/[^/]+/explore(/drill)?$"),
    ("GET", r"^/api/v1/dictionary/[^/]+/calendar$"),
    ("GET", r"^/api/v1/(dashboards|saved-queries)$"),
    ("POST", r"^/api/v1/feedback$"),
    ("GET", r"^/api/v1/access/(me|users)$"),
    ("GET", r"^/api/v1/auth/(config|me)$"),
    ("POST", r"^/api/v1/auth/(login|demo-login|password)$"),
]]

# chỉ quản trị (khi đã đăng nhập): quản lý tài khoản
ADMIN_ONLY = [(m, re.compile(p)) for m, p in [
    ("POST", r"^/api/v1/access/users$"),
    ("PUT", r"^/api/v1/access/users/[^/]+$"),
    ("DELETE", r"^/api/v1/access/users/[^/]+$"),
]]


def _match(rules, method: str, path: str) -> bool:
    return any(method == m and p.match(path) for m, p in rules)


def allowed(method: str, path: str) -> bool:
    if not path.startswith("/api/"):
        return True  # trang tĩnh, tài liệu API… — không đọc dữ liệu
    return _match(ALLOWED, method, path)


async def _load(username: str) -> tuple[auth.AuthUser, access.AccessContext] | None:
    """Tài khoản đang hoạt động → (người đăng nhập, quyền dữ liệu). Cache _TTL giây."""
    now = time.monotonic()
    hit = _cache.get(username)
    if hit and now - hit[0] < _TTL:
        return hit[1]
    from sqlalchemy import select

    from api.models.app_user import AppUser
    from db.connection import get_internal_db_context

    async with get_internal_db_context() as db:
        u = (await db.execute(select(AppUser).where(AppUser.username == username, AppUser.active.is_(True)))).scalar_one_or_none()
    out = None
    if u is not None:
        out = (auth.AuthUser(u.username, u.full_name or "", u.role),
               access.AccessContext(username=u.username, full_name=u.full_name or "",
                                    groups=tuple(str(g) for g in (u.groups or [])), attributes=dict(u.attributes or {})))
    _cache[username] = (now, out)
    return out


async def load_context(username: str) -> access.AccessContext | None:
    got = await _load(username)
    return got[1] if got else None


def clear_cache() -> None:
    _cache.clear()


async def _deny(send, status: int, message: str) -> None:
    body = json.dumps({"detail": message}, ensure_ascii=False).encode("utf-8")
    headers = [(b"content-type", b"application/json; charset=utf-8"), (b"content-length", str(len(body)).encode())]
    if status == 401:
        headers.append((b"www-authenticate", b"Bearer"))
    await send({"type": "http.response.start", "status": status, "headers": headers})
    await send({"type": "http.response.body", "body": body})


class AccessMiddleware:
    """ASGI thuần (không dùng BaseHTTPMiddleware) để người hỏi đặt trong contextvar đi theo cả request, kể cả phần trả
    luồng (SSE) và các node của LangGraph."""

    def __init__(self, app):
        self.app = app

    async def __call__(self, scope, receive, send):
        if scope["type"] != "http":
            return await self.app(scope, receive, send)
        method, path = scope.get("method", "GET"), scope.get("path", "")
        if method == "OPTIONS" or not path.startswith("/api/"):
            return await self.app(scope, receive, send)
        headers = dict(scope.get("headers") or [])
        settings = get_settings()

        # 1. đăng nhập
        user, own = None, None
        bearer = headers.get(b"authorization", b"").decode("latin-1").strip()
        if bearer.lower().startswith("bearer "):
            try:
                payload = auth.verify(bearer[7:].strip())
            except auth.TokenError as exc:
                return await _deny(send, 401, str(exc))
            got = await _load(str(payload["sub"]))
            if got is None:
                return await _deny(send, 401, "Tài khoản không còn hoạt động.")
            user, own = got
        if user is None and settings.auth_required and not _match(PUBLIC, method, path):
            return await _deny(send, 401, "Cần đăng nhập.")

        # 2. quyền dữ liệu của request
        ctx = None
        view_as = headers.get(HEADER, b"").decode("utf-8", "ignore").strip()
        if user is not None and user.role == "viewer":
            ctx = own  # người hỏi đăng nhập: luôn theo quyền của chính họ, không đóng vai được người khác
        elif view_as:
            if user is not None and not user.is_admin:
                return await _deny(send, 403, "Chỉ quản trị dùng được \"Xem với quyền của\".")
            ctx = await load_context(view_as)
            if ctx is None:
                return await _deny(send, 403, f"Không có tài khoản đang hoạt động tên {view_as}.")
            ctx = dataclasses.replace(ctx, sudo=True)

        if user is not None and not user.is_admin and _match(ADMIN_ONLY, method, path):
            return await _deny(send, 403, "Chỉ quản trị quản lý được tài khoản.")
        if ctx is not None and not allowed(method, path):
            logger.info("[Access] %s (%s) bị chặn: %s %s", ctx.username, ",".join(ctx.groups), method, path)
            return await _deny(send, 403, f"Tài khoản {ctx.label} không dùng được chức năng này.")

        t_user, t_ctx = auth.set_user(user), access.set_current(ctx)
        try:
            await self.app(scope, receive, send)
        finally:
            access.reset(t_ctx)
            auth.reset_user(t_user)
