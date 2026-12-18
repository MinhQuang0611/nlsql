"""
Lập phiếu theo view — như Cube AI / Looker Conversational Analytics.

  1. Chọn view (chủ đề): code chọn khi chắc — chỉ tiêu khớp nguyên văn câu hỏi, lấy view mà chỉ tiêu đó là chỉ tiêu của
     BẢNG CHÍNH (như measure thuộc cube nào thì hỏi qua view của cube đó); không chắc thì một lượt LLM nhỏ chọn trong
     danh sách view. Thành phần của view đúng như đã khai (Chủ đề › Thành phần) — không tự nhét chỉ tiêu theo chữ.
  2. Một lượt LLM điền phiếu CHỈ bằng thành phần của view (enum — không ghi được tên bảng, cột, JOIN tự do), kèm CĂN
     CỨ: cụm chữ nào của câu hỏi ứng với thành phần nào; xếp hạng / phép tính kèm cụm chữ đòi nó.
  3. Code kiểm phiếu bằng siêu dữ liệu của mô hình (agents/plan_evidence.py — không biết tên bảng / chữ nghiệp vụ nào):
     giá trị lọc có thật, nối bảng không nhân dòng, căn cứ có trong câu hỏi và ăn khớp tên / cách gọi / giá trị / mô tả
     của thành phần, không mâu thuẫn với điều kiện "luôn lọc" của chỉ tiêu. Sai thì trả lại LLM sửa đúng một lần; chỉ
     tiêu vẫn không ăn khớp → view khác có thì lập lại ở view đó, không thì "không trả lời được" (như Cube / Cortex).
  4. Phiếu ra đúng dạng semantic_plan của luồng cũ, nên bộ máy truy vấn (semantic/engine.py), bước giải thích và câu trả
     lời dùng nguyên.
Muốn chatbot hiểu đúng hơn: khai mô tả, cách gọi, câu mẫu trên Semantic Layer / Chủ đề — không thêm luật vào code.
Code không tự đổi / tự thêm gì vào phiếu AI lập: phiếu sai thì trả lại AI sửa (chọn view, điền phiếu), AI chưa chắc thì tự
hỏi lại (ô clarification), ngoài mô hình thì "không trả lời được". SQL engine dịch từ phiếu không bao giờ để LLM viết lại
(agents/compile_agent.py, sql_check_agent.py, data_check_agent.py).
Trả None khi không lập được phiếu — người gọi trả lời "chưa trả lời được bằng các chủ đề hiện có" (settings.
semantic_view_fallback = False) hoặc về luồng cũ (True).
"""
from __future__ import annotations

import logging
import re
from typing import Literal, Optional, Union

from langchain_core.messages import AIMessage, HumanMessage, SystemMessage
from pydantic import Field, create_model

from agents import plan_evidence as pe
from agents import schema_agent as sa
from config import get_settings
from prompts.schema_select import (VIEW_PICK_HUMAN, VIEW_PICK_SYSTEM, VIEW_QUERY_EVIDENCE, VIEW_QUERY_HUMAN,
                                    VIEW_QUERY_SYSTEM)
from semantic import access, timeframe
from semantic.dictionary import Dictionary, estimate_tokens
from semantic.views import View, default_scope, render_view, views as list_views
from utils.text_norm import normalize

logger = logging.getLogger(__name__)
settings = get_settings()


def _text_checks() -> bool:
    """Các lớp kiểm bằng SO CHỮ trong câu hỏi — của mình, Looker / Cube không có (họ chỉ kiểm phiếu bằng mô hình): kiểm căn
    cứ (agents/plan_evidence.py), cụm điều kiện / thời gian / phạm vi phải có trong câu hỏi, con số của phép so phải có
    trong câu hỏi, view AI chọn thiếu tên câu hỏi nhắc, dò view khác khi AI nói không có. Chỉ trả lỗi cho AI, không tự
    sửa phiếu. Mặc định TẮT (SEMANTIC_EVIDENCE_CHECK=false) — luồng giống họ; bật để bù cho model nhỏ."""
    return settings.semantic_evidence_check

_Value = Union[str, int, float, list[Union[str, int, float]]]


# ── 1. chọn view ─────────────────────────────────────────────────────────────
def _name_words(d: Dictionary, v: View) -> set[str]:
    """Tên gọi (bỏ dấu) của các bảng, cột và chỉ tiêu trong view — tên, không phải giá trị."""
    out = set()
    for t in v.tables:
        dt = d.tables[t]
        out |= {normalize(x) for x in [dt.display_name or ""] + list(dt.synonyms or [])}
    for m in v.dimensions:
        t, c = m.split(".", 1)
        col = d.tables[t].column(c)
        if col:
            out |= {normalize(x) for x in [col.display_name or ""] + list(col.synonyms or [])}
    for name in v.measures:
        found = d.metric(name)
        if found:
            out |= {normalize(x) for x in [found[1].get("label") or ""] + list(found[1].get("synonyms") or [])}
    return {w for w in out if len(w) >= 3}


def _foreign_mentions(d: Dictionary, v: View, vs: list[View], texts: list[str]) -> list[str]:
    """Tên cột / chỉ tiêu câu hỏi nhắc mà view v không có nhưng view khác có ("GPA" khi v là Hồ sơ sinh viên)."""
    q = " ".join(f" {normalize(t)} " for t in texts)
    mine = _name_words(d, v)
    others = set().union(*[_name_words(d, x) for x in vs if x.name != v.name]) if len(vs) > 1 else set()
    hits = [w for w in others - mine if f" {w} " in q]
    # Cụm mà chữ nội dung (bỏ chữ chỉ lượng "bao nhiêu", "số"…) đều có trong tên gọi của view thì view vẫn nói được:
    # "bao nhiêu sinh viên" không phải thứ view Kết quả học tập thiếu khi view có bảng Sinh viên.
    mine_words = {w for x in mine for w in x.split()}
    hits = [w for w in hits if not set(pe.content_words(w)) <= mine_words]
    # cụm dài đã bao cụm ngắn ("điểm trung bình tích luỹ" bao "điểm trung bình") — giữ cụm dài
    return [w for w in hits if not any(w != x and w in x for x in hits)]


def _view_card(d: Dictionary, v: View) -> str:
    label = lambda t: d.tables[t].display_name or t
    measures = [d.metric(m)[1].get("label") or m for m in v.measures if d.metric(m)]
    text = f'- {v.name} "{v.label}"' + (f": {v.description}" if v.description else "")
    text += f"\n  Bảng chính: {', '.join(label(t) for t in v.base_tables if t in d.tables)}."
    others = [label(t) for t in v.tables if t not in v.base_tables]
    if others:
        text += f" Nối thêm: {', '.join(others)}."
    if measures:
        text += f"\n  Chỉ tiêu: {'; '.join(measures[:20])}{' …' if len(measures) > 20 else ''}."
    if v.segments:
        text += f"\n  Quy tắc: {'; '.join(d.rule(s)['label'] for s in v.segments if d.rule(s))}."
    return text


async def _pick_view(d: Dictionary, vs: list[View], question: str, texts: list[str],
                     previous: View | None = None) -> tuple[View | None, str, str | None]:
    """AI chọn view theo thẻ mô tả từng view (như Looker / Cube). Trả (view, "llm", thứ câu hỏi hỏi mà không view nào có —
    khi view là None). previous: view của câu trước (câu nối tiếp) — ghi cho AI biết, AI tự quyết giữ hay đổi."""
    model = create_model(
        "ViewPick",
        view=(Optional[Literal[tuple(x.name for x in vs)]], Field(default=None, description="Tên view, hoặc null.")),
        missing=(Optional[str], Field(
            default=None, description="Khi view = null: đối tượng / thông tin câu hỏi hỏi mà không view nào có, viết "
                                      "ngắn bằng chữ của câu hỏi. Còn lại null.")),
        reason=(str, Field(description="Một câu: vì sao chọn.")),
    )
    llm = sa._llm.model_copy(update={"max_tokens": 1000}).with_structured_output(model)
    cards = "\n".join(_view_card(d, x) for x in vs)
    if previous is not None:
        cards += (f'\n\nCâu hỏi trước dùng view {previous.name} "{previous.label}". Câu hiện tại nối tiếp câu trước thì '
                  f"giữ view đó nếu nó vẫn trả lời được; hỏi sang thứ khác thì chọn lại.")
    messages = [SystemMessage(content=VIEW_PICK_SYSTEM),
                HumanMessage(content=VIEW_PICK_HUMAN.format(user_query=question, views=cards))]
    res = await llm.ainvoke(messages)
    if res.view:
        chosen = next(x for x in vs if x.name == res.view)
        # View AI chọn không có thành phần cho thứ câu hỏi nhắc tên (tên đã khai của view khác): như kiểm truy vấn bằng
        # mô hình — trả lại AI chọn lại một lần kèm lý do, code KHÔNG tự đổi view.
        missing_here = _foreign_mentions(d, chosen, vs, texts) if _text_checks() else []
        if missing_here:
            have = [x.label for x in vs if x.name != chosen.name and not _foreign_mentions(d, x, vs, texts)]
            logger.info("[ViewPlanner] AI chọn view %s nhưng view không có %s — trả lại AI chọn lại", chosen.name,
                        missing_here)
            messages += [AIMessage(content=res.model_dump_json()),
                         HumanMessage(content=f'View "{chosen.label}" không có thành phần nào cho: '
                                              f'{", ".join(missing_here)} (câu hỏi có nhắc). '
                                              + (f'View có đủ: {", ".join(have)}. ' if have else "")
                                              + "Đọc lại mô tả các view và chọn lại (hoặc null nếu không view nào có).")]
            res = await llm.ainvoke(messages)
    if not res.view:
        logger.info("[ViewPlanner] AI không chọn view nào — thiếu %r (%s)", res.missing, res.reason)
        return None, "llm", (res.missing or "").strip() or None
    chosen = next(x for x in vs if x.name == res.view)
    logger.info("[ViewPlanner] chọn view %s (AI): %s", chosen.name, res.reason)
    return chosen, "llm", None


# ── 2. phiếu truy vấn ────────────────────────────────────────────────────────
def _is_date(col) -> bool:
    from semantic.engine import is_time
    return bool(col) and is_time(col.data_type)


