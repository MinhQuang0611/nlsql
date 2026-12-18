"""
Node cuối: viết câu trả lời cho người dùng.

Trước đây LLM phải trả JSON {"answer", "answer_format"} và tầng API phải bóc dần
field `answer` khỏi JSON đang stream (utils/json_stream.py). answer_format thực ra
quyết định được bằng luật từ chart_config và row_count, nên nay LLM trả text thuần
và stream thẳng ra client.
"""
from __future__ import annotations

import logging

from langchain_core.messages import HumanMessage, SystemMessage

from config import get_settings
from utils.pii import mask_rows
from graph.state import AgentState, effective_query
from prompts.answer import ANSWER_DICT_NOTES, ANSWER_HUMAN, ANSWER_SYSTEM
from prompts.knowledge import DOMAIN_ANSWER_SYSTEM, DOMAIN_ANSWER_HUMAN
from utils.chat_history import format_history
from semantic.dictionary import Dictionary, load_dictionary
from utils import dictionary_queries as dq
from utils.llm import make_llm

logger = logging.getLogger(__name__)
settings = get_settings()

_llm = make_llm()
_MAX_PREVIEW_ROWS = 10
_CHART_TYPES_WITH_AXES = {"bar", "line", "pie", "scatter"}


def _text(answer: str) -> dict:
    return {"answer": answer, "answer_format": "text"}


async def _interpretation(d: Dictionary, plan: dict, domain: str) -> list[str]:
    """
    Cách hệ thống đã hiểu từng cụm trong câu hỏi, để LLM trả lời gọi đúng tên thay vì tự đoán chữ viết tắt
    ("cntt udu" từng bị đọc thành Đại học Đà Nẵng). Cột khoá có cột nhãn (Nganh.ma → Nganh.ten) thì tra tên thật.
    """
    lines = []
    for v in plan.get("values") or []:
        if v.get("source") == "default":
            continue  # không phải cụm người dùng gõ — phạm vi đã nói ở _scope_note
        t = d.tables.get(v["table"])
        c = t.column(v["column"]) if t else None
        what = c.display_name if c and c.display_name else v["column"]
        vals = v["value"] if isinstance(v["value"], list) else [v["value"]]
        if v.get("source") == "time":
            # Cụm thời gian do code dịch từ lịch học kỳ: người hỏi phải biết "năm nay" đã được tính là năm nào.
            lines.append(f'"{v["phrase"]}" được hiểu là {what} = {", ".join(str(x) for x in vals)} ({v.get("time_note", "")}). '
                         "Câu trả lời phải nói rõ mốc thời gian này.")
            continue
        if v.get("match") == "contains":
            lines.append(f'"{v["phrase"]}": {what} có chứa "{v["value"]}" — có thể nhiều đối tượng cùng khớp.')
            continue
        shown = ", ".join(str(x) for x in vals)
        # Chỉ tra tên khi cột là khoá CHÍNH của bảng (Nganh.ma → Nganh.ten). Cột mã trỏ sang bảng khác (SinhVien.
        # maChuyenNganh) mà lấy cột nhãn của SinhVien thì ra tên tỉnh / tên người — LLM từng chép thành "phạm vi các
        # tỉnh Thanh Hóa, Hà Tĩnh…" cho câu hỏi chuyên ngành.
        key, label_name = d.entity_columns(t.name) if t else (None, None)
        label = t.column(label_name) if t and c and c.name == key and label_name else None
        if label is not None and label.is_pii:
            label = None
        if label:
            try:
                rows = await dq.run(domain, f"SELECT DISTINCT {dq.ident(domain, label.name)} FROM {dq.ident(domain, t.name)} "
                                            f"WHERE {dq.ident(domain, c.name)} IN :v LIMIT 5", {"v": [str(x) for x in vals]})
                names = [str(r[0]) for r in rows if r[0]]
                if names:
                    shown = "; ".join(names)
            except Exception as exc:
                logger.warning("[AnswerAgent] không tra được nhãn %s.%s: %s", t.name, c.name, exc)
        lines.append(f'"{v["phrase"]}" được hiểu là {what}: {shown}.')
    return lines


