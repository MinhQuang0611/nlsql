from __future__ import annotations

import logging

from langchain_core.messages import HumanMessage, SystemMessage
from langchain_openai import OpenAIEmbeddings
from pydantic import BaseModel, Field
from qdrant_client import QdrantClient

from config import get_settings
from db.connection import get_domain_engine_type
from graph.state import AgentState, effective_query
from prompts.dialect import get_dialect_label, get_dialect_rules
from prompts.sql_gen import (
    SQL_GEN_HUMAN, SQL_GEN_HUMAN_DICT, SQL_GEN_PLAN_RULES, SQL_GEN_RETRY_HINT, SQL_GEN_SYSTEM,
)
from semantic.dictionary import load_dictionary
from utils.chat_history import format_history
from utils.llm import make_llm
from utils.schema_format import format_schema_context, format_business_context

logger = logging.getLogger(__name__)
settings = get_settings()

_llm = make_llm(model=settings.sql_gen_model)


class SQLGenerationSchema(BaseModel):
    # `plan` đứng TRƯỚC `sql`: với structured output, thứ tự field chính là thứ tự
    # model sinh token, nên kế hoạch được viết ra trước và SQL bám theo nó.
    # Đây là phần việc của sql_plan_agent cũ, gộp vào đây để bớt một lượt LLM.
    plan: str = Field(description="Kế hoạch suy luận theo 6 bước: bảng, cột, lọc, JOIN, tổng hợp, sắp xếp.")
    sql: str = Field(description="Câu lệnh SQL thuần tuý, đúng dialect, chỉ SELECT.")


def _clean_sql(sql: str) -> str:
    """
    LLM đôi khi trả xuống dòng dạng chữ "\\n" (escape hai lần trong JSON) thay cho xuống dòng thật — ClickHouse báo lỗi cú
    pháp ở dấu "\\" và LLM lặp lại y lỗi đó ở mọi lượt sửa. Đổi "\\n", "\\t", "\\r" NGOÀI chuỗi ký tự thành khoảng trắng
    thật (trong '...' giữ nguyên), bỏ dấu ";" cuối câu.
    """
    out, quote, i = [], None, 0
    while i < len(sql or ""):
        ch = sql[i]
        if quote:
            out.append(ch)
            if ch == quote:
                quote = None
        elif ch in ("'", '"', "`"):
            quote = ch
            out.append(ch)
        elif ch == "\\" and i + 1 < len(sql) and sql[i + 1] in "ntr":
            out.append("\n" if sql[i + 1] == "n" else " ")
            i += 1
        else:
            out.append(ch)
        i += 1
    return "".join(out).strip().rstrip(";").strip()


def _fetch_few_shot(domain: str, user_query: str) -> tuple[str, list[str]]:
    """Lấy tối đa 3 ví dụ (câu hỏi → SQL) gần nghĩa nhất từ collection theo domain.
    Trả (chữ cho prompt, các câu hỏi ví dụ — để hiện ở popup "vì sao ra kết quả này")."""
    if not settings.qdrant_url:
        return "Không có ví dụ.", []
    collection = f"few_shot_collection_{domain}"
    try:
        qdrant = QdrantClient(url=settings.qdrant_url, api_key=settings.qdrant_api_key)
        embeddings = OpenAIEmbeddings(model=settings.embedding_model, api_key=settings.openai_api_key)
        response = qdrant.query_points(
            collection_name=collection,
            query=embeddings.embed_query(user_query),
            limit=3,
        )
        hits = [hit.payload for hit in response.points if hit.payload]
        lines = [f"Q: {h['question']}\nSQL: {h['sql']}" for h in hits]
        logger.info("[SQLGenAgent] %d few-shot từ '%s'.", len(lines), collection)
        return ("\n\n".join(lines) if lines else "Không có ví dụ."), [h["question"] for h in hits]
    except Exception as exc:
        logger.warning("[SQLGenAgent] few-shot từ '%s' thất bại: %s", collection, exc)
        return "Không có ví dụ.", []