def _apply_date(d: Dictionary, member: str | None, phrase: str | None, grain: str | None, texts: list[str],
                comparisons: list[dict], dims: list[dict]) -> tuple[list[dict], list[dict], dict | None]:
    """Khoảng ngày trên cột ngày (dateRange + granularity của Cube): cụm thời gian AI chép → [ngày đầu, ngày sau ngày cuối)
    do code tính theo hôm nay; "theo từng tháng / quý…" → chia nhóm theo cột ngày ở độ chi tiết đó. Trả (phép so, chia
    nhóm, mô tả) — mô tả None khi không có gì để áp."""
    t, _, c = (member or "").partition(".")
    if not c or t not in d.tables or not _is_date(d.tables[t].column(c)):
        return comparisons, dims, None
    spec = {"member": member, "date_range": (phrase or "").strip() or None, "granularity": grain, "label": None}
    rng = timeframe.parse_date_range(phrase or "") if phrase else None
    if rng:
        start, end, label = rng
        spec["label"] = label
        said = spec["date_range"] or label
        # phép so AI tự ghi trên chính cột ngày → bỏ, dùng khoảng code tính
        comparisons = [x for x in comparisons if (x["table"], x["column"]) != (t, c)] + [
            {"phrase": said, "table": t, "column": c, "op": ">=", "value": start.isoformat(), "source": "time",
             "time_note": label},
            {"phrase": said, "table": t, "column": c, "op": "<", "value": end.isoformat(), "source": "time",
             "time_note": label}]
        logger.info("[ViewPlanner] khoảng ngày \"%s\" → %s.%s ∈ [%s, %s)", said, t, c, start, end)
    if grain in ("day", "week", "month", "quarter", "year"):
        dims = [g for g in dims if (g["table"], g["column"]) != (t, c)] + [{"table": t, "column": c, "grain": grain}]
    if not rng and not grain:
        return comparisons, dims, None
    return comparisons, dims, spec


def _date_dims(d: Dictionary, v: View) -> list[str]:
    """Thành phần chiều là cột ngày tháng thật (ngày vào Đảng, ngày sinh…)."""
    out = []
    for m in v.dimensions:
        t, c = m.split(".", 1)
        if _is_date(d.tables[t].column(c)):
            out.append(m)
    return out


def _default_time(d: Dictionary, v: View) -> str | None:
    """Cột thời gian chính của bảng chính (khai ở Semantic Layer › Thời gian) — như agg_time_dimension của dbt
    MetricFlow: câu hỏi có mốc ngày mà không nói cột ngày nào thì tính theo cột này. None nếu chưa khai / không có trong
    thành phần của view."""
    dates = set(_date_dims(d, v))
    for t in v.base_tables:
        dt = d.tables.get(t)
        if dt is not None and dt.time_column and f"{t}.{dt.time_column}" in dates:
            return v.ref(f"{t}.{dt.time_column}")
    return None


def _query_model(v: View, d: Dictionary, evidence: bool = True):
    # AI thấy tên thành phần (sinh từ tên tiếng Việt), không thấy tên cột thô — như member name của view Cube.
    dim = Literal[tuple(v.ref(m) for m in v.dimensions)]
    filter_model = create_model(
        "FilterPick",
        phrase=(str, Field(description="Cụm từ đúng như trong câu hỏi.")),
        member=(dim, Field(description="Tên thành phần chiều dùng để lọc.")),
        op=(Literal["=", "!=", ">", ">=", "<", "<=", "contains"], Field(
            default="=", description="Phép so: '=' (mặc định), '!=' (khác / không phải), '>' '>=' '<' '<=' (trên, từ, "
                                     "dưới, không quá — chỉ khi câu hỏi nêu con số), 'contains' (tên có chứa chữ).")),
        value=(_Value, Field(description="Giá trị THẬT trong DB (giá trị sau dấu → của cách gọi), không phải cách gọi. "
                                         "Một cách gọi ứng với nhiều giá trị thì ghi danh sách.")),
    )
    fields = {}
    if v.measures:
        fields["measures"] = (list[Literal[tuple(v.measures)]], Field(
            default_factory=list, description="Chỉ tiêu cho các con số câu hỏi hỏi, con số chính đứng đầu. Câu liệt kê / "
                                              "hỏi giá trị của một đối tượng thì để trống."))
    fields["dimensions"] = (list[dim], Field(
        default_factory=list, description="Cột chia nhóm / xếp hạng; câu liệt kê thì là các cột cần hiển thị."))
    fields["filters"] = (list[filter_model], Field(default_factory=list, description="Điều kiện lọc câu hỏi nhắc tới."))
    if v.segments:
        fields["segment"] = (Optional[Literal[tuple(v.segments)]], Field(
            default=None, description="Tên quy tắc có điều kiện câu hỏi hỏi tới; không có thì null."))
        fields["segment_mode"] = (Optional[Literal["count", "entity"]], Field(
            default=None, description="Khi có segment: 'entity' nếu hỏi về một đối tượng cụ thể, 'count' nếu đếm / liệt kê."))
    dates = [v.ref(m) for m in _date_dims(d, v)]
    if dates:
        # như timeDimensions của Cube: AI chọn cột ngày + chép nguyên cụm thời gian, code tính khoảng ngày
        fields["time_dimension"] = (Optional[Literal[tuple(dates)]], Field(
            default=None, description="Cột NGÀY THÁNG câu hỏi nói tới khi có mốc theo ngày / tháng / quý / năm dương "
                                      "lịch. Kỳ / năm theo lịch của dữ liệu thì để null."))
        fields["date_range"] = (Optional[str], Field(
            default=None, description="Chép NGUYÊN cụm thời gian trong câu hỏi ('quý này', 'tháng 3/2025', '3 ngày trước', "
                                      "'từ 01/09/2024 đến nay', 'năm 2024'). Không tự tính ngày."))
        fields["granularity"] = (Optional[Literal["day", "week", "month", "quarter", "year"]], Field(
            default=None, description="Khi hỏi THEO TỪNG ngày / tuần / tháng / quý / năm trên cột ngày đó. Còn lại null."))
    fields["calc"] = (Optional[Literal["percent_of_total", "change_vs_previous"]], Field(
        default=None, description="Phép tính trên chỉ tiêu đầu: 'percent_of_total' khi hỏi chiếm bao nhiêu % / tỉ trọng; "
                                  "'change_vs_previous' khi hỏi tăng / giảm bao nhiêu so với kỳ / năm trước. Còn lại null."))
    fields["calc_of"] = (Optional[dim], Field(
        default=None, description="Khi percent_of_total cho MỘT nhóm ('X chiếm bao nhiêu %'): thành phần của điều kiện "
                                  "lọc nhóm đó (vẫn ghi điều kiện vào filters). Chia theo từng nhóm thì null."))
    if d.calendar is not None:
        # Như dateRange / granularity của Cube, cho lịch kỳ / năm của dữ liệu: AI ghi cụm thời gian vào phiếu, code dịch cụm
        # đó theo lịch (semantic/timeframe.py) — code không dò thời gian trong câu hỏi.
        fields["period_range"] = (list[str], Field(
            default_factory=list,
            description="Cụm thời gian theo lịch kỳ / năm của dữ liệu, chép từ câu hỏi, mỗi kỳ / khoảng một cụm: 'năm nay', "
                        "'kỳ trước', 'năm ngoái', '3 năm trước', '3 năm gần đây', 'từ 2022 đến 2024'. Khi calc = change_vs_previous: ghi "
                        "đủ các kỳ được so, kể cả kỳ hiện tại khi câu hỏi chỉ nói 'so với năm trước'. Không có thì trống."))
        fields["period_by"] = (Optional[Literal["year", "semester"]], Field(
            default=None, description="Khi hỏi THEO TỪNG năm / TỪNG kỳ (chia nhóm theo thời gian của lịch). Còn lại null."))
    fields["calc_phrase"] = (Optional[str], Field(
        default=None, description="Khi có calc: cụm chữ của câu hỏi đòi phép tính đó ('chiếm bao nhiêu %', 'tăng bao nhiêu "
                                  "so với năm trước'). Còn lại null."))
    fields["order"] = (Optional[Literal["desc", "asc"]], Field(default=None, description="Chiều xếp hạng theo chỉ tiêu."))
    fields["top_n"] = (Optional[int], Field(default=None, description="Số nhóm cần lấy khi xếp hạng."))
    fields["rank_phrase"] = (Optional[str], Field(
        default=None, description="Khi có order / top_n: cụm chữ của câu hỏi đòi xếp hạng ('nhiều nhất', 'top 5'). "
                                  "Còn lại null."))
    # Căn cứ của phiếu — như "grounding": mỗi cụm mang nghĩa của câu hỏi ứng với thành phần nào của view. Code đối chiếu
    # cụm với tên / cách gọi / giá trị / mô tả đã khai của thành phần (agents/plan_evidence.py). Tắt được bằng
    # SEMANTIC_EVIDENCE_CHECK=false — khi đó phiếu không có ô này.
    if evidence:
        every = tuple(dict.fromkeys([v.ref(m) for m in v.dimensions] + list(v.measures) + list(v.segments)))
        evidence_model = create_model(
            "Evidence",
            phrase=(str, Field(description="Cụm chữ đúng như trong câu hỏi.")),
            member=(Optional[Literal[every]], Field(
                default=None, description="Thành phần của view mà cụm đó nói tới; view không có thành phần nào nói tới "
                                          "thì null.")),
        )
        fields["evidence"] = (list[evidence_model], Field(
            default_factory=list,
            description="Căn cứ: MỖI cụm mang nghĩa trong câu hỏi (thứ được đếm / đo, cách chia nhóm, điều kiện lọc, quy "
                        "tắc) và thành phần của view nó ứng với. Mỗi chỉ tiêu, cột chia nhóm, quy tắc đã chọn phải có ít "
                        "nhất một cụm. Cụm nói về thứ view không có thì member = null. Cụm thời gian theo lịch ('năm nay', "
                        "'kỳ trước') không cần ghi."))
    if default_scope(d, v):
        fields["all_scope"] = (bool, Field(
            default=False, description="True khi câu hỏi nói rõ tính cả ngoài PHẠM VI MẶC ĐỊNH của view (toàn bộ, mọi "
                                       "trường hợp…). Còn lại false."))
        fields["all_scope_phrase"] = (Optional[str], Field(
            default=None, description="Khi all_scope = true: cụm chữ của câu hỏi nói phạm vi toàn bộ. Còn lại null."))
    fields["not_in_view"] = (list[str], Field(
        default_factory=list, description="Cụm của câu hỏi không thành phần nào trong view biểu diễn được. Thường trống."))
    fields["reason"] = (str, Field(description="Một câu: vì sao chọn các thành phần này."))
    fields["clarification"] = (Optional[str], Field(
        default=None, description="Chỉ điền khi câu hỏi mơ hồ giữa nhiều chỉ tiêu khác nghĩa. Còn lại null."))
    fields["clarification_options"] = (list[str], Field(
        default_factory=list, description="Khi có clarification: 2–4 câu hỏi đầy đủ, mỗi câu ứng một cách hiểu."))
    return create_model("ViewQuery", **fields)


