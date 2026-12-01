from datetime import datetime
from typing import Optional

from pydantic import BaseModel, ConfigDict, Field

from api.schemas.data_dictionary import Name, Synonyms


class DefaultFilterRef(BaseModel):
    table: str
    filter: str


class ViewMembers(BaseModel):
    dimensions: list[str] = []   # "Bảng.cột"
    measures: list[str] = []     # tên chỉ tiêu (bảng chính, hoặc bảng đi kèm khi khai tay)
    segments: list[str] = []     # tên quy tắc nghiệp vụ
    labels: dict[str, str] = {}  # "Bảng.cột" → tên hiển thị admin đặt (AI thấy tên này)
    aliases: dict[str, str] = {}  # chỉ trả ra: "Bảng.cột" → tên thành phần AI thấy


class SubjectAreaIn(BaseModel):
    name: Name
    label: str = Field(..., min_length=1, max_length=255)
    description: Optional[str] = None
    base_tables: list[str] = Field(..., min_length=1)
    tables: list[str] = []
    default_filters: list[DefaultFilterRef] = []
    release_words: Synonyms = []
    exempt_metrics: list[str] = []
    members: Optional[ViewMembers] = None   # None = tự gợi ý
    instructions: Optional[str] = Field(default=None, max_length=4000)  # hướng dẫn cho AI (luôn vào prompt lập phiếu)
    # Phân quyền dữ liệu — access_policy của view Cube (semantic/access.py). Không gửi = giữ nguyên chính sách đang có.
    access_policy: Optional[list[dict]] = None
    updated_by: Optional[str] = None


class SubjectAreaOut(SubjectAreaIn):
    model_config = ConfigDict(from_attributes=True)

    id: int
    domain: str
    default_filters: list[dict]
    members_effective: Optional[ViewMembers] = None   # thành phần đang dùng (khai tay hoặc tự gợi ý)
    # độ nặng: số trường / token AI phải đọc khi lập phiếu theo chủ đề (semantic/views.py weight)
    weight: Optional[dict] = None
    updated_at: datetime
