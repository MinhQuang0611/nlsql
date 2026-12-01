"""
Node compile (nhánh B): kế hoạch đã soát ở node schema có chỉ tiêu và dịch được thì code ghép SQL (semantic/compile.py),
bỏ qua sql_gen. SQL ghép ra qua sql_check (chỉ EXPLAIN — engine là nguồn đúng, như Looker / Cube).

Phiếu của luồng chủ đề (plan["planner"] == "view") mà engine không dịch được thì BÁO LỖI, không để LLM viết SQL thay
(Looker / Cube không có đường này — lỗi engine phải sửa ở engine / mô hình). Luồng cũ (domain chưa có chủ đề) giữ như
trước: không dịch được thì sql_gen (LLM) viết.
"""
from __future__ import annotations

import logging

from config import get_settings
from db.connection import get_domain_engine_type
from graph.state import AgentState, SQLCorrectionResult
from semantic import access
from semantic.compile import compile_plan
from semantic.engine import AccessDenied
from semantic.dictionary import load_dictionary

logger = logging.getLogger(__name__)


def _denied(message: str) -> dict:
    """Người hỏi không được xem: báo đúng lý do quyền (answer đọc access_denied), không chạy SQL nào."""
    logger.info("[Compile] từ chối theo quyền: %s", message)
    return {"sql_source": "compile_failed", "final_sql": "", "access_denied": message,
            "sql_correction": SQLCorrectionResult(is_valid=False, fixed_sql=None, issues=[message])}


async def compile_agent(state: AgentState) -> dict:
    settings = get_settings()
    plan = state.get("semantic_plan")
    restricted = access.current() is not None
    if not settings.semantic_compile_enabled or not settings.semantic_dictionary_enabled or not plan:
        if restricted:
            # như Metabase khoá SQL editor với người có row security: AI tự viết SQL thì không áp được giới hạn
            return _denied("Câu hỏi này cần AI tự viết SQL — với tài khoản bị giới hạn dữ liệu, hệ thống chỉ trả lời "
                           "qua các chủ đề.")
        return {"sql_source": "generated"}
    domain = state.get("domain", "qldt")
    info: dict = {}
    try:
        d = await load_dictionary(domain)
        dialect = "clickhouse" if get_domain_engine_type(domain) == "clickhouse" else "postgres"
        sql = compile_plan(plan, d, dialect, info=info)
    except AccessDenied as exc:
        return _denied(str(exc))
    except Exception as exc:  # dịch hỏng thì để LLM viết, không chặn câu hỏi
        logger.error("[Compile] lỗi khi dịch kế hoạch, để LLM viết SQL: %s", exc, exc_info=True)
        sql = None
    if not sql:
        if plan.get("planner") == "view":
            logger.error("[Compile] phiếu của luồng chủ đề không dịch được — báo lỗi, không để LLM viết SQL. Phiếu: %s",
                         plan.get("view_query"))
            return {"sql_source": "compile_failed", "final_sql": "",
                    "sql_correction": SQLCorrectionResult(
                        is_valid=False, fixed_sql=None,
                        issues=["Bộ máy truy vấn không dịch được phiếu của chủ đề (xem log [Compile])."])}
        if restricted:
            return _denied("Câu hỏi này cần AI tự viết SQL — với tài khoản bị giới hạn dữ liệu, hệ thống chỉ trả lời "
                           "qua các chủ đề.")
        logger.info("[Compile] kế hoạch không dịch được — sql_gen (LLM) viết SQL.")
        return {"sql_source": "generated"}
    logger.info("[Compile] code dịch kế hoạch ra SQL:\n%s", sql)
    if info.get("access"):
        logger.info("[Compile] giới hạn theo quyền của %s: %s", access.current().label, "; ".join(info["access"]))
    return {"generated_sql": sql, "sql_source": "compiled", "access_scope": info.get("access") or [],
            "pii_columns": info.get("pii") or [],
            "access_applied": restricted,
            "sql_reasoning": "SQL do code ghép từ kế hoạch đã soát (chỉ tiêu, điều kiện lọc, chia nhóm, sắp xếp) — "
                             "không qua LLM."}