def _really_outside(v: View, phrases: list[str], voc) -> list[str]:
    """Cụm AI khai "không có trong view": bỏ cụm thời gian theo lịch (code dịch), và — khi bật kiểm căn cứ — bỏ cụm mà một
    thành phần của view ăn khớp (cùng phép đo độ phủ với tên / cách gọi / giá trị / mô tả như agents/plan_evidence.py).
    Còn lại là thật sự ngoài view. Tắt kiểm căn cứ thì tin lời AI (như Cortex Analyst)."""
    out = []
    for p in phrases:
        if not (p or "").strip() or timeframe.find_phrases([p]):
            continue
        if voc is not None and any(voc.supports(m, p) and voc.coverage(m, p) > 0 for m in voc.kind):
            continue
        out.append(p)
    return out


_RELATIVE = ("this_term", "last_term", "this_year", "last_year", "last_years:", "last_terms:", "years_ago:", "terms_ago:")


def _relative_time(phrase: str | None) -> bool:
    """Cụm AI ghi cho một điều kiện lọc là thời gian tương đối ("năm ngoái", "kỳ trước", "3 năm gần đây") — theo đúng
    danh sách cụm của bộ dịch thời gian. Khoảng có số rõ ("từ 2022 đến 2024") không tính."""
    return any(m.startswith(_RELATIVE) for _, m in timeframe.find_phrases([phrase or ""]))


def _check_values(d: Dictionary, v: View, filters: list, measures: list[str], rule: str | None,
                  rule_mode: str | None, texts: list[str]):
    """Điều kiện "=" / "chứa" của phiếu → plan["values"], kiểm CHỈ bằng định nghĩa đã khai và dữ liệu (như Looker / Cube
    kiểm truy vấn bằng mô hình), không theo danh sách chữ nào:
      - cụm điều kiện phải có trong câu hỏi (AI không tự thêm điều kiện câu hỏi không nhắc);
      - cách gọi đã khai ("Cách gọi giá trị") → giá trị thật; giá trị ngoài danh sách đóng của cột → trả lại AI sửa, vẫn
        sai thì giữ ở invalid_values để câu trả lời nói rõ "chưa có dữ liệu";
      - cột đo lường (số) so "=" chỉ khi câu hỏi nêu đúng con số đó;
      - cột chữ tự do (tên): lọc kiểu "chứa"; cột có danh sách tên trong DB mà giá trị không phải tên có thật → chưa có
        dữ liệu.
    Trả sa._Checked như hàm kiểm của luồng cũ để phần sau dùng chung."""
    values, rejected, errors, seen = [], [], [], set()
    for f in filters:
        if not v.dim(f.member):
            continue
        t, c = v.dim(f.member)
        val = f.value[0] if isinstance(f.value, list) and len(f.value) == 1 else f.value
        if sa._empty(val):
            logger.warning("[ViewPlanner] bỏ điều kiện rỗng: \"%s\" %s.%s", f.phrase, t, c)
            continue
        if d.calendar is not None and _relative_time(f.phrase):
            # Thời gian tương đối do hệ thống dịch theo lịch (như dateRange của Cube) — AI tự ghi năm / kỳ thì hay sai
            # ("năm ngoái" → năm nay, "kỳ trước" → kỳ hiện tại). Trả lại AI chép cụm vào period_range.
            errors.append(f'Cụm "{f.phrase}" là thời gian tương đối — chép nguyên cụm vào period_range (hệ thống dịch '
                          f'theo lịch), không tự ghi năm / kỳ vào filters.')
            continue
        if _text_checks() and not pe.in_question(f.phrase, texts):
            errors.append(f'Cụm "{f.phrase}" của điều kiện lọc {v.ref(f"{t}.{c}")} không có trong câu hỏi — chỉ ghi '
                          f'điều kiện câu hỏi nhắc tới, chép cụm đúng như câu hỏi.')
            continue
        item = {"phrase": f.phrase, "table": t, "column": c, "value": val}
        items = val if isinstance(val, list) else [val]
        problem = next((p for p in (d.value_problem(t, c, x) for x in items) if p), None)
        if problem is None:
            # Cách gọi khai ở cột tương đương qua khoá ngoại đã duyệt (khai ở Nganh.ma, phiếu lọc SinhVien.maNganh).
            problem = next((p for t2, c2 in d.equivalent_columns(t, c) if (t2, c2) != (t, c)
                            for p in (d.value_problem(t2, c2, x) for x in items) if p and p[0] == "alias"), None)
        if problem and problem[0] == "alias":
            codes = problem[2]
            logger.info("[ViewPlanner] \"%s\": %r là cách gọi đã khai → giá trị thật %r", f.phrase, val, codes)
            item["value"] = val = codes[0] if len(codes) == 1 else codes
        elif problem and problem[0] == "not_in_list":
            errors.append(f'Cụm "{f.phrase}": {problem[1]}')
            rejected.append({**item, "problem": problem[1]})
            continue
        elif problem:
            logger.warning("[ViewPlanner] bỏ điều kiện \"%s\": %s", f.phrase, problem[1])
            continue
        col = d.tables[t].column(c)
        if col is not None and col.semantic_role == "measure" and _text_checks():
            nums = []
            for x in (val if isinstance(val, list) else [val]):
                try:
                    nums.append(float(str(x).replace(",", ".")))
                except ValueError:
                    nums.append(None)
            if not all(n is not None and _number_in(texts, n) for n in nums):
                errors.append(f'Cụm "{f.phrase}": điều kiện "=" {val!r} trên cột số {v.ref(f"{t}.{c}")} dùng con số câu '
                              f'hỏi không nêu — câu hỏi không nêu số thì bỏ điều kiện này (ý nghĩa đã nằm trong chỉ tiêu '
                              f'/ quy tắc thì dùng chỉ tiêu / quy tắc).')
                continue
        if f.op == "contains" or d.is_free_text(t, c, val):
            known = d.known_labels.get((t, c))
            if f.op != "contains" and known is not None and not any(normalize(str(val)) in k for k in known):
                problem = f"Không có {c} nào như {val!r} trong bảng {t}."
                logger.warning("[ViewPlanner] \"%s\" %s.%s = %r không phải tên có thật — chưa có dữ liệu", f.phrase, t,
                               c, val)
                rejected.append({**item, "match": "contains", "problem": problem})
                continue
            item["match"] = "contains"
        key = (t, c, repr(item["value"]))
        if key not in seen:
            seen.add(key)
            values.append(item)
    metric = measures[0] if measures else None
    return sa._Checked(tables=[], metric=metric, values=values, rejected=rejected, conflicts=[], errors=errors,
                       rule=rule, rule_mode=(rule_mode or "count") if rule else None)


_CMP = {">", ">=", "<", "<="}

def _number_in(texts: list[str], num: float) -> bool:
    """Con số có nằm nguyên trong câu hỏi không ("trên 3.2", "3,2", "hơn 10 tín chỉ") — phép so lớn / nhỏ chỉ dùng số
    người hỏi nêu; số LLM tự nghĩ ra thì bỏ."""
    forms = {f"{num:g}", f"{num:g}".replace(".", ",")}
    if float(num).is_integer():
        forms.add(str(int(num)))
    return any(re.search(rf"(?<![\d.,]){re.escape(f)}(?![\d]|[.,]\d)", t) for t in texts for f in forms)


def _check_comparisons(d: Dictionary, v: View, items: list, texts: list[str]) -> tuple[list[dict], list[str]]:
    """Điều kiện có phép so (!=, >, >=, <, <=) → plan["comparisons"]; lỗi thì gửi lại LLM sửa."""
    out, errors = [], []
    for f in items:
        if not v.dim(f.member):
            continue
        t, c = v.dim(f.member)
        col = d.tables[t].column(c)
        vals = f.value if isinstance(f.value, list) else [f.value]
        vals = [x for x in vals if x is not None and str(x).strip() != ""]
        if not vals or col is None:
            continue
        if f.op == "!=":
            bad = next((p for p in (d.check_value(t, c, x) for x in vals) if p), None)
            if bad:
                errors.append(f'Cụm "{f.phrase}": {bad}')
                continue
            out.append({"phrase": f.phrase, "table": t, "column": c, "op": "NOT IN" if len(vals) > 1 else "!=",
                        "value": vals if len(vals) > 1 else vals[0]})
            continue
        if len(vals) != 1:
            errors.append(f'Cụm "{f.phrase}": phép so {f.op} chỉ nhận một con số.')
            continue
        try:
            num = float(str(vals[0]).replace(",", "."))
        except ValueError:
            errors.append(f'Cụm "{f.phrase}": phép so {f.op} cần một con số, không phải {vals[0]!r}.')
            continue
        if not col.numeric:
            errors.append(f'Cụm "{f.phrase}": cột {t}.{c} không phải cột số, không so lớn / nhỏ được.')
            continue
        if _text_checks() and not _number_in(texts, num):
            errors.append(f'Cụm "{f.phrase}": phép so {f.op} {num:g} dùng con số câu hỏi không nêu — chỉ so lớn / nhỏ '
                          f'với con số có trong câu hỏi; câu hỏi không nêu số thì bỏ điều kiện này.')
            continue
        out.append({"phrase": f.phrase, "table": t, "column": c, "op": f.op,
                    "value": int(num) if num.is_integer() else num})
    return out, errors


def _reach_errors(d: Dictionary, measures: list[str], members: list[tuple[str, str, str]],
                  v: View | None = None) -> list[str]:
    """Cột lọc / chia nhóm phải nối được từ bảng của MỌI chỉ tiêu theo chiều nhiều → một — như Looker làm mờ trường không
    nối được. Không thì mỗi dòng của bảng chỉ tiêu ứng với nhiều dòng bảng kia, số bị đếm trùng ("số sinh viên theo
    KqhtHocKy.trinhDo" đếm một sinh viên nhiều lần)."""
    from semantic.compile import _join_tree

    errors = []
    for m in dict.fromkeys(measures):
        found = d.metric(m)
        if not found:
            continue
        root = found[0].name
        for table, column, role in members:
            if table != root and _join_tree(d, root, {table}) is None:
                label = d.tables[table].display_name or table
                ref = v.ref(f"{table}.{column}") if v else f"{table}.{column}"
                errors.append(f"Thành phần {ref} ({role}) không dùng được với chỉ tiêu {m} (bảng {root}): một dòng "
                              f"của {root} ứng với nhiều dòng của bảng {label}, dùng cột này sẽ đếm trùng. Chọn cột khác "
                              f"cùng nghĩa ở bảng nối được, hoặc chỉ tiêu khác.")
    return errors


