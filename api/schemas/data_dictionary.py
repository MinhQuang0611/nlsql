from typing import Annotated, Any, Literal, Optional, Union

from pydantic import AfterValidator, BaseModel, Field, StringConstraints

SemanticRole = Literal["key", "measure", "dimension", "label", "time", "row_kind", "attribute"]
Aggregation = Literal["SUM", "AVG", "MIN", "MAX", "COUNT", "COUNT_DISTINCT"]
Grain = Literal["instant", "hour", "day", "week", "month", "quarter", "year"]
Op = Literal["=", "!=", "IN", "NOT IN", ">", ">=", "<", "<=", "IS NULL", "IS NOT NULL"]
MetricAgg = Literal["COUNT_ROWS", "COUNT", "COUNT_DISTINCT", "SUM", "AVG", "MIN", "MAX", "RAW", "DERIVED"]


def _clean_synonyms(values: list[str]) -> list[str]:
    out: list[str] = []
    for v in values:
        v = v.strip()
        if not v:
            continue
        if len(v) < 3:
            raise ValueError(f'Cách gọi "{v}" ngắn hơn 3 ký tự — bỏ dấu dễ trùng chữ thường.')
        if v not in out:
            out.append(v)
    return out


Synonyms = Annotated[list[str], AfterValidator(_clean_synonyms)]
# Tên mã: chữ thường không dấu, số, gạch dưới — dùng làm khoá tham chiếu (chỉ tiêu trỏ tới điều kiện lọc).
Name = Annotated[str, StringConstraints(pattern=r"^[a-z][a-z0-9_]*$", max_length=64)]
Scalar = Union[str, int, float, bool]


class ColumnDict(BaseModel):
    column_name: str
    display_name: Optional[str] = None
    data_type: Optional[str] = None
    nullable: bool = True
    default_value: Optional[str] = None
    is_pk: bool = False
    is_fk: bool = False
    is_unique: bool = False
    referenced_table: Optional[str] = None
    referenced_column: Optional[str] = None
    unit: Optional[str] = None
    format: Optional[str] = None
    business_term: Optional[str] = None
    temporal_kind: Optional[Literal["date", "timestamp"]] = None
    semantic_role: Optional[SemanticRole] = None
    aggregations: list[Aggregation] = []
    synonyms: Synonyms = []
    description: Optional[str] = None
    is_pii: bool = False
    is_enum: bool = False
    sample_values: list[Optional[Scalar]] = []
    value_aliases: dict[str, Synonyms] = {}
    vi_name_excel: Optional[str] = None  # chỉ đọc: tên tiếng Việt trong Excel, để đối chiếu


class Condition(BaseModel):
    column: str
    op: Op = "="
    values: list[Scalar] = []


class FilterDef(BaseModel):
    name: Name
    description: str = Field(min_length=1)
    synonyms: Synonyms = []
    mode: Literal["builder", "raw"] = "builder"
    conditions: list[Condition] = []
    expr: Optional[str] = None           # server dựng từ conditions; chế độ raw thì là biểu thức tự viết


class MetricDef(BaseModel):
    name: Name
    label: Optional[str] = None
    description: str = Field(min_length=1)
    synonyms: Synonyms = []
    aggregation: MetricAgg = "COUNT_ROWS"
    column: Optional[str] = None
    raw_expr: Optional[str] = None
    default_filters: list[str] = []
    answer_note: Optional[str] = None
    expr: Optional[str] = None           # server dựng


class GrainDef(BaseModel):
    row_kind_value: Optional[str] = None  # None = cả bảng một grain
    label: Optional[str] = None
    grain: Grain


class DatasetDict(BaseModel):
    domain: str
    dataset_name: str
    display_name: Optional[str] = None
    description: Optional[str] = None
    grain: Optional[str] = None
    synonyms: Synonyms = []
    business_group: Optional[str] = None
    layer: Optional[Literal["danh_muc", "nghiep_vu", "tong_hop", "ky_thuat"]] = None
    dataset_type: Literal["base", "aggregate"] = "base"
    create_column: Optional[str] = None
    time_column: Optional[str] = None
    row_kind_column: Optional[str] = None
    period_table: Optional[str] = None       # None = chính bảng này
    period_column: Optional[str] = None
    period_kind: Optional[Literal["year", "semester"]] = None
    grains: list[GrainDef] = []
    filters: list[FilterDef] = []
    metrics: list[MetricDef] = []
    columns: list[ColumnDict] = []


class DatasetDictOut(DatasetDict):
    saved: bool = False                  # False = bản điền sẵn, chưa lưu lần nào
    row_count: int = 0
    updated_by: Optional[str] = None
    updated_at: Optional[str] = None


class DatasetDictIn(DatasetDict):
    updated_by: Optional[str] = Field(default=None, max_length=255)


class TableListItem(BaseModel):
    dataset_name: str
    excel_desc: str = ""
    display_name: Optional[str] = None
    row_count: int = 0
    n_columns: int = 0
    saved: bool = False


class ColumnLite(BaseModel):
    column_name: str
    display_name: str = ""
    data_type: str = ""
    is_key_candidate: bool = False       # là đích khoá ngoại của bảng khác, hoặc tên "ma" / "_id"


class ValueRow(BaseModel):
    value: Any = None
    label: Any = None
    count: int = 0


class ValuesOut(BaseModel):
    distinct: int = 0
    values: list[ValueRow] = []


class TestFilterIn(BaseModel):
    mode: Literal["builder", "raw"] = "builder"
    conditions: list[Condition] = []
    expr: Optional[str] = None


class TestFilterOut(BaseModel):
    expr: str
    count: int
    total: int


class TestMetricIn(BaseModel):
    metric: MetricDef
    filters: list[FilterDef] = []
    columns: list[ColumnDict] = []       # phép gộp cho phép lấy theo form đang sửa, kể cả khi chưa lưu
    metrics: list[MetricDef] = []        # chỉ tiêu khác của bảng — để mở chỉ tiêu dẫn xuất ({tên})


class TestMetricOut(BaseModel):
    expr: str
    filter_exprs: list[str] = []
    value: Any = None


class GrainProfileRow(BaseModel):
    row_kind_value: Any = None
    row_count: int = 0
    min_time: Optional[str] = None
    max_time: Optional[str] = None
    off_the_hour: int = 0
    off_midnight: int = 0
    suggested_grain: Optional[Grain] = None


class RelationshipKey(BaseModel):
    from_table: str
    from_column: str
    to_table: str
    to_column: str


class RelationshipVerifyIn(RelationshipKey):
    source: Literal["database", "dictionary", "naming"] = "database"
    actor: Optional[str] = Field(default=None, max_length=255)


class RelationshipActionIn(BaseModel):
    actor: Optional[str] = Field(default=None, max_length=255)


class RelationshipItem(RelationshipKey):
    id: Optional[int] = None             # None = chưa có bản ghi (mới là gợi ý / khoá ngoại chưa kiểm)
    group: Literal["outgoing", "suggestion", "incoming"]
    source: Literal["database", "dictionary", "naming"]
    status: Literal["candidate", "approved", "revoked", "unverified"]
    cardinality: Optional[str] = None
    verification: Optional[dict] = None
    verified_at: Optional[str] = None
    approver: Optional[str] = None
    approved_at: Optional[str] = None
    revoker: Optional[str] = None
    revoked_at: Optional[str] = None


class RelationshipsOut(BaseModel):
    outgoing: list[RelationshipItem] = []
    suggestions: list[RelationshipItem] = []
    incoming: list[RelationshipItem] = []
