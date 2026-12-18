"""
Quy tắc có điều kiện (trang Quy định nghiệp vụ, loại "Quy tắc có điều kiện"): ngưỡng nghiệp vụ mà
câu hỏi "có bị / có đủ / có nên" cần, ví dụ cảnh báo học vụ khi điểm tích luỹ hệ 4 dưới ngưỡng.

Khác quy định chữ (bảng QuyDinhNghiepVu, đi qua Qdrant cho node knowledge): điều kiện lưu thành
cột / phép so / giá trị, nên code tự điền vào kế hoạch và lint kiểm SQL — LLM không chép lại con số.
Tách bảng riêng thay vì thêm cột vào QuyDinhNghiepVu để không đụng dữ liệu đang có.
"""
from datetime import datetime

from sqlalchemy import CheckConstraint, Column, DateTime, Integer, String, Text, UniqueConstraint
from sqlalchemy.dialects.postgresql import JSONB

from db.connection import Base


class ExpertRule(Base):
    __tablename__ = "expert_rule"
    __table_args__ = (
        UniqueConstraint("domain", "name", name="uq_expert_rule_domain_name"),
        CheckConstraint("combine IN ('AND', 'OR')", name="ck_expert_rule_combine"),
    )

    id = Column(Integer, primary_key=True, autoincrement=True)
    domain = Column(String(32), nullable=False, index=True)
    name = Column(String(64), nullable=False)                  # tên mã: canh_bao_hoc_vu
    label = Column(String(255), nullable=False)                # tên hiển thị
    description = Column(Text, nullable=True)
    conditions = Column(JSONB, nullable=False, default=list)   # [{table, column, op, values, expr}]
    combine = Column(String(3), nullable=False, default="AND")
    outcome_true = Column(Text, nullable=False)                # kết luận khi thoả điều kiện
    outcome_false = Column(Text, nullable=True)                # kết luận khi không thoả
    exceptions = Column(Text, nullable=True)                   # ngoại lệ, câu trả lời phải nhắc
    synonyms = Column(JSONB, nullable=False, default=list)     # cách người dùng gọi quy tắc
    examples = Column(JSONB, nullable=False, default=list)     # câu hỏi mẫu
    updated_by = Column(String(255), nullable=True)
    created_at = Column(DateTime, nullable=False, default=datetime.utcnow)
    updated_at = Column(DateTime, nullable=False, default=datetime.utcnow, onupdate=datetime.utcnow)
