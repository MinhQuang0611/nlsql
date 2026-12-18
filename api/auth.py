"""
Đăng nhập — như Cube: mỗi request mang JWT ở header `Authorization: Bearer <token>` (Cube: "JWTs can also be used to
pass additional information about the user, known as a security context"). Token chỉ ghi AI là ai (sub = tên đăng
nhập, role); nhóm + thuộc tính luôn tra ở bảng app_user phía server (api/access_middleware.py) nên sửa quyền ở trang
Phân quyền có hiệu lực ngay, không phải đăng nhập lại.

JWT HS256 viết bằng thư viện chuẩn (hmac + base64url) — đúng định dạng RFC 7519, thư viện JWT nào cũng đọc được; container
chưa có PyJWT. Khoá ký: AUTH_SECRET trong .env.
"""
from __future__ import annotations

import base64
import hashlib
import hmac
import json
import logging
import time
from contextvars import ContextVar
from dataclasses import dataclass

from config import get_settings

logger = logging.getLogger(__name__)


@dataclass(frozen=True)
class AuthUser:
    username: str
    full_name: str
    role: str  # viewer | editor | approver | admin

    @property
    def is_admin(self) -> bool:
        return self.role == "admin"


_user: ContextVar[AuthUser | None] = ContextVar("nlsql_auth_user", default=None)


def current_user() -> AuthUser | None:
    """Người đăng nhập của request đang chạy (None = chưa đăng nhập — chỉ có khi AUTH_REQUIRED=false)."""
    return _user.get()


def set_user(u: AuthUser | None):
    return _user.set(u)


def reset_user(token) -> None:
    _user.reset(token)


class TokenError(ValueError):
    pass


def _b64(data: bytes) -> str:
    return base64.urlsafe_b64encode(data).rstrip(b"=").decode()


def _unb64(text: str) -> bytes:
    return base64.urlsafe_b64decode(text + "=" * (-len(text) % 4))


def _secret() -> bytes:
    s = get_settings().auth_secret
    if not s or len(s) < 32:
        raise TokenError("Chưa đặt AUTH_SECRET (≥ 32 ký tự) trong .env — không ký / kiểm được token.")
    return s.encode()


def issue(username: str, role: str, hours: int | None = None) -> tuple[str, int]:
    """(token, thời điểm hết hạn — giây epoch)."""
    now = int(time.time())
    exp = now + 3600 * (hours or get_settings().auth_token_hours)
    head = _b64(json.dumps({"alg": "HS256", "typ": "JWT"}, separators=(",", ":")).encode())
    body = _b64(json.dumps({"sub": username, "role": role, "iat": now, "exp": exp}, separators=(",", ":")).encode())
    sig = _b64(hmac.new(_secret(), f"{head}.{body}".encode(), hashlib.sha256).digest())
    return f"{head}.{body}.{sig}", exp


def verify(token: str) -> dict:
    """Payload của token hợp lệ; sai chữ ký / sai định dạng / hết hạn → TokenError."""
    try:
        head, body, sig = token.split(".")
        header = json.loads(_unb64(head))
    except Exception as exc:  # noqa: BLE001
        raise TokenError("Token không đúng định dạng.") from exc
    if header.get("alg") != "HS256":  # không nhận "alg": "none" hay thuật toán khác
        raise TokenError("Token dùng thuật toán không hỗ trợ.")
    want = hmac.new(_secret(), f"{head}.{body}".encode(), hashlib.sha256).digest()
    try:
        got = _unb64(sig)
    except Exception as exc:  # noqa: BLE001
        raise TokenError("Token không đúng định dạng.") from exc
    if not hmac.compare_digest(want, got):
        raise TokenError("Chữ ký token không hợp lệ.")
    try:
        payload = json.loads(_unb64(body))
    except Exception as exc:  # noqa: BLE001
        raise TokenError("Token không đúng định dạng.") from exc
    if int(payload.get("exp") or 0) < time.time():
        raise TokenError("Phiên đăng nhập đã hết hạn.")
    if not payload.get("sub"):
        raise TokenError("Token thiếu người dùng.")
    return payload


# ── chặn đoán mật khẩu: 5 lần sai / 5 phút cho mỗi tên đăng nhập + mỗi địa chỉ ──
_FAILS: dict[str, list[float]] = {}
_WINDOW, _MAX_FAILS = 300, 5


def locked(*keys: str) -> bool:
    now = time.time()
    for k in keys:
        _FAILS[k] = [t for t in _FAILS.get(k, []) if now - t < _WINDOW]
        if len(_FAILS[k]) >= _MAX_FAILS:
            return True
    return False


def failed(*keys: str) -> None:
    now = time.time()
    for k in keys:
        _FAILS.setdefault(k, []).append(now)


def succeeded(*keys: str) -> None:
    for k in keys:
        _FAILS.pop(k, None)
