"""
Chủ đề (subject area) — trang Quy định nghiệp vụ, tab "Chủ đề". Giống explore của Looker / view của Cube:
gom các bảng hay hỏi cùng nhau, và khai điều kiện mặc định cho cả nhóm thay vì gắn vào từng chỉ tiêu.

Điều kiện mặc định trỏ tới điều kiện lọc đã đặt tên trên trang Semantic Layer ({table, filter}). Nó được NHẢ
(không áp) khi câu hỏi đã nói gì đó về đúng cột ấy, khi câu hỏi có từ nhả mặc định ("toàn bộ", "tất cả"…), khi
chỉ tiêu nằm trong danh sách miễn, hoặc khi chỉ tiêu tự tính trên cột đó — kiểu conditionally_filter … unless.
"""
from datetime import datetime

from sqlalchemy import Column, DateTime, Integer, String, Text, UniqueConstraint
from sqlalchemy.dialects.postgresql import JSONB

from db.connection import Base


class SubjectArea(Base):
    __tablename__ = "subject_area"
    __table_args__ = (UniqueConstraint("domain", "name", name="uq_subject_area_domain_name"),)

    id = Column(Integer, primary_key=True, autoincrement=True)
    domain = Column(String(32), nullable=False, index=True)
    name = Column(String(64), nullable=False)                    # tên mã: ho_so_sinh_vien
    label = Column(String(255), nullable=False)                  # tên hiển thị
    description = Column(Text, nullable=True)
    base_tables = Column(JSONB, nullable=False, default=list)     # bảng chính: chỉ tiêu của các bảng này thuộc chủ đề
    tables = Column(JSONB, nullable=False, default=list)          # bảng đi kèm
    default_filters = Column(JSONB, nullable=False, default=list)  # [{table, filter}]
    release_words = Column(JSONB, nullable=False, default=list)    # câu hỏi có các cụm này thì bỏ mặc định
    exempt_metrics = Column(JSONB, nullable=False, default=list)   # chỉ tiêu không áp mặc định
    # Thành phần view đưa ra cho AI, như `includes` của view Cube: {"dimensions": ["Bảng.cột"], "measures": [tên chỉ
    # tiêu], "segments": [tên quy tắc]}. NULL = tự gợi ý (cột đã mô tả, chỉ tiêu của bảng chính, quy tắc trong view).
    members = Column(JSONB, nullable=True)
    # Hướng dẫn cho AI của chủ đề — như agent instructions của Looker: vài dòng quy ước nghiệp vụ (viết bằng nghĩa, theo tên
    # trường / chỉ tiêu), luôn đưa vào prompt lập phiếu của chủ đề này.
    instructions = Column(Text, nullable=True)
    # Phân quyền dữ liệu — access_policy của view Cube (semantic/access.py): [{group, member_level, row_level}].
    # Rỗng = không giới hạn; có chính sách thì nhóm không khớp chính sách nào bị từ chối.
    access_policy = Column(JSONB, nullable=False, default=list)
    updated_by = Column(String(255), nullable=True)
    created_at = Column(DateTime, nullable=False, default=datetime.utcnow)
    updated_at = Column(DateTime, nullable=False, default=datetime.utcnow, onupdate=datetime.utcnow)
