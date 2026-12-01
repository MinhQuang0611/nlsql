"""
Kiểm định KẾT QUẢ sau khi chạy SQL (execution-guided self-correction).

Vòng lặp sửa lỗi hiện có chỉ dừng ở `sql_check_agent`: EXPLAIN kiểm tra cú pháp và
quyền truy cập. Một câu SQL sai ngữ nghĩa — JOIN nhầm khoá, WHERE lọc nhầm giá trị
enum, ép kiểu sai — vẫn qua EXPLAIN trót lọt rồi trả về 0 dòng hoặc toàn NULL, và
người dùng nhận một câu trả lời sai mà hệ thống tưởng là thành công.

Node này đóng vòng lặp đó: đọc kết quả thật, phán đoán nó có hợp lý không, và nếu
không thì đẩy ngược về sql_gen kèm lý do cụ thể.

Lưu ý quan trọng: **0 dòng không phải lúc nào cũng là lỗi.** "Có sinh viên nào GPA
trên 3.99 không?" trả về 0 dòng là câu trả lời đúng. Vì vậy 0 dòng chỉ được retry
ĐÚNG MỘT LẦN (`MAX_DATA_RETRY`), sau đó chấp nhận kết quả — retry mù chỉ đốt token
và có thể sinh ra SQL sai hơn bản đầu.
"""
from __future__ import annotations

import logging
from typing import Any

from config import get_settings
from db.connection import ch_execute, is_clickhouse
from graph.state import AgentState
from semantic.dictionary import load_dictionary
from semantic.ranking import all_ones_probe

logger = logging.getLogger(__name__)

# 0 dòng / toàn NULL chỉ đáng thử lại một lần.
MAX_DATA_RETRY = 1


def _all_values_null(rows: list[dict[str, Any]]) -> bool:
    """True nếu mọi ô trong mọi dòng đều NULL."""
    if not rows:
        return False
    for row in rows:
        for value in row.values():
            if value is not None:
                return False
    return True


def _is_null_scalar(rows: list[dict[str, Any]]) -> bool:
    """True nếu kết quả là đúng một ô duy nhất và ô đó NULL (aggregate hỏng)."""
    if len(rows) != 1:
        return False
    values = list(rows[0].values())
    return len(values) == 1 and values[0] is None


def _mark_name_any_order(state: AgentState) -> tuple[dict, list[str]] | None:
    """Kế hoạch có điều kiện họ tên người nhiều chữ chưa đánh dấu any_order: trả (kế hoạch đã đánh dấu, các tên)."""
    plan = state.get("semantic_plan") or {}
    names, values = [], []
    try:
        d = _DICT_CACHE.get(state.get("domain", "qldt"))
    except Exception:
        d = None
    for v in plan.get("values") or []:
        v = dict(v)
        if (v.get("match") == "contains" and not v.get("any_order") and len(str(v.get("value", "")).split()) > 1
                and (d is None or d.is_person_name(v["table"], v["column"]))):
            v["any_order"] = True
            names.append(str(v["value"]))
        values.append(v)
    if not names:
        return None
    return {**plan, "values": values}, names


_DICT_CACHE: dict = {}


async def _all_ones_issue(domain: str, sql: str) -> str | None:
    if not sql or not is_clickhouse(domain) or not get_settings().semantic_dictionary_enabled:
        return None
    try:
        found = all_ones_probe(sql, await load_dictionary(domain), "clickhouse")
        if not found:
            return None
        probe, alias = found
        mx, n = (await ch_execute(domain, probe))[0]
    except Exception as exc:  # thăm dò hỏng không được chặn câu trả lời
        logger.warning("[DataCheckAgent] không thăm dò được câu xếp hạng: %s", exc)
        return None
    if mx is None or float(mx) != 1 or int(n) <= 1:
        return None
    return (f"Câu SQL xếp hạng theo {alias} nhưng MỌI nhóm đều bằng 1 ({n} nhóm): GROUP BY đang chia theo cả cột chi "
            "tiết (ví dụ môn học) nên mỗi nhóm chỉ có 1 dòng, xếp hạng vô nghĩa. Muốn tìm đối tượng đứng đầu thì GROUP BY "
            "đúng đối tượng đó (ví dụ sinh viên). Nếu câu hỏi còn hỏi chi tiết của đối tượng đứng đầu (ví dụ những môn "
            "nào) thì dùng truy vấn con: lọc đối tượng đứng đầu trước — WHERE khoá IN (SELECT khoá … GROUP BY khoá ORDER "
            "BY COUNT(*) DESC LIMIT 1) — rồi liệt kê chi tiết của nó.")