def _unanswerable(vs: list[View], what: str, reason: str = "") -> tuple[list[str], dict]:
    """Câu hỏi về thứ mô hình không có — trả lời thẳng như Cube ("không trả lời được bằng mô hình"), không để luồng
    khác đoán (câu "giảng viên" từng bị đọc thành "đảng viên")."""
    topics = ", ".join(v.label for v in vs)
    msg = (f"Dữ liệu hệ thống đang quản lý chưa có thông tin về {what}, nên chưa trả lời được câu hỏi này. "
           f"Hiện có thể hỏi về: {topics}.")
    logger.info("[ViewPlanner] không trả lời được: thiếu %r", what)
    return [], {"tables": [], "metric": None, "values": [], "invalid_values": [], "rule": None, "rule_mode": None,
                "bridges": [], "reason": reason, "warnings": [], "planner": "view", "unanswerable": msg,
                "unanswerable_what": what}


def not_covered(d: Dictionary, reason: str = "") -> tuple[list[str], dict]:
    """Luồng chủ đề không lập được phiếu và không rơi về luồng cũ (settings.semantic_view_fallback = False): nói rõ là
    chưa trả lời được bằng các chủ đề hiện có, kèm danh sách chủ đề để người hỏi diễn đạt lại — như Looker / Cortex
    Analyst, không để AI tự viết SQL đoán."""
    topics = ", ".join(v.label for v in list_views(d) if v.dimensions)
    msg = ("Câu hỏi này chưa trả lời được bằng các chủ đề dữ liệu hiện có. Bạn thử hỏi lại cụ thể hơn theo một chủ đề"
           + (f": {topics}." if topics else "."))
    logger.info("[ViewPlanner] không lập được phiếu trong chủ đề nào — không rơi về luồng cũ")
    return [], {"tables": [], "metric": None, "values": [], "invalid_values": [], "rule": None, "rule_mode": None,
                "bridges": [], "reason": reason, "warnings": [], "planner": "view", "unanswerable": msg,
                "unanswerable_what": None, "not_covered": True}