def _scope_note(d: Dictionary, plan: dict) -> str:
    """
    Phạm vi THẬT của con số, code tính từ điều kiện lọc của kế hoạch — LLM từng chép phạm vi trong câu ví dụ của prompt
    ("…ngành CNTT định hướng ứng dụng khoá 2023") cho câu hỏi toàn trường.
    """
    parts, defaults = [], []
    for v in (plan.get("values") or []) + (plan.get("invalid_values") or []):
        t = d.tables.get(v["table"])
        c = t.column(v["column"]) if t else None
        col = (c.display_name if c and c.display_name else v["column"])
        val = ", ".join(str(x) for x in v["value"]) if isinstance(v["value"], list) else str(v["value"])
        if v.get("source") == "default":
            defaults.append(f"{col} = {val}")
            continue
        parts.append(f"{col} {'chứa' if v.get('match') == 'contains' else '='} {val} (từ \"{v.get('phrase', '')}\")")
    tail = ""
    if defaults:
        # Điều kiện mặc định của chủ đề: người hỏi không nói nên phải được báo, kẻo tưởng là số toàn bộ.
        tail = (f" Ngoài ra hệ thống MẶC ĐỊNH chỉ tính {'; '.join(defaults)} vì câu hỏi không nói rõ — câu trả lời "
                "phải nói rõ điều kiện này cho người hỏi biết.")
    if not parts:
        return ("PHẠM VI của con số: toàn Học viện (không lọc ngành, khoá, lớp hay đối tượng nào)." + tail
                + " Nói đúng phạm vi này.")
    return "PHẠM VI của con số (chỉ đúng các điều kiện sau, không thêm gì khác): " + "; ".join(parts) + "." + tail


async def _dictionary_notes(state: AgentState) -> str:
    """Cách hiểu câu hỏi + ghi chú bắt buộc của chỉ tiêu / quy tắc / giá trị không có trong dữ liệu, nếu có kế hoạch."""
    plan = state.get("semantic_plan")
    if not (settings.semantic_dictionary_enabled and plan):
        return ""
    try:
        domain = state.get("domain", "qldt")
        d = await load_dictionary(domain)
        notes = (await _interpretation(d, plan, domain) + d.answer_notes(plan, state.get("query_result") or [])) if d else []
        if plan.get("time_note"):
            notes.append(plan["time_note"])
        if d:
            notes.insert(0, _scope_note(d, plan))
    except Exception as exc:
        logger.error("[AnswerAgent] không đọc được ghi chú từ điển: %s", exc)
        return ""
    return ANSWER_DICT_NOTES.format(notes="\n".join(f"- {n}" for n in notes)) if notes else ""


def decide_answer_format(chart_config: dict | None, row_count: int) -> str:
    if chart_config and chart_config.get("chart_type") in _CHART_TYPES_WITH_AXES:
        return "chart+text"
    if row_count > 1:
        return "table"
    return "text"


