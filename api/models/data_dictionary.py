"""
Data dictionary: metadata bảng / cột do admin khai trên trang /semantic-layer của wren-ui.

`dataset_dictionary` mỗi bảng dữ liệu một dòng, khoá theo (domain, dataset_name) vì domain qldt
chạy trên ClickHouse — không có id bảng hay khoá ngoại trong DB để dựa vào. Điều kiện lọc, chỉ
tiêu và grain là danh sách nhỏ luôn lưu cùng bảng, nên nằm trong cột JSONB của chính dòng này.
`column_dictionary` mỗi cột một dòng. Chưa bấm Lưu thì chưa có dòng nào: API trả bản điền sẵn
từ danh mục Qdrant để admin sửa rồi lưu.

`relationship_contract` tách riêng vì một quan hệ nối hai bảng và có vòng đời duyệt riêng
(candidate → approved → revoked), ghi ngay khi bấm Kiểm tra / Duyệt / Thu hồi, không chờ nút Lưu.

Đặc tả: màn hình Semantic Layer (Data Dictionary) cho wren-ui.
"""
from datetime import datetime

from sqlalchemy import (
    Boolean, CheckConstraint, Column, DateTime, ForeignKey, Integer, String, Text, UniqueConstraint,
)
from sqlalchemy.dialects.postgresql import JSONB

from db.connection import Base

SEMANTIC_ROLES = ("key", "measure", "dimension", "label", "time", "row_kind", "attribute")
AGGREGATIONS = ("SUM", "AVG", "MIN", "MAX", "COUNT", "COUNT_DISTINCT")
DATASET_TYPES = ("base", "aggregate")
LAYERS = ("danh_muc", "nghiep_vu", "tong_hop", "ky_thuat")
TEMPORAL_KINDS = ("date", "timestamp")
REL_STATUSES = ("candidate", "approved", "revoked")
REL_SOURCES = ("database", "dictionary", "naming")


class DatasetDictionary(Base):
    __tablename__ = "dataset_dictionary"
    __table_args__ = (
        UniqueConstraint("domain", "dataset_name", name="uq_dataset_dictionary_domain_name"),
        CheckConstraint(f"dataset_type IN {DATASET_TYPES}", name="ck_dataset_dictionary_type"),
    )

    id = Column(Integer, primary_key=True, autoincrement=True)
    domain = Column(String(32), nullable=False, index=True)
    dataset_name = Column(String(255), nullable=False)          # tên bảng vật lý
    display_name = Column(String(255), nullable=True)
    description = Column(Text, nullable=True)
    grain = Column(Text, nullable=True)                         # "một dòng là gì", cho người đọc
    synonyms = Column(JSONB, nullable=False, default=list)      # cách người dùng gọi bảng
    business_group = Column(String(255), nullable=True)         # nhóm nghiệp vụ: Sinh viên, Điểm…
    layer = Column(String(32), nullable=True)                   # chỉ để nhóm cho dễ nhìn
    dataset_type = Column(String(32), nullable=False, default="base")
    create_column = Column(String(255), nullable=True)
    time_column = Column(String(255), nullable=True)
    row_kind_column = Column(String(255), nullable=True)        # cột phân loại dòng, khi bảng trộn nhiều grain
    # Cột kỳ / năm để hiểu "năm nay", "kỳ này", "năm ngoái": có thể nằm ở bảng nối nhiều → một (SinhVien lấy năm khoá
    # ở KhoaNganh.namBatDau). period_kind: year (số năm 2025) | semester (mã học kỳ 20252, trỏ bảng lịch HocKy).
    period_table = Column(String(255), nullable=True)
    period_column = Column(String(255), nullable=True)
    period_kind = Column(String(16), nullable=True)
    grains = Column(JSONB, nullable=False, default=list)        # [{row_kind_value, label, grain}]
    filters = Column(JSONB, nullable=False, default=list)       # điều kiện lọc đặt tên
    metrics = Column(JSONB, nullable=False, default=list)       # chỉ tiêu đã duyệt
    updated_by = Column(String(255), nullable=True)
    created_at = Column(DateTime, nullable=False, default=datetime.utcnow)
    updated_at = Column(DateTime, nullable=False, default=datetime.utcnow, onupdate=datetime.utcnow)


class ColumnDictionary(Base):
    __tablename__ = "column_dictionary"
    __table_args__ = (
        UniqueConstraint("dataset_id", "column_name", name="uq_column_dictionary_dataset_column"),
    )

    id = Column(Integer, primary_key=True, autoincrement=True)
    dataset_id = Column(Integer, ForeignKey("dataset_dictionary.id", ondelete="CASCADE"), nullable=False, index=True)
    position = Column(Integer, nullable=False, default=0)
    column_name = Column(String(255), nullable=False)
    display_name = Column(String(255), nullable=True)
    data_type = Column(String(128), nullable=True)              # đọc từ DB, chỉ để hiển thị
    nullable = Column(Boolean, nullable=False, default=True)
    default_value = Column(Text, nullable=True)
    is_pk = Column(Boolean, nullable=False, default=False)
    is_fk = Column(Boolean, nullable=False, default=False)
    is_unique = Column(Boolean, nullable=False, default=False)
    referenced_table = Column(String(255), nullable=True)
    referenced_column = Column(String(255), nullable=True)
    unit = Column(String(128), nullable=True)
    format = Column(String(128), nullable=True)
    business_term = Column(Text, nullable=True)
    temporal_kind = Column(String(16), nullable=True)
    semantic_role = Column(String(16), nullable=True)
    aggregations = Column(JSONB, nullable=False, default=list)  # phép gộp được phép, người phải điền
    synonyms = Column(JSONB, nullable=False, default=list)
    description = Column(Text, nullable=True)
    is_pii = Column(Boolean, nullable=False, default=False)     # không gửi giá trị lên LLM, chỉ lọc / đếm, không SELECT ra
    is_enum = Column(Boolean, nullable=False, default=False)    # LLM chỉ được lọc theo sample_values
    sample_values = Column(JSONB, nullable=False, default=list)
    value_aliases = Column(JSONB, nullable=False, default=dict)  # {"7480201": ["cntt", …]}


class RelationshipContract(Base):
    __tablename__ = "relationship_contract"
    __table_args__ = (
        UniqueConstraint("domain", "from_table", "from_column", "to_table", "to_column",
                         name="uq_relationship_contract_key"),
        CheckConstraint(f"status IN {REL_STATUSES}", name="ck_relationship_contract_status"),
        CheckConstraint(f"source IN {REL_SOURCES}", name="ck_relationship_contract_source"),
    )

    id = Column(Integer, primary_key=True, autoincrement=True)
    domain = Column(String(32), nullable=False, index=True)
    from_table = Column(String(255), nullable=False, index=True)
    from_column = Column(String(255), nullable=False)
    to_table = Column(String(255), nullable=False, index=True)
    to_column = Column(String(255), nullable=False)
    cardinality = Column(String(16), nullable=True)             # many_to_one | one_to_one | many_to_many
    status = Column(String(16), nullable=False, default="candidate")
    source = Column(String(16), nullable=False, default="database")
    verification = Column(JSONB, nullable=True)                 # kết quả lần kiểm chứng gần nhất
    verified_at = Column(DateTime, nullable=True)
    approver = Column(String(255), nullable=True)
    approved_at = Column(DateTime, nullable=True)
    revoker = Column(String(255), nullable=True)
    revoked_at = Column(DateTime, nullable=True)
    created_at = Column(DateTime, nullable=False, default=datetime.utcnow)