# ── 3–4. kiểm và ra phiếu ────────────────────────────────────────────────────
async def plan(user_query: str, d: Dictionary, original: str, previous: str,
               metric_cands: list[str] | None, force_view: str | None = None,
               use_examples: bool = True, previous_plan: dict | None = None,
               knowledge: list[dict] | None = None) -> tuple[list[str], dict] | None:
    """force_view: lập phiếu trong đúng chủ đề này (màn duyệt câu mẫu). use_examples=False: không dùng câu mẫu đã duyệt
    (khi đang lập phiếu thử cho chính câu mẫu đó). previous_plan: {"view", "query"} của câu trả lời trước — câu nối tiếp
    ("còn khoá 2024 thì sao?") sửa trên phiếu đó thay vì lập lại từ đầu, như Cube giữ truy vấn trước."""
    vs = [v for v in list_views(d) if v.dimensions]
    if not vs:
        ctx = access.current()
        if ctx is not None and any(v.dimensions for v in _all_views(d)):
            # có chủ đề nhưng người hỏi không được vào chủ đề nào (access_policy của Cube: nhóm không khớp → từ chối)
            msg = f"Tài khoản {ctx.label} chưa được cấp quyền xem chủ đề dữ liệu nào."
            return [], {"tables": [], "metric": None, "values": [], "invalid_values": [], "rule": None,
                        "rule_mode": None, "bridges": [], "reason": "access", "warnings": [], "planner": "view",
                        "unanswerable": msg, "unanswerable_what": None}
        return None
    texts = [user_query] + ([original] if original else [])
    # Thành phần của view đúng như đã khai (như `includes` của view Cube): không tự nhét chỉ tiêu của bảng đi kèm vào
    # view theo chữ của câu hỏi. Muốn một view có chỉ tiêu của nhiều bảng ("số sinh viên và GPA") thì khai ở Chủ đề ›
    # Thành phần — bộ máy gom riêng từng bảng rồi ghép theo cột chia nhóm nên không nhân dòng.
    if force_view:
        v, how = next((x for x in vs if x.name == force_view), None), "admin"
        if v is None:
            return None
    elif len(vs) == 1:
        v, how, missing = vs[0], "only", None
    else:
        # Như Looker / Cube khi có nhiều Explore / view: AI chọn view theo mô tả. Câu nối tiếp: AI được biết view của câu
        # trước để giữ nếu vẫn phù hợp — code không tự chọn / tự giữ view theo chữ.
        prev_view = next((x for x in vs if previous_plan and x.name == previous_plan.get("view")), None)
        v, how, missing = await _pick_view(d, vs, user_query, texts, prev_view)
        if v is not None and prev_view is not None and v.name == prev_view.name:
            how = "follow"
        if v is None:
            # AI nói không view nào có: view có thành phần ăn khớp thứ AI nêu (đo bằng tên / cách gọi / giá trị / mô tả
            # đã khai) thì lập phiếu ở view đó; không thì "không trả lời được" — như Cube / Cortex.
            other = pe.supported_in(d, vs, [missing]) if missing and _text_checks() else None
            if other:
                logger.info("[ViewPlanner] AI không chọn view nhưng view %s có thành phần cho %r — lập phiếu ở đó",
                            other.name, missing)
                return await plan(user_query, d, original, previous, metric_cands, force_view=other.name,
                                  use_examples=use_examples, previous_plan=None,
                              knowledge=knowledge)
            if missing:
                return _unanswerable(vs, missing)
            return None
    examples = d.examples.get(v.name, []) if use_examples else []
    same = next((e for e in examples if normalize(e["question"]) == normalize(user_query)), None)
    if same:
        # Câu hỏi trùng một câu mẫu đã duyệt: dùng đúng phiếu đã duyệt (golden query), không để AI lập lại.
        logger.info("[ViewPlanner] câu hỏi trùng câu mẫu #%s của chủ đề %s — dùng phiếu đã duyệt", same["id"], v.name)
        out = plan_from_view_query(d, v.name, same["query"], texts, metric_cands, how)
        if out:
            out[1]["example_id"] = same["id"]
            return out
    knowledge = knowledge if settings.semantic_planner_knowledge else None
    view_text = render_view(d, v) + _render_knowledge(knowledge) + _render_examples(v, examples, user_query)
    follow = bool(previous_plan and previous_plan.get("view") == v.name and previous_plan.get("query"))
    if follow:
        view_text += _render_previous(v, previous_plan["query"], previous)
    logger.info("[ViewPlanner] view %s: %d chiều, %d chỉ tiêu, %d quy tắc (~%d token)", v.name, len(v.dimensions),
                len(v.measures), len(v.segments), estimate_tokens(view_text))
    evidence = _text_checks()
    names = await _lookup_names(d, v, texts)
    messages = [SystemMessage(content=VIEW_QUERY_SYSTEM + (VIEW_QUERY_EVIDENCE if evidence else "")),
                HumanMessage(content=VIEW_QUERY_HUMAN.format(now=_render_now(d),
                                                             user_query=user_query + _render_value_hints(d, v, texts, names),
                                                             view=view_text))]
    llm = sa._llm.model_copy(update={"max_tokens": sa._DICT_SELECT_MAX_TOKENS}).with_structured_output(
        _query_model(v, d, evidence))
    voc = pe.build_vocab(d, v) if evidence else None

    sel = chk = ev = None
    # Nhật ký phiếu: từng lượt AI điền + lỗi hệ thống trả lại — hiện ở "Vì sao ra kết quả này?" (như JSON Query của Cube
    # Playground), để người xem số thấy đúng phiếu AI ghi trước khi hệ thống dịch.
    slips: list[dict] = []

    def logged(out):
        if out:
            out[1].setdefault("view_name", v.name)
            out[1]["slip_trace"] = slips
        return out

    for attempt in range(2):
        sel = await llm.ainvoke(messages)
        options = [o.strip() for o in (sel.clarification_options or []) if o and o.strip()]
        if (sel.clarification or "").strip() and len(options) >= 2:
            logger.info("[ViewPlanner] hỏi lại: %s | lựa chọn: %s", sel.clarification, options)
            slips.append({"slip": _slip_dump(sel), "errors": []})
            return logged(([], {"tables": [], "metric": None, "values": [], "invalid_values": [], "rule": None,
                                "rule_mode": None, "bridges": [], "reason": sel.reason, "warnings": [],
                                "planner": "view", "view_name": v.name, "clarification": sel.clarification.strip(),
                                "clarification_options": options[:4]}))
        measures = list(getattr(sel, "measures", None) or [])
        if (getattr(sel, "date_range", None) or getattr(sel, "granularity", None)) \
                and not getattr(sel, "time_dimension", None) and _default_time(d, v):
            # Có mốc ngày nhưng AI không chọn cột ngày: dùng cột thời gian chính đã khai (agg_time_dimension của dbt)
            sel.time_dimension = _default_time(d, v)
            logger.info("[ViewPlanner] mốc ngày không ghi cột — dùng cột thời gian chính %s", sel.time_dimension)
        # Điều kiện trên cột ngày phải ở time_dimension + date_range (_time_errors báo lại AI) — không kiểm như điều kiện
        # thường ở đây.
        date_members = set(_date_dims(d, v))
        plain_filters = [f for f in sel.filters if v.member_of.get(f.member, f.member) not in date_members]
        chk = _check_values(d, v, [f for f in plain_filters if f.op in ("=", "contains")], measures,
                            getattr(sel, "segment", None), getattr(sel, "segment_mode", None), texts)
        comparisons, cmp_errors = _check_comparisons(d, v, [f for f in plain_filters if f.op not in ("=", "contains")],
                                                     texts)
        members = [(*v.dim(m), "chia nhóm") for m in sel.dimensions if v.dim(m)]
        members += [(x["table"], x["column"], "lọc") for x in chk.values + comparisons]
        reach = _reach_errors(d, [m for m in measures if m in v.measures], members, v)
        # Mâu thuẫn với định nghĩa đã khai + (nếu bật) căn cứ của phiếu (agents/plan_evidence.py) — kiểm trên siêu dữ liệu.
        ev = pe.check_evidence(d, v, voc, sel, texts) if voc else None
        grouped = [v.dim(m) for m in sel.dimensions if v.dim(m)]
        seg = getattr(sel, "segment", None)
        conflicts = [e for m in measures if m in v.measures
                     for e in pe.model_conflicts(d, m, chk.values + comparisons, grouped, seg)]
        calc_errors = _calc_errors(v, sel, texts)
        time_errors = _time_errors(d, v, sel, texts, check_question=voc is not None)
        shape_errors = _shape_errors(v, sel, voc, ev.outside if ev else [])
        errors = (chk.errors + cmp_errors + reach + (ev.errors if ev else []) + conflicts + calc_errors + time_errors
                  + shape_errors)
        slips.append({"slip": _slip_dump(sel), "errors": list(errors)})
        if not errors:
            break
        logger.warning("[ViewPlanner] phiếu lần %d sai với dữ liệu: %s", attempt + 1, errors)
        messages += [AIMessage(content=sel.model_dump_json()),
                     HumanMessage(content="Phiếu trên sai:\n" + "\n".join(f"- {e}" for e in errors)
                                          + "\nHãy lập lại phiếu. Nếu câu hỏi thực sự hỏi một giá trị không có trong dữ "
                                            "liệu (một mốc / một nhóm chưa có) thì giữ nguyên giá trị đó.")]

    if errors:
        # Sau lượt sửa phiếu vẫn còn lỗi: code KHÔNG tự thêm / đổi điều kiện thay AI (như Looker / Cube — muốn AI làm đúng
        # loại câu này thì thêm câu mẫu đã duyệt). Phần sai đã bị loại khỏi phiếu (điều kiện không có trong câu hỏi, con
        # số câu hỏi không nêu, cụm thời gian không dịch được…); mọi lỗi còn lại ghi vào "Cần lưu ý" của câu trả lời.
        if conflicts:
            chk.notes = list(chk.notes) + [f"Chỉ tiêu mâu thuẫn với điều kiện: {e}" for e in conflicts]
        chk.notes = list(chk.notes) + [f"Phiếu chưa đúng sau lượt sửa: {e}" for e in chk.errors + cmp_errors + reach
                                       + time_errors]
        on_date = [f for f in sel.filters if v.member_of.get(f.member, f.member) in date_members]
        if on_date and not getattr(sel, "time_dimension", None):
            # AI vẫn ghi điều kiện ngày vào filters: dùng cột + cụm chữ của điều kiện đó làm khoảng ngày (vẫn là cụm AI
            # ghi, code chỉ dịch) và ghi rõ.
            sel.time_dimension, sel.date_range = on_date[0].member, on_date[0].phrase
            chk.notes.append(f'Điều kiện ngày "{on_date[0].phrase}" được dịch thành khoảng ngày trên {on_date[0].member}.')

    # Kết quả kiểm căn cứ sau lượt sửa (agents/plan_evidence.py):
    #  - cụm của chỉ tiêu vẫn không ăn khớp chỉ tiêu nào ("mức lương" → điểm trúng tuyển): view không có thông tin đó;
    #  - quy tắc / xếp hạng / phép tính không có cụm chữ nào của câu hỏi: AI tự thêm — bỏ.
    if ev and ev.unsupported_measures:
        # View khác có thành phần ăn khớp thì lập lại phiếu ở view đó (như đổi Explore), không thì ngoài mô hình.
        other = pe.supported_in(d, [x for x in vs if x.name != v.name], ev.unsupported_measures)
        if other and not force_view:
            logger.info("[ViewPlanner] view %s không có %s — lập lại phiếu ở view %s", v.name, ev.unsupported_measures,
                        other.name)
            return await plan(user_query, d, original, previous, metric_cands, force_view=other.name,
                              use_examples=use_examples, previous_plan=None,
                              knowledge=knowledge)
        return logged(_unanswerable(vs, ", ".join(ev.unsupported_measures), sel.reason))
    if ev and ev.errors:
        # Sau lượt sửa phiếu vẫn còn chỗ thiếu căn cứ: giữ phiếu nhưng ghi rõ vào phần "Cần lưu ý" của câu trả lời.
        chk.notes = list(chk.notes) + [f"Phiếu chưa có đủ căn cứ: {e}" for e in ev.errors
                                       if not e.startswith(("Phiếu có xếp hạng", "Phiếu có phép tính", "Quy tắc"))]
    if ev and ev.uncited_segment and chk.rule:
        logger.info("[ViewPlanner] bỏ quy tắc %s: không có cụm nào của câu hỏi làm căn cứ", chk.rule)
        chk.rule, chk.rule_mode = None, None
    if ev and ev.drop_order:
        sel.order, sel.top_n = None, None
    if ev and ev.drop_calc:
        sel.calc, sel.calc_of = None, None
    # Quy tắc trùng hẳn điều kiện "luôn lọc" của chỉ tiêu (so_sv_no_tin_chi luôn lọc tongSoTinChiNo > 0 + quy tắc nợ
    # tín chỉ): bỏ quy tắc — so trên định nghĩa, không trên chữ.
    if chk.rule and chk.metric and chk.rule_mode != "entity" and pe.rule_redundant(d, chk.metric, chk.rule):
        logger.info("[ViewPlanner] bỏ quy tắc %s: trùng điều kiện luôn lọc của chỉ tiêu %s", chk.rule, chk.metric)
        chk.rule, chk.rule_mode = None, None

    # "chứa": LLM chọn so khớp một phần (tên môn có chữ "mạng") — đánh dấu để bộ máy dùng phép chứa, không "=".
    contains = {(v.member_of.get(f.member, f.member), normalize(f.phrase)) for f in sel.filters if f.op == "contains"}
    chk.values = [{**x, "match": "contains"} if (f'{x["table"]}.{x["column"]}', normalize(x.get("phrase", ""))) in contains
                  else x for x in chk.values]

    outside = _really_outside(v, list(sel.not_in_view or []) + (ev.outside if ev else []), voc)
    if outside:
        # View khác có thành phần ăn khớp thì lập lại phiếu ở view đó (như đổi Explore), không thì ngoài mô hình.
        other = pe.supported_in(d, [x for x in vs if x.name != v.name], outside) if _text_checks() else None
        if other and not force_view:
            logger.info("[ViewPlanner] view %s không biểu diễn được %s — lập lại phiếu ở view %s", v.name, outside,
                        other.name)
            return await plan(user_query, d, original, previous, metric_cands, force_view=other.name,
                              use_examples=use_examples, previous_plan=None,
                              knowledge=knowledge)
        return logged(_unanswerable(vs, ", ".join(outside), sel.reason))
    if sel.not_in_view:
        logger.info("[ViewPlanner] LLM khai ngoài view %s nhưng view có — đã báo lại AI", sel.not_in_view)
    if _empty_slip(sel):
        # Sau lượt sửa phiếu vẫn trống (không chỉ tiêu, cột, quy tắc, cột ngày): không có gì để truy vấn — như Cube từ
        # chối truy vấn rỗng; người gọi trả lời "chưa trả lời được bằng các chủ đề hiện có".
        logger.info("[ViewPlanner] phiếu vẫn trống sau lượt sửa — không lập được phiếu")
        return None

    measures = list(getattr(sel, "measures", None) or [])
    metric = chk.metric
    # Câu mơ hồ giữa nhiều chỉ tiêu: như Looker / Cube, AI đọc mô tả các chỉ tiêu rồi tự chọn hoặc tự hỏi lại (ô
    # clarification của phiếu, xử lý ở đầu vòng lập phiếu) — code không phát hiện mơ hồ theo chữ, không đổi chỉ tiêu.
    # Phạm vi toàn bộ: AI ghi all_scope kèm cụm chữ của câu hỏi — cụm phải có trong câu hỏi, không thì bỏ qua.
    scope_all = None
    if getattr(sel, "all_scope", False):
        phrase = (getattr(sel, "all_scope_phrase", None) or "").strip()
        if phrase and (not _text_checks() or pe.in_question(phrase, texts)):
            scope_all = phrase
        else:
            logger.info("[ViewPlanner] bỏ all_scope: cụm %r không có trong câu hỏi", phrase)

    # Chỉ tiêu bổ sung: cùng bảng thì một câu; khác bảng (trong cùng view) thì bộ máy gom riêng từng bảng rồi ghép theo
    # cột chia nhóm. Điều kiện trùng cột chỉ tiêu tỉ lệ đã tính: đã trả lại AI sửa ở vòng lập phiếu
    # (plan_evidence.model_conflicts); sau lượt sửa vẫn còn thì bỏ điều kiện và GHI RÕ vào "Cần lưu ý" (không lặng lẽ).
    extras = []
    if metric:
        extras = [m for m in dict.fromkeys(measures[1:]) if m != metric and d.metric(m)]
        for m in [metric] + extras:
            mt, md = d.metric(m)
            if md.get("aggregation") in ("RAW", "DERIVED") and md.get("expr"):
                in_expr = {c.name for c in mt.columns if re.search(rf"\b{re.escape(c.name)}\b", md["expr"])}
                drop = [x for x in chk.values if x["table"] == mt.name and x["column"] in in_expr]
                if drop:
                    logger.info("[ViewPlanner] chỉ tiêu tỉ lệ %s đã tính %s — bỏ điều kiện trùng cột", m, sorted(in_expr))
                    chk.values = [x for x in chk.values if x not in drop]
                    chk.notes = list(chk.notes) + [
                        f'Bỏ điều kiện "{x.get("phrase", "")}": chỉ tiêu {md.get("label") or m} đã tính trên cột này.'
                        for x in drop]

    dims = [v.dim(m) for m in sel.dimensions if v.dim(m)]
    dims = [{"table": t, "column": c} for t, c in dict.fromkeys(dims)]
    comparisons, dims, date_spec = _apply_date(
        d, v.member_of.get(getattr(sel, "time_dimension", None) or "", getattr(sel, "time_dimension", None)),
        getattr(sel, "date_range", None), getattr(sel, "granularity", None), texts, comparisons, dims)

    # Không chỉ tiêu, không quy tắc → câu liệt kê (như truy vấn Cube chỉ có dimensions): các chiều là cột hiển thị.
    # Chia nhóm theo đúng cột chỉ tiêu luôn lọc, quy tắc chồng lên chỉ tiêu tỉ lệ… đã được kiểm ở vòng lập phiếu
    # (plan_evidence.model_conflicts) và trả về AI sửa — code không tự đổi chỉ tiêu.
    listing = not metric and not chk.rule
    group_by = [] if listing else dims
    columns = dims if listing else []
    # Xếp hạng: phiếu phải kèm cụm chữ của câu hỏi (rank_phrase) — không có thì đã bị bỏ ở bước kiểm căn cứ.
    order = sel.order if metric else None
    top_n = sel.top_n if metric and sel.top_n and sel.top_n > 0 else None
    if top_n and not order:
        order = "desc"

    # Phép tính thiếu thông tin (tỉ trọng của một nhóm mà không ghi calc_of, so kỳ mà không ghi kỳ) đã trả lại AI sửa ở
    # vòng lập phiếu (_calc_errors); sau lượt sửa vẫn thiếu thì bỏ phép tính và ghi rõ — code không tự đoán.
    if getattr(sel, "calc", None) and _calc_errors(v, sel, texts):
        logger.info("[ViewPlanner] bỏ phép tính %s: phiếu vẫn thiếu thông tin sau lượt sửa", sel.calc)
        chk.notes = list(chk.notes) + [f"Bỏ phép tính {sel.calc}: {e}" for e in _calc_errors(v, sel, texts)]
        sel.calc, sel.calc_of = None, None
    calc = None
    if metric and getattr(sel, "calc", None):
        calc = {"type": sel.calc, "of": dict(zip(("table", "column"), v.dim(sel.calc_of)))
                if sel.calc == "percent_of_total" and getattr(sel, "calc_of", None) and v.dim(sel.calc_of) else None}
    # Cụm thời gian AI ghi: chỉ giữ cụm dịch được và (trừ kỳ ghi thêm cho phép so) có trong câu hỏi — cụm sai đã được trả
    # lại AI ở vòng lập phiếu và ghi "Cần lưu ý".
    compare = bool(calc and calc.get("type") == "change_vs_previous")
    periods = [p for p in (getattr(sel, "period_range", None) or [])
               if timeframe.find_phrases([p]) and (compare or not _text_checks() or pe.in_question(p, texts))]
    out = _finish_plan(d, v, how, metric, extras, chk, comparisons, dims, group_by, columns, order, top_n, texts,
                       metric_cands, sel.reason, calc, date_spec, scope_all, periods, getattr(sel, "period_by", None))
    if follow:
        out[1]["follow_up"] = True
    used = [r.get("tu_khoa") for r in (knowledge or [])[:5] if (r.get("dinh_nghia_sql_logic") or "").strip()]
    if used:
        out[1]["knowledge_used"] = used
    return logged(out)


