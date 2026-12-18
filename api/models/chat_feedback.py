"""
Phản hồi về câu trả lời của chatbot — vòng phản hồi kiểu Cortex Analyst (feedback → kho truy vấn đã kiểm chứng):
người dùng bấm 👍 / 👎 dưới câu trả lời, hoặc máy tự gắn cờ câu đáng ngờ (không trả lời được, phải hỏi lại, có
"Cần lưu ý", 0 dòng, lỗi chạy, người dùng hỏi lại gần như cùng câu). Quản trị viên xem ở trang Quy định nghiệp vụ ›
Câu hỏi cần xem: sửa khai báo, hỏi thử lại, hoặc lưu phiếu đúng thành câu mẫu.

Mỗi câu trả lời một dòng (answer_id do /chat sinh): máy gắn cờ trước, người dùng bấm sau thì cập nhật đúng dòng đó.
Lưu kèm câu hỏi, câu trả lời, SQL, vài dòng kết quả và phần giải thích (phiếu) vì lịch sử chat chỉ nằm ở trình duyệt.
"""
from datetime import datetime

from sqlalchemy import Column, DateTime, Integer, String, Text
from sqlalchemy.dialects.postgresql import JSONB

from db.connection import Base


class ChatFeedback(Base):
    __tablename__ = "chat_feedback"

    id = Column(Integer, primary_key=True, autoincrement=True)
    answer_id = Column(String(64), nullable=True, unique=True, index=True)
    domain = Column(String(32), nullable=True, index=True)
    session_id = Column(String(128), nullable=True)
    question = Column(Text, nullable=False)
    answer = Column(Text, nullable=True)
    sql = Column(Text, nullable=True)
    data = Column(JSONB, nullable=True)            # tối đa 20 dòng đầu của kết quả
    row_count = Column(Integer, nullable=True)
    explanation = Column(JSONB, nullable=True)     # phần "Vì sao ra kết quả này?" (có plan_ref = chủ đề + phiếu)
    subject = Column(String(64), nullable=True, index=True)   # tên mã chủ đề (view) nếu đi luồng chủ đề
    rating = Column(String(8), nullable=True)      # 'up' | 'down' | None (chưa ai bấm)
    reasons = Column(JSONB, nullable=True)         # người dùng chọn: ["understand", "filter", "number", "missing"]
    comment = Column(Text, nullable=True)
    auto_reasons = Column(JSONB, nullable=True)    # máy gắn cờ: ["Chưa trả lời được", …]
    status = Column(String(16), nullable=False, default="open", index=True)   # open | resolved | ignored
    resolution = Column(Text, nullable=True)
    resolved_by = Column(String(255), nullable=True)
    created_at = Column(DateTime, nullable=False, default=datetime.utcnow)
    updated_at = Column(DateTime, nullable=False, default=datetime.utcnow, onupdate=datetime.utcnow)
