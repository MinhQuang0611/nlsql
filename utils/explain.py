"""
Dựng phần "Vì sao ra kết quả này?" cho từng câu trả lời chat (ChatResponse.explanation).

Chỉ đọc state sau khi graph chạy xong: không gọi LLM, không đổi luồng. Nhãn tiếng Việt (tên bảng, tên cột,
chỉ tiêu, quy tắc) lấy từ từ điển nghiệp vụ để giao diện chỉ việc hiển thị. Lỗi ở đây không được làm hỏng
câu trả lời: build_explanation luôn trả về dict, phần nào dựng không được thì bỏ phần đó.
"""
from __future__ import annotations

import logging
from typing import Any, Optional

import sqlglot

from semantic.ranking import strip_ties
from sqlglot import exp

from config import get_settings
from semantic.dictionary import Dictionary, load_dictionary

logger = logging.getLogger(__name__)

INTENT_LABELS = {
    "data_query": "Hỏi số liệu",
    "chart_request": "Yêu cầu biểu đồ",
    "schema_question": "Hỏi về cấu trúc dữ liệu",
    "knowledge_query": "Hỏi quy định, kiến thức",
    "domain_query": "Hỏi nghiệp vụ kèm số liệu",
    "greeting": "Chào hỏi",
    "out_of_scope": "Ngoài phạm vi hỗ trợ",
    "ambiguous": "Câu hỏi chưa rõ, cần hỏi lại",
    "faq_answered": "Câu hỏi thường gặp (FAQ)",
}
_EXCERPT = 400   # độ dài đoạn trích tài liệu
_TEXT = 600      # độ dài tối đa lý do / suy luận


def _cut(text: Any, limit: int) -> str:
    text = str(text or "").strip()
    return text if len(text) <= limit else text[:limit].rstrip() + "…"


def _domain_label(domain: str) -> str:
    desc = get_settings().get_domain_description(domain)
    return desc.split(":")[0].strip() or domain


def _sql_tables(sql: str, engine: str) -> list[str]:
    """Tên bảng thật sự có trong câu SQL cuối (bỏ tên CTE), theo thứ tự xuất hiện."""
    if not sql:
        return []
    try:
        tree = sqlglot.parse_one(strip_ties(sql), read="clickhouse" if engine == "clickhouse" else "postgres")
    except Exception:
        return []
    ctes = {c.alias_or_name for c in tree.find_all(exp.CTE)}
    return list(dict.fromkeys(t.name for t in tree.find_all(exp.Table) if t.name and t.name not in ctes))


def _labels(d: Optional[Dictionary]):
    def table(name: str) -> str:
        t = d.tables.get(name) if d else None
        return t.display_name if t and t.display_name else name

    def column(tname: str, cname: str) -> str:
        t = d.tables.get(tname) if d else None
        c = t.column(cname) if t else None
        return f"{table(tname)} › {c.display_name if c and c.display_name else cname}"

    return table, column


def _value_text(value: Any) -> str:
    return ", ".join(str(v) for v in value) if isinstance(value, list) else str(value)