def _all_views(d: Dictionary) -> list[View]:
    """Mọi chủ đề, không tính quyền người hỏi (chỉ để biết có chủ đề hay không)."""
    with access.acting_as(None):
        return list_views(d)


def _slip_dump(sel) -> dict:
    """Phiếu AI điền, bỏ các ô trống — đúng thứ tự ô của mẫu phiếu."""
    return {k: x for k, x in sel.model_dump().items() if x not in (None, [], "", False)}


def _empty_slip(sel) -> bool:
    return not (getattr(sel, "measures", None) or sel.dimensions or getattr(sel, "segment", None)
                or getattr(sel, "time_dimension", None))


def _shape_errors(v: View, sel, voc, ev_outside: list[str]) -> list[str]:
    """Phiếu phải có thứ để truy vấn, và lời AI "không có trong view" phải đúng — kiểm theo phiếu + mô hình, sai thì trả
    lại AI (như Cube báo truy vấn rỗng / trường không có), không để phiếu trống đi tiếp:
      - cụm AI khai ngoài view mà một thành phần của view ăn khớp (đo như bộ kiểm căn cứ) → báo tên thành phần đó;
      - phiếu trống mà câu hỏi không thật sự nằm ngoài view → báo phiếu trống."""
    out = []
    claimed = [p for p in list(getattr(sel, "not_in_view", None) or []) + list(ev_outside or []) if (p or "").strip()]
    really = _really_outside(v, claimed, voc)
    if voc is not None:
        for p in dict.fromkeys(x for x in claimed if x not in really and not timeframe.find_phrases([x])):
            score = {m: voc.coverage(m, p, strong_only=True) for m in voc.kind if voc.supports(m, p)
                     and voc.coverage(m, p) > 0}
            if score:
                top = max(score.values())
                order = {"measure": 0, "segment": 1, "dimension": 2}
                best = sorted((m for m in score if score[m] == top), key=lambda m: order.get(voc.kind.get(m), 3))[:3]
                names = "; ".join(f'{v.ref(m) if voc.kind.get(m) == "dimension" else m} "{voc.labels.get(m, m)}"'
                                  for m in best)
                out.append(f'Cụm "{p}" CÓ trong view — thành phần ăn khớp (theo tên / cách gọi / giá trị / mô tả đã khai): '
                           f'{names}. Dùng thành phần đúng nghĩa câu hỏi; chỉ ghi not_in_view khi view thật sự không có.')
    if _empty_slip(sel) and not really:
        out.append("Phiếu trống: chưa có chỉ tiêu (measures), cột (dimensions) hay quy tắc (segment) nào. Câu hỏi hỏi con "
                   "số thì chọn chỉ tiêu đo đúng thứ được hỏi; câu liệt kê thì chọn các cột cần hiển thị.")
    return out


def _calc_errors(v: View, sel, texts: list[str]) -> list[str]:
    """Phép tính trên phiếu phải đủ thông tin để bộ máy tính, kiểm theo phiếu — sai thì trả lại AI (không tự đoán):
      - tỉ trọng của MỘT nhóm (không chia nhóm) phải ghi calc_of = thành phần của điều kiện lọc nhóm đó;
      - so với kỳ trước phải có ít nhất hai kỳ (trong period_range), hoặc chia nhóm theo một cột."""
    calc = getattr(sel, "calc", None)
    out = []
    if calc == "percent_of_total" and not sel.dimensions:
        if not getattr(sel, "calc_of", None) or not v.dim(sel.calc_of):
            out.append("Phép tính percent_of_total cho một nhóm (không chia nhóm) phải ghi calc_of = thành phần của "
                       "điều kiện lọc nhóm đó. Hỏi tỉ trọng theo từng nhóm thì ghi cột chia nhóm vào dimensions.")
    if calc == "change_vs_previous" and not sel.dimensions and not getattr(sel, "period_by", None):
        periods = [p for p in getattr(sel, "period_range", None) or [] if timeframe.find_phrases([p])]
        if len({m for _, m in timeframe.find_phrases(periods)}) < 2:
            out.append("Phép tính change_vs_previous cần các kỳ được so: ghi period_range (ví dụ 'năm nay' và 'năm "
                       "trước', hoặc 'kỳ này' và 'kỳ trước').")
    return out


def _time_errors(d: Dictionary, v: View, sel, texts: list[str], check_question: bool) -> list[str]:
    """Phần thời gian của phiếu phải dịch được — kiểm theo phiếu, sai thì trả lại AI (như Cube báo dateRange sai):
      - mỗi cụm period_range phải là cụm thời gian theo lịch hiểu được, và có trong câu hỏi (trừ kỳ hiện tại AI ghi thêm
        cho phép so "so với năm trước");
      - cột ngày (time_dimension) phải kèm date_range dịch được hoặc granularity;
      - điều kiện trên cột ngày ghi ở time_dimension + date_range, không ghi ở filters;
      - (khi bật kiểm căn cứ) câu hỏi có cụm thời gian theo lịch mà phiếu không ghi."""
    out = []
    periods = list(getattr(sel, "period_range", None) or [])
    compare = getattr(sel, "calc", None) == "change_vs_previous"
    for p in periods:
        if not timeframe.find_phrases([p]):
            out.append(f'Cụm thời gian "{p}" trong period_range không phải cụm theo lịch kỳ / năm hiểu được (ví dụ "năm '
                       f'nay", "kỳ trước", "3 năm gần đây", "từ 2022 đến 2024"). Mốc có số gắn với một cột thì ghi vào '
                       f'filters.')
        elif not compare and _text_checks() and not pe.in_question(p, texts):
            out.append(f'Cụm thời gian "{p}" không có trong câu hỏi — chỉ ghi thời gian câu hỏi nói tới.')
    td = getattr(sel, "time_dimension", None)
    if not td and (getattr(sel, "date_range", None) or getattr(sel, "granularity", None)):
        out.append("Có date_range / granularity nhưng chưa chọn time_dimension (cột ngày) — chọn cột ngày câu hỏi nói tới "
                   "(đọc mô tả để chọn đúng cột).")
    if td:
        rng = getattr(sel, "date_range", None)
        if rng and not timeframe.parse_date_range(rng):
            out.append(f'date_range "{rng}" không dịch được thành khoảng ngày — chép nguyên cụm thời gian của câu hỏi '
                       f'(ví dụ "quý này", "tháng 3/2025", "từ 01/09/2024 đến nay", "năm 2024").')
        if not rng and not getattr(sel, "granularity", None):
            out.append(f"Có time_dimension {td} nhưng không có date_range hay granularity.")
    date_members = set(_date_dims(d, v))
    for f in getattr(sel, "filters", None) or []:
        if v.member_of.get(f.member, f.member) in date_members:
            out.append(f'Điều kiện "{f.phrase}" trên cột ngày {f.member}: ghi vào time_dimension + date_range (chép '
                       f'nguyên cụm thời gian), không ghi vào filters.')
    if check_question and d.calendar is not None:
        said = {m for _, m in timeframe.find_phrases(periods)}
        missed = [ph for ph, m in timeframe.find_phrases(texts) if m not in said]
        if missed and not td:
            out.append(f'Câu hỏi có cụm thời gian theo lịch {", ".join(repr(x) for x in missed)} mà phiếu chưa ghi vào '
                       f'period_range.')
        if timeframe.group_by_period(texts) and not getattr(sel, "period_by", None) and not sel.dimensions:
            out.append("Câu hỏi hỏi theo từng năm / từng kỳ mà phiếu chưa ghi period_by.")
    return out