async def answer_agent(state: AgentState) -> dict:
    user_query = state["user_query"]
    clarified = effective_query(state)
    if clarified != user_query:
        user_query = f"{user_query}\n(Hệ thống đã hiểu là: {clarified})"
    intent = state.get("intent", "data_query")
    query_result = state.get("query_result", []) or []
    row_count = state.get("row_count", 0)
    chart_config = state.get("chart_config")
    executor_error = state.get("executor_error")

    if intent == "out_of_scope":
        return _text("Xin lỗi, câu hỏi này nằm ngoài phạm vi hệ thống. "
                     "Tôi chỉ có thể trả lời các câu hỏi liên quan đến dữ liệu trong database.")
    if intent == "greeting":
        return _text("Chào bạn! Tôi là trợ lý phân tích dữ liệu. "
                     "Bạn cần tôi truy xuất hay trực quan hóa dữ liệu gì hôm nay?")
    if intent == "schema_question":
        relevant = state.get("relevant_tables", [])
        return _text(f"Database có các bảng liên quan: {', '.join(relevant)}.")

    # Người hỏi không được xem (semantic/access.py) — nói đúng lý do, như Looker / Cube báo không có quyền.
    if state.get("access_denied"):
        return _text(f"Bạn không có quyền xem dữ liệu này. {state['access_denied']}")

    # sql_check từ chối tới lần cuối — không có SQL nào để chạy.
    if not state.get("final_sql"):
        # Lý do kỹ thuật (lint / EXPLAIN) chỉ ghi log và hiện trong popup "Vì sao ra kết quả này?", không đưa vào câu trả lời.
        issues = state.get("sql_correction", {}).get("issues", [])
        logger.warning("[AnswerAgent] không có SQL hợp lệ — lý do cuối: %s", issues[-1] if issues else "không rõ")
        if state.get("sql_source") in ("compiled", "compile_failed"):
            # Phiếu đã lập nhưng bộ máy truy vấn không chạy được — lỗi của engine / mô hình, không phải của câu hỏi.
            return _text("Xin lỗi, hệ thống đã hiểu câu hỏi nhưng bộ máy truy vấn chưa chạy được phiếu này. Lỗi đã được "
                         "ghi lại để quản trị viên sửa.")
        return _text("Xin lỗi, tôi chưa tạo được câu truy vấn đúng cho câu hỏi này. Bạn thử hỏi cụ thể hơn.")
    if executor_error:
        return _text(f"Không thể thực thi truy vấn. Lỗi: {executor_error}")

    # Cột thông tin cá nhân che trước khi gửi cho AI (utils/pii.py — như Cube áp chính sách che cả cho AI); bảng dữ liệu
    # hiển thị cho người có quyền vẫn giữ giá trị thật.
    pii_cols = state.get("pii_columns") or []
    preview_rows = mask_rows(query_result[:_MAX_PREVIEW_ROWS], pii_cols)
    # Cột là chỉ tiêu thì đổi tên kỹ thuật sang tên hiển thị đã khai: LLM đọc {'so_sv_no_tin_chi': 12981} thành
    # "12 sinh viên", đọc {'Số sinh viên nợ tín chỉ': 12981} thì đúng. Chỉ đổi phần đưa cho LLM, bảng dữ liệu giữ nguyên.
    try:
        dd = await load_dictionary(state.get("domain", "qldt"))
        labels = {}
        for k in (preview_rows[0].keys() if preview_rows else []):
            found = dd.metric(k) if dd else None
            if found and found[1].get("label"):
                labels[k] = found[1]["label"]
        if labels:
            preview_rows = [{labels.get(k, k): v for k, v in r.items()} for r in preview_rows]
    except Exception:
        pass
    preview_text = str(preview_rows)
    if pii_cols:
        preview_text += ("\n(Các cột thông tin cá nhân đã được che trước khi đưa cho bạn — không đoán, không nhắc lại giá "
                         "trị đã che; nếu cần, nói người hỏi xem bảng bên dưới.)")
    if row_count > len(preview_rows):
        # LLM chỉ thấy vài dòng đầu — không nói thì nó liệt kê 10 người như thể đó là toàn bộ (thiếu người thứ 11).
        preview_text += (f"\n(Chỉ đưa {len(preview_rows)} dòng đầu trong TỔNG {row_count} dòng — bảng đầy đủ "
                         "hiển thị bên dưới câu trả lời.)")
    # Kết quả chia nhóm có thể nhiều dòng cho cùng một đối tượng (1 sinh viên × 7 môn = 7 dòng): báo số đối tượng thật,
    # không thì LLM đọc "7 dòng" thành "7 sinh viên".
    plan = state.get("semantic_plan") or {}
    first = (plan.get("group_by") or [{}])[0]
    # bộ dịch đặt tên cột là "ma", hoặc "SinhVien_ma" khi trùng tên với cột của bảng khác
    col = next((k for k in (f'{first.get("table")}_{first.get("column")}', first.get("column"))
                if k and query_result and k in query_result[0]), None)
    if col:
        distinct = len({str(r.get(col)) for r in query_result})
        if distinct < row_count:
            try:
                dd = await load_dictionary(state.get("domain", "qldt"))
                who = (dd.tables[first["table"]].display_name or first["table"]).lower() if dd and first["table"] in dd.tables else first["table"]
            except Exception:
                who = first["table"]
            preview_text += (f"\n(Lưu ý: {row_count} dòng nhưng chỉ có {distinct} {who} khác nhau — mỗi dòng là một chi tiết "
                             f"của {who} đó. Nói đúng số {who}, không lấy số dòng làm số {who}.)")
    answer_format = decide_answer_format(chart_config, row_count)
    has_chart = answer_format == "chart+text"
    knowledge_context = state.get("knowledge_context", "")

    logger.info("[AnswerAgent] rows=%d format=%s has_knowledge=%s",
                row_count, answer_format, bool(knowledge_context))

    if knowledge_context and intent == "domain_query":
        messages = [
            SystemMessage(content=DOMAIN_ANSWER_SYSTEM),
            HumanMessage(content=DOMAIN_ANSWER_HUMAN.format(
                knowledge_context=knowledge_context, row_count=row_count,
                query_result=preview_text, user_query=user_query,
            )),
        ]
    else:
        messages = [
            SystemMessage(content=ANSWER_SYSTEM),
            HumanMessage(content=ANSWER_HUMAN.format(
                user_query=user_query, row_count=row_count, query_result=preview_text,
                has_chart="CÓ" if has_chart else "KHÔNG",
                history_text=format_history(state.get("history", [])),
            ) + await _dictionary_notes(state)),
        ]

    response = await _llm.ainvoke(messages)
    return {"answer": response.content.strip(), "answer_format": answer_format}