def _plan_section(d: Dictionary, plan: dict, rows: list[dict]) -> dict:
    _, column = _labels(d)
    out: dict[str, Any] = {
        "values": [{"phrase": v.get("phrase", ""), "column": column(v["table"], v["column"]),
                    "op": "chứa" if v.get("match") == "contains" else "=",
                    "value": _value_text(v.get("value")), "source": v.get("source") or "question",
                    "note": v.get("time_note")}
                   for v in plan.get("values") or []]
                  + [{"phrase": c.get("phrase", ""), "column": column(c["table"], c["column"]),
                      "op": {"NOT IN": "≠", "!=": "≠", ">=": "≥", "<=": "≤"}.get(c["op"], c["op"]),
                      "value": _value_text(c.get("value")), "source": c.get("source") or "question",
                      "note": c.get("time_note")}
                     for c in plan.get("comparisons") or []],
        "subject": plan.get("subject"),
        "subject_released": plan.get("subject_released") or [],
        "invalid_values": [{"phrase": v.get("phrase", ""), "column": column(v["table"], v["column"]),
                            "value": _value_text(v.get("value")), "problem": _cut(v.get("problem"), _TEXT)}
                           for v in plan.get("invalid_values") or []],
        "warnings": [_cut(w, _TEXT) for w in plan.get("warnings") or []],
        "reason": _cut(plan.get("reason"), _TEXT),
        "metric": None,
        "rule": None,
        "group_by": [column(g["table"], g["column"]) for g in plan.get("group_by") or []],
        "order": plan.get("order"),
        "top_n": plan.get("top_n"),
    }

    def metric_info(name: str) -> dict | None:
        found = d.metric(name) if name else None
        if not found:
            return None
        table, m = found
        defaults = []
        for fname in m.get("default_filters") or []:
            f = next((f for f in table.filters if f.get("name") == fname), None) or {}
            defaults.append({"label": f.get("description") or fname, "expr": f.get("expr", "")})
        return {"name": m["name"], "label": m.get("label") or m["name"], "expr": m["expr"],
                "defaults": defaults, "note": m.get("answer_note") or ""}

    out["metric"] = metric_info(plan.get("metric"))
    # Câu nhiều con số: các chỉ tiêu thứ hai trở đi (plan["metrics"][0] là chính chỉ tiêu ở trên).
    out["extra_metrics"] = [i for i in (metric_info(n) for n in (plan.get("metrics") or [])[1:]) if i]

    rule = d.rule(plan["rule"]) if plan.get("rule") else None
    if rule:
        info = {"label": rule["label"], "condition": d.rule_condition_text(rule),
                "mode": plan.get("rule_mode") or "count", "outcome_true": rule["outcome_true"],
                "verdict": None, "verdict_detail": ""}
        # Câu hỏi về một đối tượng: code tự so ngưỡng (giống answer_notes) — hiện đúng kết luận đó.
        if info["mode"] == "entity" and len(rows) == 1:
            verdict, detail = d.evaluate_rule(rule, rows[0])
            if verdict is not None:
                info["verdict"] = rule["outcome_true"] if verdict else (
                    rule.get("outcome_false") or f'Không thuộc trường hợp "{rule["outcome_true"]}"')
            info["verdict_detail"] = detail
        out["rule"] = info
    return out


