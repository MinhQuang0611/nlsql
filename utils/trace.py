"""
Dấu vết xử lý cho popup "Vì sao ra kết quả này?": các lần CODE tự sửa (đổi chỉ tiêu, bỏ quy tắc, bỏ điều kiện tự chế,
tự thêm cột GROUP BY, bỏ JOIN thừa, thêm WITH TIES…). Các luật đã ghi log khi sửa; thay vì chèn lệnh ghi vào từng chỗ,
node được bọc bằng with_fixes: trong lúc node chạy, một bộ thu log (theo ContextVar, riêng từng câu hỏi) giữ các dòng
log về sửa đổi, rồi trả về trong khoá "fixes" của state update.
"""
from __future__ import annotations

import functools
import logging
import re
from contextvars import ContextVar

_FIXES: ContextVar[list[str] | None] = ContextVar("nlsql_fixes", default=None)
_WATCH = ("agents.schema_agent", "agents.sql_check_agent", "agents.data_check_agent")
# Dòng log nào là "code đã sửa" — chỉ các động từ sửa đổi, bỏ log thông tin thường.
_KEEP = re.compile(r"^(bỏ |đổi |suy |quét câu hỏi|tự |thêm |chọn chỉ tiêu trước|luồng view|câu hỏi liệt kê|câu hỏi chia theo|câu xếp hạng|xếp hạng mà|"
                   r"chỉ tiêu \S+ không có căn cứ|"
                   r"lựa chọn lần|kết quả chọn bảng quá dài|\".*\": .*(→|không đổi|cắt về|không ai khớp))")
_TAG = re.compile(r"^\[[A-Za-z]+\]\s*")


class _Collector(logging.Handler):
    def emit(self, record: logging.LogRecord) -> None:
        bucket = _FIXES.get()
        if bucket is None or record.name not in _WATCH:
            return
        try:
            msg = _TAG.sub("", record.getMessage()).split("\n")[0].strip()
        except Exception:
            return
        if _KEEP.search(msg) and msg not in bucket:
            bucket.append(msg[:220] + ("…" if len(msg) > 220 else ""))


_handler = _Collector(level=logging.INFO)
for _name in _WATCH:
    logging.getLogger(_name).addHandler(_handler)
    if logging.getLogger(_name).level == logging.NOTSET:
        logging.getLogger(_name).setLevel(logging.INFO)


def with_fixes(node):
    """Bọc node LangGraph: gom các dòng log sửa đổi trong lúc node chạy vào khoá "fixes" của kết quả."""
    @functools.wraps(node)
    async def wrapped(state):
        token = _FIXES.set([])
        try:
            out = await node(state)
            fixes = list(_FIXES.get() or [])
        finally:
            _FIXES.reset(token)
        if fixes and isinstance(out, dict):
            out = {**out, "fixes": fixes}
        return out
    return wrapped
