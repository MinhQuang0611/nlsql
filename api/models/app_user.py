"""
Tài khoản quản trị của nlsql: người soạn, người duyệt định nghĩa semantic layer, và admin.

Vai trò (xem docs/plan_semantic_layer.md §6.1):
- editor   : soạn, sửa bản nháp, gửi duyệt
- approver : duyệt / từ chối, xuất bản release
- admin    : mọi quyền của approver + quản lý tài khoản, quay lại release cũ
- viewer   : người hỏi (chatbot, Khám phá, Dashboard) — không làm mô hình

Phân quyền dữ liệu (semantic/access.py, như groups + user attributes của Looker / securityContext của Cube):
- groups     : nhóm, khớp với `group` của chính sách trên chủ đề ("khoa", "phong_dao_tao"…)
- attributes : thuộc tính, bộ lọc dòng đọc qua "{ securityContext.<tên> }" — {"don_vi": "KCN1"} hoặc danh sách
"""
import uuid
from datetime import datetime

from sqlalchemy import Boolean, CheckConstraint, Column, DateTime, String
from sqlalchemy.dialects.postgresql import JSONB

from db.connection import Base

ROLES = ("viewer", "editor", "approver", "admin")


class AppUser(Base):
    __tablename__ = "app_user"
    __table_args__ = (
        CheckConstraint(f"role IN {ROLES}", name="ck_app_user_role"),
    )

    id = Column(String(36), primary_key=True, default=lambda: str(uuid.uuid4()))
    username = Column(String(64), nullable=False, unique=True, index=True)
    full_name = Column(String(255), nullable=False)
    role = Column(String(16), nullable=False)
    password_hash = Column(String(255), nullable=False)   # "!" = chưa đặt mật khẩu (tạo từ trang Phân quyền)
    groups = Column(JSONB, nullable=False, default=list)
    attributes = Column(JSONB, nullable=False, default=dict)
    active = Column(Boolean, nullable=False, default=True)
    # Tài khoản tạo sẵn phải đổi mật khẩu ở lần đăng nhập đầu tiên.
    must_change_password = Column(Boolean, nullable=False, default=True)
    created_at = Column(DateTime, nullable=False, default=datetime.utcnow)
    last_login_at = Column(DateTime, nullable=True)