async def build_explanation(state: dict, checks: list[dict], node_times: dict[str, float],
                            trace: dict | None = None) -> dict:
    """
    state: final_state của graph. checks: các lần sql_check / data_check từ chối, do _run_chat gom
    trong lúc chạy ([{step, attempt, reasons}]). Kết quả nhỏ (vài KB) vì giao diện lưu kèm tin nhắn.
    """
    domain = state.get("domain") or "qldt"
    intent = state.get("intent") or "unknown"
    out: dict[str, Any] = {
        "intent": intent,
        "intent_label": INTENT_LABELS.get(intent, intent),
        "domain": domain,
        "domain_label": domain,
        "faq": state.get("faq_hit"),
        "standalone_query": (state.get("standalone_query") or None)
        if (state.get("standalone_query") or "").strip() != (state.get("user_query") or "").strip() else None,
        "dictionary_used": False,
        "plan": None,
        "tables": [],
        "joins": [],
        "documents": [],
        "examples": list(state.get("few_shot_questions") or []),
        "checks": checks,
        "row_count": state.get("row_count", len(state.get("query_result") or [])),
        "reasoning": _cut(state.get("sql_reasoning"), 2000),
        "error": state.get("executor_error"),
        "node_times": node_times,
        "sql_source": state.get("sql_source") or "generated",
    }
    try:
        out["domain_label"] = _domain_label(domain)
    except Exception:
        pass
    if out["faq"]:
        return out  # trả lời thẳng từ FAQ, các bước sau không chạy

    for c in state.get("business_context") or []:
        out["documents"].append({"id": c.get("id"), "title": c.get("tu_khoa") or "Tài liệu",
                                 "score": c.get("score"), "excerpt": _cut(c.get("dinh_nghia_sql_logic"), _EXCERPT)})

    final_sql = state.get("final_sql") or ""
    plan = state.get("semantic_plan")
    d: Optional[Dictionary] = None
    try:
        d = await load_dictionary(domain)
    except Exception as exc:
        logger.warning("[Explain] không nạp được từ điển %s: %s", domain, exc)

    try:
        engine = get_settings().get_domain_engine(domain)
        names = _sql_tables(final_sql, engine) or list(state.get("relevant_tables") or [])
        table_label, _ = _labels(d)
        bridges = set((plan or {}).get("bridges") or [])
        out["tables"] = [{"name": n, "label": table_label(n), "declared": bool(d and n in d.tables),
                          "bridge": n in bridges} for n in names]
        if d and plan:
            keep = set(names)
            out["joins"] = [f"{r.from_table}.{r.from_column} = {r.to_table}.{r.to_column}"
                            for r in d.relationships if r.from_table in keep and r.to_table in keep]
    except Exception as exc:
        logger.warning("[Explain] không dựng được danh sách bảng: %s", exc)

    if plan and d and not plan.get("clarification"):  # hỏi lại: chưa có kế hoạch để giải thích
        try:
            out["plan"] = _plan_section(d, plan, state.get("query_result") or [])
            out["dictionary_used"] = True
        except Exception as exc:
            logger.warning("[Explain] không dựng được phần kế hoạch: %s", exc, exc_info=True)
        if plan.get("planner") == "view" and plan.get("view_query") and state.get("final_sql"):
            # phiếu của câu này — giao diện lưu kèm tin nhắn, gửi lại trong lịch sử để câu nối tiếp sửa trên đó
            out["plan_ref"] = {"view": plan.get("view_name"), "query": plan["view_query"]}
    if plan and plan.get("planner") == "view" and (plan.get("slip_trace") or plan.get("example_id")):
        # Nhật ký phiếu (như JSON Query cạnh SQL ở Cube Playground): từng lượt AI điền + lỗi hệ thống trả lại; câu trùng
        # câu mẫu đã duyệt thì không có lượt AI — hiện phiếu của câu mẫu.
        out["slip"] = {"view": plan.get("view_name"), "attempts": plan.get("slip_trace") or [],
                       "example_id": plan.get("example_id"),
                       "example_query": {k: x for k, x in (plan.get("view_query") or {}).items()
                                         if x not in (None, [], "", False)} if plan.get("example_id") else None}
        try:
            out["slip"]["members"] = _slip_members(d, plan.get("view_name"), out["slip"])
        except Exception as exc:
            logger.warning("[Explain] không dựng được nhãn thành phần của phiếu: %s", exc)
        try:
            from semantic.views import explore_link
            out["explore_link"] = explore_link(d, plan, domain) if state.get("final_sql") else None
        except Exception as exc:
            logger.warning("[Explain] không dựng được link Khám phá: %s", exc)
    if state.get("access_user"):
        # "Xem với quyền của": dữ liệu đã bị giới hạn theo người hỏi (semantic/access.py) — nói rõ giới hạn nào đã áp,
        # như Cube ghi bộ lọc của access policy vào truy vấn
        out["access"] = {"user": state["access_user"], "scope": state.get("access_scope") or [],
                         "denied": state.get("access_denied")}
    try:
        out["summary"] = _summary(state, out, d, plan, checks, trace or {})
    except Exception as exc:
        logger.warning("[Explain] không dựng được phần tóm tắt: %s", exc, exc_info=True)
    return out


def _slip_members(d: Optional[Dictionary], view_name: Optional[str], slip: dict) -> dict[str, dict]:
    """Tên thành phần trong phiếu (tên AI ghi, vd khoa_nganh.nam_khoa) → {label, column}: giao diện hiện nhãn tiếng Việt,
    JSON gốc vẫn giữ đúng tên AI ghi."""
    if d is None:
        return {}
    from semantic.views import views as list_views

    v = next((x for x in list_views(d) if x.name == view_name), None)
    names: set[str] = set()
    queries = [a.get("slip") or {} for a in slip.get("attempts") or []] + [slip.get("example_query") or {}]
    for q in queries:
        names |= {str(m) for m in q.get("measures") or []} | {str(m) for m in q.get("dimensions") or []}
        names |= {str(f.get("member")) for f in q.get("filters") or [] if isinstance(f, dict) and f.get("member")}
        names |= {str(q[k]) for k in ("time_dimension", "calc_of", "segment") if q.get(k)}
    out: dict[str, dict] = {}
    for n in names:
        found = d.metric(n)
        if found:
            out[n] = {"label": found[1].get("label") or n, "column": None, "kind": "measure"}
            continue
        ref = v.member_of.get(n, n) if v else n
        t, _, c = ref.partition(".")
        col = d.tables[t].column(c) if t in d.tables else None
        if col is not None:
            out[n] = {"label": col.display_name or c, "column": ref, "kind": "dimension",
                      "table": d.tables[t].display_name or t}
    return out


