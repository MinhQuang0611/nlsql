"""
Dashboard — như dashboard của Looker: một trang gồm nhiều ô, mỗi ô là một truy vấn đã lưu (bảng saved_query) hiện thành
biểu đồ / số liệu / bảng. Ô chỉ trỏ tới truy vấn đã lưu (không chép truy vấn) — sửa truy vấn thì ô tự theo.

tiles: [{"id": str, "saved_query_id": int, "title": str | null, "viz": "auto"|"bar"|"hbar"|"line"|"single"|"table",
         "w": 1 | 2}]   — w = 1 nửa hàng, 2 cả hàng; thứ tự trong danh sách là thứ tự hiện.
"""
from datetime import datetime

from sqlalchemy import Column, DateTime, Integer, String, Text, UniqueConstraint
from sqlalchemy.dialects.postgresql import JSONB

from db.connection import Base


class Dashboard(Base):
    __tablename__ = "dashboard"
    __table_args__ = (UniqueConstraint("domain", "name", name="uq_dashboard_domain_name"),)

    id = Column(Integer, primary_key=True, autoincrement=True)
    domain = Column(String(32), nullable=False, index=True)
    name = Column(String(255), nullable=False)
    description = Column(Text, nullable=True)
    tiles = Column(JSONB, nullable=False, default=list)
    # bộ lọc chung (như dashboard filter của Looker): [{"id", "label", "view", "table", "column", "values"}] — values là
    # giá trị mặc định khi mở dashboard; người xem đổi tạm trên trang, "Lưu làm mặc định" mới ghi lại
    filters = Column(JSONB, nullable=False, default=list)
    created_by = Column(String(255), nullable=True)
    created_at = Column(DateTime, nullable=False, default=datetime.utcnow)
    updated_at = Column(DateTime, nullable=False, default=datetime.utcnow, onupdate=datetime.utcnow)