async def _dictionary_sections(state: AgentState, domain: str) -> dict | None:
    """
    Ba mục thêm vào prompt khi node schema đã lập kế hoạch từ từ điển: kế hoạch, từ điển đủ cột
    của các bảng đã khai, và schema chỉ còn bảng chưa khai. Bảng đã khai không in schema cũ nữa:
    bỏ dòng mẫu (hồ sơ thật, từ điển có giá trị đầy đủ hơn) và khoá ngoại Excel chưa kiểm.
    None khi không có kế hoạch — prompt giữ nguyên như cũ.
    """
    plan = state.get("semantic_plan")
    if not (settings.semantic_dictionary_enabled and plan):
        return None
    d = await load_dictionary(domain)
    if not d:
        return None
    schemas = state.get("schema_context", [])
    declared = [s["table_name"] for s in schemas if s["table_name"] in d.tables]
    others = [s for s in schemas if s["table_name"] not in d.tables]
    return {
        "plan": d.render_plan(plan),
        "dictionary": d.render(declared, full=True) or "Không có bảng nào trong từ điển.",
        "schema_context": format_schema_context(others) if others
                          else "Các bảng cần dùng đã có đủ cột ở mục TỪ ĐIỂN.",
    }


async def sql_gen_agent(state: AgentState) -> dict:
    """
    Đọc : user_query, schema_context, business_context, history, retry hints, semantic_plan
    Ghi  : generated_sql, sql_reasoning, sql_correction (reset), final_sql (reset)
    """
    original = state.get("user_query", "")
    user_query = effective_query(state)
    domain = state.get("domain", "qldt")
    engine_type = get_domain_engine_type(domain)
    retry_count = state.get("retry_count", 0)
    data_retry_count = state.get("data_retry_count", 0)

    # Gợi ý sửa lỗi gộp từ hai nguồn: sql_check (EXPLAIN lỗi) và data_check (kết quả bất thường).
    issues: list[str] = []
    if retry_count > 0:
        issues.extend(state.get("sql_correction", {}).get("issues", []))
    if data_retry_count > 0:
        issues.extend(state.get("data_check_issues", []))
    # Đưa kèm câu SQL vừa bị từ chối: chỉ có lý do thì LLM (temperature 0, cùng prompt) viết lại y nguyên câu cũ.
    retry_hint = SQL_GEN_RETRY_HINT.format(
        issues="\n".join(f"  - {i}" for i in issues),
        previous_sql=(state.get("generated_sql") or "(không có)").strip(),
    ) if issues else ""

    logger.info("[SQLGenAgent] attempt=%d (data_retry=%d) query=%r",
                retry_count + 1, data_retry_count, user_query)

    system = SQL_GEN_SYSTEM.format(
        dialect_name=get_dialect_label(engine_type),
        dialect_rules=get_dialect_rules(engine_type),
    )
    few_shot_text, few_shot_questions = _fetch_few_shot(domain, user_query)
    common = dict(
        user_query=user_query if user_query == original else f"{user_query}\n(Người dùng gõ: {original})",
        business_context=format_business_context(state.get("business_context", [])),
        few_shot_examples=few_shot_text,
        retry_hint=retry_hint,
        history_text=format_history(state.get("history", [])),
    )
    sections = None
    try:
        sections = await _dictionary_sections(state, domain)
    except Exception as exc:
        logger.error("[SQLGenAgent] không dựng được mục từ điển, dùng prompt cũ: %s", exc, exc_info=True)
    if sections:
        logger.info("[SQLGenAgent] dùng kế hoạch từ điển:\n%s", sections["plan"])
        messages = [SystemMessage(content=system + SQL_GEN_PLAN_RULES),
                    HumanMessage(content=SQL_GEN_HUMAN_DICT.format(**common, **sections))]
    else:
        messages = [SystemMessage(content=system),
                    HumanMessage(content=SQL_GEN_HUMAN.format(
                        **common, schema_context=format_schema_context(state.get("schema_context", [])),
                    ))]

    generated_sql, plan = "", ""
    try:
        response = await _llm.with_structured_output(SQLGenerationSchema).ainvoke(messages)
        generated_sql = _clean_sql(response.sql)
        plan = response.plan
    except Exception as exc:
        logger.error("[SQLGenAgent] sinh SQL thất bại: %s", exc, exc_info=True)

    logger.info("[SQLGenAgent] plan=\n%s\nsql=\n%s", plan, generated_sql)
    return {
        "generated_sql": generated_sql,
        "sql_source": "generated",
        "sql_reasoning": plan,
        "few_shot_questions": few_shot_questions,
        "sql_correction": {"is_valid": False, "issues": [], "fixed_sql": None},
        "final_sql": "",
    }