def _finish_plan(d: Dictionary, v: View, how: str, metric: str | None, extras: list[str], chk, comparisons: list[dict],
                 dims: list[dict], group_by: list[dict], columns: list[dict], order: str | None, top_n: int | None,
                 texts: list[str], metric_cands: list[str] | None, reason: str,
                 calc: dict | None = None, date_spec: dict | None = None,
                 scope_all: str | None = None, periods: list[str] | None = None,
                 period_by: str | None = None) -> tuple[list[str], dict]:
    """Phần chung sau khi có phiếu (do AI điền hoặc câu mẫu đã duyệt): thời gian theo lịch, mặc định của chủ đề, bảng
    cầu nối, rồi ra semantic_plan đúng dạng luồng cũ — bộ máy truy vấn, giải thích, câu trả lời dùng nguyên."""
    tables = []
    for t in [d.metric(m)[0].name for m in ([metric] + extras if metric else [])] \
            + [x["table"] for x in chk.values + chk.rejected + comparisons] \
            + [g["table"] for g in dims] + (d.rule_tables(d.rule(chk.rule)) if chk.rule and d.rule(chk.rule) else []):
        if t not in tables:
            tables.append(t)
    if not tables:
        tables = [v.base_tables[0]] if v.base_tables else v.tables[:1]
    chk.tables = tables

    # Phép so LLM ghi cho cụm thời gian ("từ 2022 đến 2024" → >= 2022, <= 2024) trùng việc của code dịch thời gian — bỏ.
    # Thời gian theo lịch: CHỈ dịch các cụm AI ghi trong phiếu (period_range / period_by — như dateRange / granularity
    # của Cube), không dò câu hỏi. Phép so AI ghi trùng chính cụm thời gian đó là ghi hai lần — giữ bản theo lịch.
    periods = list(periods or [])
    time_words = [p for p, _ in timeframe.find_phrases(periods)]
    if time_words:
        kept = [c for c in comparisons if c.get("source") == "time"
                or not any(w in normalize(c["phrase"]) or normalize(c["phrase"]) in w for w in time_words)]
        if len(kept) != len(comparisons):
            logger.info("[ViewPlanner] bỏ phép so trùng cụm thời gian: %s", [c["phrase"] for c in comparisons if c not in kept])
            comparisons = kept
    time_texts = periods + ({"year": ["theo từng năm"], "semester": ["theo từng học kỳ"]}.get(period_by or "", []))
    if date_spec:
        # đã áp khoảng ngày trên cột ngày — không dịch thêm theo học kỳ / năm học ("năm nay" không thành khoá 2025)
        time_note = date_spec.get("label")
        if date_spec["member"].split(".")[0] not in tables:
            tables = tables + [date_spec["member"].split(".")[0]]
    else:
        tables, group_by, time_note = sa._apply_timeframe(d, chk, metric, tables, group_by, time_texts,
                                                          drop_guesses=False)
    # Phiếu theo thành phần của view (dạng câu mẫu lưu): sau khi code bỏ điều kiện thời gian AI tự đoán, trước khi thêm
    # mặc định của chủ đề; điều kiện thời gian / mặc định do code thêm (source time / default) không ghi vào phiếu.
    vq = {"measures": [metric] + extras if metric else [],
          "dimensions": [f'{g["table"]}.{g["column"]}' for g in dims if not g.get("grain")],
          "filters": [{"member": f'{x["table"]}.{x["column"]}', "op": "contains" if x.get("match") == "contains" else "=",
                       "value": x["value"], "phrase": x.get("phrase", "")}
                      for x in chk.values if x.get("source") not in ("default", "time")]
                     + [{"member": f'{x["table"]}.{x["column"]}', "op": "!=" if x["op"] in ("!=", "NOT IN") else x["op"],
                         "value": x["value"], "phrase": x.get("phrase", "")} for x in comparisons
                        if x.get("source") != "time"],
          "segment": chk.rule, "segment_mode": chk.rule_mode, "order": order, "top_n": top_n,
          "calc": (calc or {}).get("type"),
          "calc_of": f'{calc["of"]["table"]}.{calc["of"]["column"]}' if calc and calc.get("of") else None,
          # khoảng ngày lưu dạng cụm chữ (không lưu ngày đã tính) — câu mẫu "quý này" luôn là quý hiện tại lúc hỏi
          "time_dimension": (date_spec or {}).get("member"), "date_range": (date_spec or {}).get("date_range"),
          "granularity": (date_spec or {}).get("granularity"),
          "all_scope_phrase": scope_all, "period_range": periods or None, "period_by": period_by}
    # Mặc định của chủ đề: nhả theo định nghĩa (chỉ tiêu miễn / phiếu đã nói về cột đó) hoặc theo all_scope AI ghi trong
    # phiếu — luồng chủ đề không so từ khoá trong câu hỏi (texts = []).
    subject, defaults, released = d.subject_defaults(
        {"metric": metric, "tables": tables, "values": chk.values + comparisons, "invalid_values": chk.rejected,
         "rule": chk.rule, "group_by": group_by, "scope_all": scope_all}, [])
    for note in released:
        logger.info("[ViewPlanner] bỏ điều kiện mặc định: %s", note)
    if defaults:
        logger.info("[ViewPlanner] thêm điều kiện mặc định của chủ đề \"%s\": %s", subject["label"],
                    ", ".join(f'{x["table"]}.{x["column"]} = {x["value"]!r}' for x in defaults))
        chk.values = chk.values + defaults
        tables += [x["table"] for x in defaults if x["table"] not in tables]
    bridges = d.bridge(tables)
    tables += bridges

    result = {"tables": tables, "metric": metric, "values": chk.values, "invalid_values": chk.rejected,
              "rule": chk.rule, "rule_mode": chk.rule_mode, "group_by": group_by, "order": order, "top_n": top_n,
              "metric_candidates": metric_cands, "subject": subject["label"] if subject else None,
              "subject_released": released, "time_note": time_note,
              "release_word": scope_all,
              "planner": "view", "view_name": v.name, "view_label": v.label, "view": v.tables, "view_pick": how,
              "bridges": bridges, "reason": reason, "warnings": chk.errors + chk.notes, "view_query": vq}
    if extras:
        result["metrics"] = [metric] + extras
    if columns:
        result["columns"] = columns
    if comparisons:
        result["comparisons"] = comparisons
    if calc:
        result["calc"] = calc
    logger.info("[ViewPlanner] phiếu: chỉ tiêu %s | lọc %s | chia nhóm %s | cột %s | quy tắc %s",
                [metric] + extras if metric else None,
                [f'{x["table"]}.{x["column"]}={x["value"]!r}' for x in chk.values]
                + [f'{x["table"]}.{x["column"]}{x["op"]}{x["value"]!r}' for x in comparisons],
                [f'{g["table"]}.{g["column"]}' for g in group_by], [f'{g["table"]}.{g["column"]}' for g in columns],
                chk.rule)
    return tables, result


def _render_now(d: Dictionary) -> str:
    """Hôm nay và kỳ hiện tại của dữ liệu — ngữ cảnh ngày hiện tại như các hệ thống hỏi đáp vẫn đưa cho mô hình, để
    mô hình không lấy "năm nay" theo trí nhớ huấn luyện của nó. Thời gian tương đối vẫn do hệ thống dịch từ
    period_range / date_range (lịch học kỳ, hôm nay); dòng này chỉ là ngữ cảnh."""
    from semantic.timeframe import local_now
    line = f"HÔM NAY: {local_now():%d/%m/%Y}"
    cal = getattr(d, "calendar", None)
    if cal is not None and cal.current is not None:
        line += f" · kỳ hiện tại: {cal.current.label}"
        if cal.data_current is not None and cal.data_current.code != cal.current.code:
            line += f" · dữ liệu hiện có đến: {cal.data_current.label}"
    return line


_NAME_MIN = 6          # tên quá ngắn ("An", "Toán") dễ khớp nhầm vào câu hỏi
_NAME_MAX_HITS = 5     # một cột khớp quá nhiều giá trị khác nhau → cụm quá chung, bỏ cả cột


def _name_columns(d: Dictionary, v: View) -> list[tuple[str, str]]:
    """Cột tên (vai trò "Tên hiển thị") của view mà gợi ý giá trị chưa nạp sẵn — họ tên sinh viên, tên lớp, tên môn…
    (chỉ mục tên của Dictionary bỏ bảng lớn và cột thông tin cá nhân; danh sách giá trị cố định thì đã có sẵn)."""
    from semantic.dictionary import PII_PROTECTION
    out = []
    for m in v.dimensions:
        t, _, c = m.partition(".")
        col = d.tables[t].column(c) if t in d.tables else None
        if col is None or col.semantic_role != "label" or col.is_enum or (col.is_pii and PII_PROTECTION):
            continue
        out.append((t, c))
    return out


async def _lookup_names(d: Dictionary, v: View, texts: list[str]) -> list[tuple[str, str, str, int]]:
    """Tên trong câu hỏi có thật trong cột tên không — như Cortex Search gắn vào cột có quá nhiều giá trị: tra NGƯỢC (giá
    trị nào của cột nằm trọn trong câu hỏi), khớp cả từ. Trả [(bảng, cột, giá trị, số dòng)]. Chỉ là ngữ cảnh cho AI;
    lỗi / quá 3 giây thì bỏ qua."""
    import asyncio
    from utils import dictionary_queries as dq

    if access.current() is not None:
        # tra thẳng bảng, ngoài bộ máy — với người bị giới hạn sẽ lộ "có người tên X" ở phạm vi họ không được xem
        return []
    question = " ".join(t for t in texts if t)[:500]
    words = f" {' '.join(re.findall(r'\w+', normalize(question)))} "
    cols = _name_columns(d, v)
    if not cols or len(words.strip()) < _NAME_MIN:
        return []

    async def one(t: str, c: str) -> list[tuple[str, str, str, int]]:
        try:
            ti, ci = dq.ident(d.domain, t), dq.ident(d.domain, c)
        except dq.QueryError:
            return []
        if dq.is_clickhouse(d.domain):
            val, length = f"toString({ci})", f"lengthUTF8(toString({ci}))"
            cond = f"positionCaseInsensitiveUTF8(:q, {val}) > 0"
        else:
            val, length = f"CAST({ci} AS TEXT)", f"length(CAST({ci} AS TEXT))"
            cond = f"position(lower({val}) in lower(:q)) > 0"
        sql = (f"SELECT {val} AS v, count(*) AS n FROM {ti} WHERE {ci} IS NOT NULL AND {length} >= {_NAME_MIN} "
               f"AND {cond} GROUP BY v ORDER BY max({length}) DESC LIMIT {_NAME_MAX_HITS + 1}")
        hits = []
        for value, n in await dq.run(d.domain, sql, {"q": question}):
            s = str(value).strip()
            toks = re.findall(r"\w+", normalize(s))
            if len(toks) < 2 and not any(ch.isdigit() for ch in s):
                continue  # một chữ không số (tên môn "Toán") — quá dễ trùng chữ thường của câu hỏi
            if f" {' '.join(toks)} " not in words:
                continue  # khớp nửa chữ ("An" trong "Anh") — bỏ
            hits.append((t, c, s, int(n)))
        return hits if len(hits) <= _NAME_MAX_HITS else []

    try:
        found = await asyncio.wait_for(asyncio.gather(*(one(t, c) for t, c in cols)), timeout=3)
    except Exception as exc:
        logger.warning("[ViewPlanner] tra tên trong cột tên lỗi / quá lâu — bỏ qua: %s", exc)
        return []
    out: list[tuple[str, str, str, int]] = []
    for h in sorted((h for hs in found for h in hs), key=lambda h: -len(h[2])):
        key = normalize(h[2])
        if not any(key in normalize(o[2]) for o in out):   # "Văn An" nằm trong "Nguyễn Văn An" đã có → bỏ
            out.append(h)
    if out:
        logger.info("[ViewPlanner] tên khớp trong dữ liệu: %s", [(f"{t}.{c}", n) for t, c, _, n in out])
    return out


