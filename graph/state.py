from __future__ import annotations

from typing import Any, Literal, Optional
from typing_extensions import TypedDict


class TableColumn(TypedDict, total=False):
    name: str
    type: str
    nullable: bool
    comment: Optional[str]
    excel_vi_name: Optional[str]
    excel_note: Optional[str]


class TableSchema(TypedDict, total=False):
    table_name: str
    description: Optional[str]
    excel_table_desc: Optional[str]
    columns: list[TableColumn]
    foreign_keys: Optional[list[dict]]
    sample_rows: Optional[list[dict]]


class ChartConfig(TypedDict):
    chart_type: Literal["bar", "line", "pie", "table", "number", "scatter"]
    x_axis: Optional[str]
    y_axis: Optional[str]
    group_by: Optional[str]
    title: str
    x_label: Optional[str]
    y_label: Optional[str]


class SQLCorrectionResult(TypedDict):
    is_valid: bool
    issues: list[str]
    fixed_sql: Optional[str]


Intent = Literal[
    "data_query",
    "chart_request",
    "schema_question",
    "knowledge_query",
    "domain_query",
    "greeting",
    "out_of_scope",
    "ambiguous",
    "unanswerable",   # node schema: câu hỏi về thứ mô hình ngữ nghĩa không có (luồng view) — câu trả lời đã ở `answer`
    "faq_answered",
]


class AgentState(TypedDict, total=False):
    # ── Input ────────────────────────────────────────────────────────────
    user_query: str
    session_id: str
    history: list[dict]                      # [{"role": "user"/"assistant", "content": ...}]
    selected_tables: Optional[list[str]]     # /chat_with_table: giới hạn bảng
    forced_chart_type: Optional[str]         # ép kiểu biểu đồ
    force_chart: bool                        # cho phép chart_agent hỏi LLM dù intent không phải chart_request

    # ── router ───────────────────────────────────────────────────────────
    # Domain = một nguồn dữ liệu trong registry (config.Settings.list_domains()).
    # Được set sẵn bởi endpoint /<domain>/chat, hoặc do router_agent chọn.
    domain: str
    domain_reasoning: Optional[str]
    intent: Intent
    clarification_question: Optional[str]
    standalone_query: Optional[str]          # router viết lại câu hỏi cho tự hiểu được (thay "này / đó" theo lịch sử)

    # ── retrieval ────────────────────────────────────────────────────────
    relevant_tables: list[str]
    schema_context: list[TableSchema]
    knowledge_context: Optional[str]
    business_context: list[dict]
    # Kế hoạch node schema trích ra khi có từ điển nghiệp vụ, đã kiểm với từ điển:
    # {tables, metric, values: [{phrase, table, column, value}], invalid_values: [... + problem],
    #  bridges, reason, warnings}
    semantic_plan: Optional[dict]
    faq_hit: Optional[dict]                  # {question, score} khi trúng FAQ — cho popup "vì sao"

    # ── sql ──────────────────────────────────────────────────────────────
    generated_sql: str
    sql_reasoning: str                       # kế hoạch suy luận (plan) của sql_gen
    few_shot_questions: list[str]            # câu hỏi ví dụ đã đưa vào prompt sql_gen
    sql_source: str                          # "compiled": code dịch phiếu ra SQL (nhánh B); "generated": LLM viết
    # ── phân quyền dữ liệu (semantic/access.py) ───────────────────────────
    access_user: Optional[dict]              # người hỏi khi "Xem với quyền của" {username, label, groups}; None = không giới hạn
    access_scope: list[str]                  # giới hạn đã áp vào SQL (chữ), cho phần giải thích
    access_applied: bool                     # SQL đã dựng dưới quyền người hỏi (executor chỉ chạy SQL như vậy)
    access_denied: Optional[str]             # lý do từ chối theo quyền
    pii_columns: list[str]                   # cột kết quả là thông tin cá nhân — che trước khi đưa cho AI (utils/pii.py)
    fixes: list[str]                         # các lần code tự sửa trong node vừa chạy (utils/trace.py), cho popup giải thích
    sql_correction: SQLCorrectionResult
    final_sql: str
    retry_count: int                         # số lần sql_check từ chối

    # ── execute / data_check ─────────────────────────────────────────────
    query_result: list[dict[str, Any]]
    row_count: int
    execution_time_ms: float
    executor_error: Optional[str]
    data_check_is_valid: bool
    data_check_issues: list[str]
    data_retry_count: int                    # số lần data_check từ chối

    # ── chart / answer ───────────────────────────────────────────────────
    column_profiles: Optional[list[dict]]
    chart_config: Optional[ChartConfig]
    chart_data: Optional[list[dict]]
    recommend_questions: Optional[list[str]]
    answer: str
    answer_format: Literal["text", "table", "chart+text"]


def effective_query(state) -> str:
    """Câu hỏi các bước tra cứu / lập kế hoạch dùng: câu router đã làm rõ, không có thì câu người dùng gõ."""
    return (state.get("standalone_query") or "").strip() or state.get("user_query", "")
