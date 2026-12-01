"""
Truy vấn đã lưu của trang Khám phá — như Look của Looker / truy vấn lưu của Cube Playground: đặt tên một truy vấn (chủ
đề, chỉ tiêu, cột chia, bộ lọc) để mở lại, gửi cho người khác. Lưu đúng truy vấn của bộ máy (semantic/engine.py), không
lưu SQL — sửa định nghĩa chỉ tiêu thì truy vấn đã lưu tự theo.
"""
from datetime import datetime

from sqlalchemy import Column, DateTime, Integer, String, Text, UniqueConstraint
from sqlalchemy.dialects.postgresql import JSONB

from db.connection import Base


class SavedQuery(Base):
    __tablename__ = "saved_query"
    __table_args__ = (UniqueConstraint("domain", "name", name="uq_saved_query_domain_name"),)

    id = Column(Integer, primary_key=True, autoincrement=True)
    domain = Column(String(32), nullable=False, index=True)
    name = Column(String(255), nullable=False)
    description = Column(Text, nullable=True)
    query = Column(JSONB, nullable=False)          # Query của trang Khám phá (view/root, dimensions, metrics, filters…)
    created_by = Column(String(255), nullable=True)
    created_at = Column(DateTime, nullable=False, default=datetime.utcnow)
    updated_at = Column(DateTime, nullable=False, default=datetime.utcnow, onupdate=datetime.utcnow)