def _summary(state: dict, out: dict, d: Optional[Dictionary], plan: Optional[dict], checks: list[dict],
             trace: dict) -> dict:
    """Khối tóm tắt đầu popup: bảng, chỉ tiêu (+ ứng viên đã xét), lọc, chia nhóm, đường đi, các lần code tự sửa, lượt AI."""
    counts = trace.get("node_counts") or {}
    fixes = list(trace.get("fixes") or [])
    p = out.get("plan") or {}
    metric_label = lambda n: (d.metric(n)[1].get("label") or n) if d and d.metric(n) else n
    cands = [metric_label(n) for n in (plan or {}).get("metric_candidates") or []]
    if state.get("faq_hit"):
        path = "faq"
    elif state.get("intent") == "knowledge_query":
        path = "knowledge"
    elif state.get("intent") == "ambiguous":
        path = "clarify"
    elif state.get("intent") == "unanswerable":
        path = "unanswerable"
    elif not state.get("final_sql"):
        path = "none"
    else:
        path = state.get("sql_source") or "generated"
    llm = []
    if counts.get("router"):
        llm.append("phân loại câu hỏi")
    if counts.get("schema") and (plan or {}).get("planner") == "view":
        if (plan or {}).get("view_pick") == "llm":
            llm.append("chọn chủ đề (view)")
        llm.append("lập phiếu trong view (chỉ tiêu, chiều, lọc)")
    elif counts.get("schema") and (plan or {}).get("tables") is not None:
        extra = sum(1 for f in fixes if f.startswith("lựa chọn lần") or f.startswith("kết quả chọn bảng quá dài"))
        if (plan or {}).get("planner_fallback"):
            llm.append("lập phiếu trong view (không đủ, quay về luồng cũ)")
        llm += ["lập phiếu (chọn bảng, chỉ tiêu, lọc)"] * (1 + extra)
    if state.get("intent") == "knowledge_query":
        llm.append("trả lời từ tài liệu")
    at = 1 if counts.get("router") else 0
    fb = (plan or {}).get("view_fallback") or {}
    if (plan or {}).get("planner") != "view" and ((plan or {}).get("view_pick") == "llm" or fb.get("pick") == "llm"):
        llm.insert(at, "chọn chỉ tiêu")
    if fb:
        llm.insert(at + (1 if fb.get("pick") == "llm" else 0), "lập phiếu trong view (không đủ, quay về luồng cũ)")
    llm += ["viết SQL"] * counts.get("sql_gen", 0)
    if counts.get("answer") and state.get("final_sql") and not state.get("executor_error"):
        llm.append("viết câu trả lời")
    return {
        "standalone_query": out.get("standalone_query"),
        "tables": [t["label"] for t in out.get("tables") or []],
        "metric": p.get("metric"),
        "extra_metrics": p.get("extra_metrics") or [],
        "metric_candidates": cands,
        "subject": (plan or {}).get("subject"),
        "view": [_labels(d)[0](t) for t in (plan or {}).get("view") or []],
        "view_pick": (plan or {}).get("view_pick"),
        "planner": (plan or {}).get("planner"),
        "view_label": (plan or {}).get("view_label"),
        "planner_fallback": bool((plan or {}).get("planner_fallback")),
        "follow_up": bool((plan or {}).get("follow_up")),
        "subject_released": (plan or {}).get("subject_released") or [],
        "values": p.get("values") or [],
        "invalid_values": p.get("invalid_values") or [],
        "rule": p.get("rule"),
        "group_by": p.get("group_by") or [],
        "order": p.get("order"),
        "top_n": p.get("top_n"),
        "path": path,
        "fixes": fixes,
        "blocked": sum(1 for c in checks if not c.get("accepted")),
        "llm_calls": llm,
        "total_ms": trace.get("total_ms") or sum((state.get("node_times") or {}).values()),
    }
