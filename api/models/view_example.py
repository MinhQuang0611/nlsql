"""
Câu hỏi mẫu của chủ đề — như golden query của Looker / câu mẫu kèm truy vấn đúng của Cube AI: phòng nghiệp vụ duyệt
"câu hỏi này → phiếu đúng là thế này". Luồng lập phiếu theo view (agents/view_planner.py) đưa các câu mẫu của chủ đề
vào prompt để AI điền phiếu theo đúng cách đã duyệt.

query: phiếu theo thành phần của view — {"measures": [...], "dimensions": ["Bảng.cột"], "filters": [{"member":
"Bảng.cột", "op": "=", "value": ...}], "segment": tên quy tắc | null, "order": "desc" | "asc" | null, "top_n": int | null}.
"""
from datetime import datetime

from sqlalchemy import Column, DateTime, Integer, String, Text
from sqlalchemy.dialects.postgresql import JSONB

from db.connection import Base


class ViewExample(Base):
    __tablename__ = "view_example"

    id = Column(Integer, primary_key=True, autoincrement=True)
    domain = Column(String(32), nullable=False, index=True)
    subject = Column(String(64), nullable=False, index=True)   # tên mã chủ đề (subject_area.name)
    question = Column(Text, nullable=False)
    query = Column(JSONB, nullable=False)
    note = Column(Text, nullable=True)
    updated_by = Column(String(255), nullable=True)
    created_at = Column(DateTime, nullable=False, default=datetime.utcnow)
    updated_at = Column(DateTime, nullable=False, default=datetime.utcnow, onupdate=datetime.utcnow)