async def data_check_agent(state: AgentState) -> dict:
    """
    LangGraph node: kiểm định kết quả thực thi.
    Đọc : query_result, row_count, executor_error, data_retry_count
    Ghi  : data_check_is_valid, data_check_issues
    """
    rows = state.get("query_result", []) or []
    try:
        if get_settings().semantic_dictionary_enabled:
            _DICT_CACHE[state.get("domain", "qldt")] = await load_dictionary(state.get("domain", "qldt"))
    except Exception:
        pass
    row_count = state.get("row_count", 0)
    executor_error = state.get("executor_error")
    data_retry_count = state.get("data_retry_count", 0)
    final_sql = state.get("final_sql", "")

    issues: list[str] = []
    plan_update = None

    if state.get("sql_source") == "compiled":
        # SQL do engine dịch từ phiếu: kết quả là câu trả lời (0 dòng / rỗng là đúng nghĩa — "khoá 2011 có bao nhiêu sinh
        # viên" = 0), không đẩy về sql_gen cho LLM viết lại như Looker / Cube không bao giờ làm. Lỗi thực thi thì
        # answer_agent báo nguyên lỗi.
        if executor_error:
            logger.error("[DataCheckAgent] SQL của engine chạy lỗi: %s\n%s", executor_error, final_sql)
        else:
            logger.info("[DataCheckAgent] SQL của engine — nhận kết quả (%d dòng).", row_count)
        return {"data_check_is_valid": True, "data_check_issues": []}

    # 1. Lỗi thực thi — luôn đáng sửa, thông báo lỗi của DB là gợi ý tốt nhất.
    if executor_error:
        issues.append(
            f"Câu SQL chạy lỗi trên database: {executor_error}. "
            f"Hãy sửa lại dựa trên thông báo lỗi này."
        )

    # 2a. 0 dòng mà có điều kiện họ tên nhiều chữ lọc liền ("Nam Hoàng"): người hỏi hay gõ lộn thứ tự ("… Hoàng Nam").
    #     Đánh dấu lọc từng chữ trong kế hoạch rồi cho viết lại một lần.
    elif row_count == 0 and data_retry_count < MAX_DATA_RETRY and (marked := _mark_name_any_order(state)):
        plan_update, names = marked
        logger.info("[DataCheckAgent] tự chuyển sang lọc họ tên từng chữ, không cần đúng thứ tự: %s", names)
        issues.append(
            "Câu SQL trả về 0 dòng với điều kiện họ tên khớp liền " + ", ".join(f"'{n}'" for n in names) + ". "
            "Người hỏi có thể gõ lộn thứ tự họ tên: lọc TỪNG CHỮ của họ tên, mỗi chữ một ILIKE, nối bằng AND "
            "(ví dụ ten ILIKE '%Nam%' AND ten ILIKE '%Hoàng%'), giữ nguyên các điều kiện khác."
        )

    # 2. Không có dòng nào.
    elif row_count == 0:
        issues.append(
            "Câu SQL chạy được nhưng trả về 0 dòng. Nguyên nhân thường gặp: "
            "JOIN sai khoá (ví dụ dùng `_id` thay vì khoá nghiệp vụ), "
            "điều kiện WHERE so sánh với giá trị enum không tồn tại, "
            "hoặc lọc theo khoảng thời gian không có dữ liệu. "
            "Hãy rà lại điều kiện JOIN và WHERE. "
            "Nếu bạn xác định 0 dòng CHÍNH LÀ câu trả lời đúng, giữ nguyên câu SQL."
        )

    # 3. Có dòng nhưng toàn NULL — thường là JOIN hỏng hoặc chọn nhầm cột.
    elif _is_null_scalar(rows):
        issues.append(
            "Kết quả là một giá trị tổng hợp duy nhất và giá trị đó là NULL. "
            "Thường do aggregate chạy trên cột sai hoặc trên tập rỗng sau JOIN. "
            "Hãy kiểm tra lại cột được aggregate và điều kiện JOIN."
        )
    elif _all_values_null(rows):
        issues.append(
            f"Cả {row_count} dòng trả về đều có toàn bộ giá trị NULL. "
            "Nhiều khả năng JOIN sai khoá nên không khớp được dòng nào, "
            "hoặc đang SELECT nhầm cột. Hãy kiểm tra lại điều kiện JOIN."
        )

    # 4. Câu xếp hạng mà GROUP BY chia theo cả cột chi tiết của bảng khác (sinh viên + môn): thăm dò xem mọi nhóm có
    #    đều bằng 1 không. Nếu có thì "nhiều nhất" vô nghĩa — LIMIT 1 lấy đại một cặp và trả lời "trượt 1 môn".
    if not issues and rows:
        issue = await _all_ones_issue(state.get("domain", "qldt"), final_sql)
        if issue:
            issues.append(issue)

    is_valid = not issues

    if is_valid:
        logger.info("[DataCheckAgent] PASS — %d dòng, dữ liệu hợp lệ.", row_count)
    elif data_retry_count >= MAX_DATA_RETRY:
        # Hết lượt: chấp nhận kết quả và để answer_agent diễn giải trung thực.
        logger.warning(
            "[DataCheckAgent] Vẫn còn vấn đề sau %d lần thử lại — chấp nhận kết quả. issues=%s",
            data_retry_count, issues,
        )
        is_valid = True
    else:
        logger.warning(
            "[DataCheckAgent] FAIL (lần %d/%d) — đẩy lại sql_gen. issues=%s\nSQL:\n%s",
            data_retry_count + 1, MAX_DATA_RETRY, issues, final_sql,
        )

    out = {
        "data_check_is_valid": is_valid,
        "data_check_issues": issues,
    }
    if plan_update is not None and not is_valid:
        out["semantic_plan"] = plan_update
    return out