def _render_value_hints(d: Dictionary, v: View, texts: list[str],
                        names: list[tuple[str, str, str, int]] | None = None) -> str:
    """Giá trị câu hỏi nhắc tới — như Cortex Analyst tìm giá trị mẫu / từ đồng nghĩa (Cortex Search) rồi đưa vào ngữ cảnh:
    cụm của câu hỏi khớp giá trị hoặc cách gọi ĐÃ KHAI trên Semantic Layer (Dictionary.scan), ghi kèm thành phần của view
    và giá trị thật; cộng tên tra được trong cột tên (`names`, _lookup_names). Chỉ là ngữ cảnh đặt cạnh câu hỏi để AI không
    bỏ sót — AI vẫn tự quyết dùng hay không; code không thêm điều kiện nào."""
    seen, lines = set(), []
    for text in texts:
        for h in d.scan(text):
            key = normalize(h.phrase)
            if key in seen:
                continue
            opts = []
            for t, c, codes in h.targets:
                same = d.equivalent_columns(t, c)
                members = sorted((m for m in v.dimensions if tuple(m.split(".", 1)) in same),
                                 key=lambda m: m != f"{t}.{c}")  # đúng cột đã khai đứng trước
                if members:
                    val = repr(codes[0]) if len(codes) == 1 else "[" + ", ".join(map(repr, codes)) + "]"
                    opts.append(f"{' hoặc '.join(v.ref(m) for m in members[:2])} = {val}")
            if opts:
                seen.add(key)
                kind = "cách gọi đã khai" if h.explicit else "giá trị trong dữ liệu"
                lines.append(f'- "{h.phrase}" ({kind}) → ' + "; ".join(opts[:3]))
    for t, c, value, n in names or []:
        key = normalize(value)
        if any(key in s or s in key for s in seen):
            continue   # đã có gợi ý cho cụm này (cách gọi / giá trị đã nạp sẵn)
        seen.add(key)
        lines.append(f'- "{value}" (tên có trong dữ liệu, {n} dòng) → {v.ref(f"{t}.{c}")} = {value!r}')
    if not lines:
        return ""
    return ("\n\nGIÁ TRỊ CÂU HỎI NHẮC TỚI (hệ thống tìm theo giá trị / cách gọi đã khai của view — tham khảo; cụm nào đúng "
            "là điều kiện của câu hỏi thì ghi vào filters với đúng thành phần và giá trị này; cụm đã nằm trong định nghĩa "
            "chỉ tiêu hay trùng nghĩa khác của câu thì bỏ qua):\n" + "\n".join(lines))


def _render_knowledge(rules: list[dict] | None, k: int = 5, limit: int = 700) -> str:
    """Quy định nghiệp vụ (trang Quy định nghiệp vụ › Quy định chữ) liên quan câu hỏi — node knowledge tìm trước khi lập
    phiếu. Như agent instructions / glossary của Looker: đưa vào lúc AI lập truy vấn để hiểu đúng nghĩa nghiệp vụ."""
    rules = [r for r in rules or [] if (r.get("dinh_nghia_sql_logic") or "").strip()][:k]
    if not rules:
        return ""
    lines = ["\n\nQUY ĐỊNH NGHIỆP VỤ LIÊN QUAN (phòng nghiệp vụ soạn — đọc để hiểu đúng nghĩa câu hỏi; phiếu vẫn chỉ dùng "
             "thành phần của VIEW. Tên Bảng.cột trong quy định ứng với thành phần có ghi \"cột Bảng.cột\" ở trên. Quy "
             "định không liên quan câu hỏi thì bỏ qua):"]
    for r in rules:
        body = " ".join(str(r["dinh_nghia_sql_logic"]).split())
        lines.append(f'- [{r.get("tu_khoa") or "Quy định"}] {body[:limit]}{" …" if len(body) > limit else ""}')
    return "\n".join(lines)


def _render_examples(v: View, examples: list[dict], question: str, k: int = 6) -> str:
    """Câu hỏi mẫu đã duyệt của chủ đề, gần câu hỏi nhất trước (trùng từ), tối đa k câu — AI làm theo đúng cách lập phiếu."""
    if not examples:
        return ""
    import json

    q = set(normalize(question).split())
    ranked = sorted(examples, key=lambda e: -len(q & set(normalize(e["question"]).split())))[:k]
    lines = ["\n\nCÂU HỎI MẪU ĐÃ DUYỆT (phòng nghiệp vụ đã kiểm — câu hỏi cùng kiểu thì lập phiếu theo đúng cách này):"]
    for e in ranked:
        qv = {key: val for key, val in (e["query"] or {}).items() if val not in (None, [], "")}
        # phiếu lưu dạng "Bảng.cột" — in bằng tên thành phần AI đang thấy
        if qv.get("dimensions"):
            qv["dimensions"] = [v.ref(m) for m in qv["dimensions"]]
        if qv.get("filters"):
            qv["filters"] = [{**f, "member": v.ref(f.get("member", ""))} for f in qv["filters"]]
        lines.append(f"- {e['question']}\n  → {json.dumps(qv, ensure_ascii=False)}")
    return "\n".join(lines)


def plan_from_view_query(d: Dictionary, view_name: str, vq: dict, texts: list[str],
                         metric_cands: list[str] | None = None, how: str = "example") -> tuple[list[str], dict] | None:
    """Phiếu theo thành phần của view (câu mẫu đã duyệt / phiếu người duyệt sửa) → semantic_plan, không gọi AI. Thời gian
    tương đối trong câu hỏi vẫn do code dịch theo lịch lúc hỏi ("năm nay" luôn là năm nay), mặc định của chủ đề vẫn áp."""
    v = next((x for x in list_views(d) if x.name == view_name), None)
    if v is None:
        return None
    measures = [m for m in vq.get("measures") or [] if d.metric(m)]
    dims = []
    for m in vq.get("dimensions") or []:
        t, _, c = m.partition(".")
        if t in d.tables and d.tables[t].column(c) and {"table": t, "column": c} not in dims:
            dims.append({"table": t, "column": c})
    values, comparisons = [], []
    for f in vq.get("filters") or []:
        t, _, c = (f.get("member") or "").partition(".")
        if t not in d.tables or not d.tables[t].column(c):
            continue
        op, val = f.get("op") or "=", f.get("value")
        phrase = f.get("phrase") or (", ".join(map(str, val)) if isinstance(val, list) else str(val))
        if op in ("=", "contains"):
            item = {"phrase": phrase, "table": t, "column": c, "value": val}
            values.append({**item, "match": "contains"} if op == "contains" else item)
        else:
            many = isinstance(val, list) and len(val) > 1
            comparisons.append({"phrase": phrase, "table": t, "column": c,
                                "op": ("NOT IN" if many else "!=") if op == "!=" else op, "value": val})
    rule = vq.get("segment") if vq.get("segment") and d.rule(vq["segment"]) else None
    metric = measures[0] if measures else None
    chk = sa._Checked(tables=[], metric=metric, values=values, rejected=[], conflicts=[], errors=[], rule=rule,
                      rule_mode=(vq.get("segment_mode") or "count") if rule else None)
    comparisons, dims, date_spec = _apply_date(d, vq.get("time_dimension"), vq.get("date_range"), vq.get("granularity"),
                                               texts, comparisons, dims)
    listing = not metric and not rule
    calc = None
    if metric and vq.get("calc") in ("percent_of_total", "change_vs_previous"):
        of = (vq.get("calc_of") or "").partition(".")
        calc = {"type": vq["calc"], "of": {"table": of[0], "column": of[2]} if of[2] else None}
    return _finish_plan(d, v, how, metric, measures[1:], chk, comparisons, dims, [] if listing else dims,
                        dims if listing else [], vq.get("order") if metric else None,
                        vq.get("top_n") if metric else None, texts, metric_cands, "Theo phiếu đã duyệt.", calc,
                        date_spec, vq.get("all_scope_phrase"), vq.get("period_range") or [], vq.get("period_by"))


def _render_previous(v: View, vq: dict, previous: str) -> str:
    """Phiếu của câu trước (in bằng tên thành phần) — câu hiện tại nối tiếp: giữ phần không đổi, sửa phần câu hỏi nhắc."""
    import json

    qv = {key: val for key, val in (vq or {}).items() if val not in (None, [], "")}
    if qv.get("dimensions"):
        qv["dimensions"] = [v.ref(m) for m in qv["dimensions"]]
    if qv.get("filters"):
        qv["filters"] = [{**f, "member": v.ref(f.get("member", ""))} for f in qv["filters"]]
    said = f' ("{previous}")' if previous else ""
    return ("\n\nPHIẾU CỦA CÂU HỎI TRƯỚC" + said + ":\n" + json.dumps(qv, ensure_ascii=False)
            + "\nCâu hỏi hiện tại NỐI TIẾP câu trước: giữ nguyên các phần câu hỏi hiện tại không nói tới (chỉ tiêu, chia "
              "nhóm, điều kiện lọc), chỉ thay / thêm / bỏ đúng phần câu hỏi hiện tại nhắc tới. Câu hỏi đổi hẳn sang "
              "thứ khác thì lập phiếu mới.")
