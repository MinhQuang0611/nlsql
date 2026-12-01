"""
Che thông tin cá nhân — dùng chung cho trang Khám phá và trước khi đưa kết quả truy vấn cho AI.

Như Cube: chính sách che dữ liệu áp cả khi dùng AI ("data masking policies enforced by Cube are also enforced in AI API
usage"); Databricks Genie không gửi dữ liệu theo dòng cho mô hình bên thứ ba. Ở đây: cột đã đánh dấu "thông tin cá nhân"
trên Semantic Layer (is_pii) được che trước khi vào prompt (viết câu trả lời, chọn biểu đồ). Bảng dữ liệu hiển thị cho
người có quyền vẫn giữ giá trị thật — chỉ phần gửi ra nhà cung cấp mô hình là bị che.
"""
from __future__ import annotations

from typing import Any


def mask_value(value: Any) -> Any:
    """Giữ chữ đầu mỗi từ ("Nguyễn Văn An" → "N••• V••• A•••"); số dài giữ 2 đầu 2 cuối ("0912345678" → "09••••••78")."""
    if value is None:
        return None
    s = str(value)
    if s.replace(" ", "").isdigit() and len(s) > 4:
        return s[:2] + "•" * (len(s) - 4) + s[-2:]
    return " ".join((w[0] + "•••") if w else w for w in s.split(" "))


def mask_rows(rows: list[dict[str, Any]], keys: list[str] | set[str] | None) -> list[dict[str, Any]]:
    """Bản sao các dòng với cột cá nhân đã che (không sửa dữ liệu gốc)."""
    keys = set(keys or [])
    if not keys:
        return rows
    return [{k: (mask_value(v) if k in keys else v) for k, v in r.items()} for r in rows]
