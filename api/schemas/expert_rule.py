from datetime import datetime
from typing import Annotated, Literal, Optional, Union

from pydantic import AfterValidator, BaseModel, ConfigDict, Field

from api.schemas.data_dictionary import Name, Synonyms

Scalar = Union[str, int, float, bool]
Op = Literal["=", "!=", "IN", "NOT IN", ">", ">=", "<", "<=", "IS NULL", "IS NOT NULL"]


def _clean_examples(v: list[str]) -> list[str]:
    return list(dict.fromkeys(s.strip() for s in v if s and s.strip()))


class RuleCondition(BaseModel):
    table: str
    column: str
    op: Op = "="
    values: list[Scalar] = []


class ExpertRuleIn(BaseModel):
    name: Name
    label: str = Field(..., min_length=1, max_length=255)
    description: Optional[str] = None
    conditions: list[RuleCondition] = Field(..., min_length=1)
    combine: Literal["AND", "OR"] = "AND"
    outcome_true: str = Field(..., min_length=1)
    outcome_false: Optional[str] = None
    exceptions: Optional[str] = None
    synonyms: Synonyms = []
    examples: Annotated[list[str], AfterValidator(_clean_examples)] = []
    updated_by: Optional[str] = None


class ExpertRuleOut(ExpertRuleIn):
    model_config = ConfigDict(from_attributes=True)

    id: int
    domain: str
    conditions: list[dict]
    updated_at: datetime


class RuleTestIn(BaseModel):
    conditions: list[RuleCondition] = Field(..., min_length=1)
    combine: Literal["AND", "OR"] = "AND"


class RuleTestOut(BaseModel):
    table: str
    expr: str
    count: int
    total: int
