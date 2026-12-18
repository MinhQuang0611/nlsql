"""
View cho chatbot — như view của Cube / explore của Looker.

Mỗi chủ đề (bảng subject_area) là một view: bảng chính + bảng đi kèm, và danh sách THÀNH PHẦN đưa ra cho AI:
  - dimensions: "Bảng.cột" dùng để lọc, chia nhóm, hiển thị;
  - measures:   chỉ tiêu (của bảng chính);
  - segments:   quy tắc nghiệp vụ có ngưỡng (điều kiện có tên).
AI chỉ chọn trong danh sách này (enum), không ghi tên bảng / cột / JOIN tự do — bộ máy truy vấn (semantic/engine.py)
dịch ra SQL. Chủ đề chưa khai thành phần thì tự gợi ý: cột đã mô tả của các bảng trong view, chỉ tiêu của bảng chính,
quy tắc mà mọi bảng của nó nằm trong view.

Tên thành phần (như member name của view Cube): AI không thấy tên cột thô ("KqhtHocKy.trinhDo" — từng bị hiểu nhầm là
trình độ đào tạo, thật ra là năm thứ mấy) mà thấy tên sinh từ tên tiếng Việt của bảng và trường
("ket_qua_hoc_tap_theo_hoc_ky.nam_hoc_cua_sinh_vien"); admin đổi được tên hiển thị từng trường (members["labels"]).
Phiếu lưu / bộ máy vẫn dùng "Bảng.cột" — chỉ prompt và khuôn đầu ra của AI dùng tên thành phần.
"""
from __future__ import annotations

import re
from dataclasses import dataclass, field

from semantic.dictionary import Dictionary, _sentence
from utils.text_norm import normalize

# Cột kỹ thuật không có nghĩa nghiệp vụ — bỏ khỏi gợi ý gọn (khoá kỹ thuật, dấu vết tạo / sửa / xoá, mã phân vùng…).
_TECH = re.compile(r"^(_?id|externalid|datapartitioncode|(created|updated|deleted)(at|by|byid|byusername|date|time)?|"
                   r"version|isdeleted|deleted)$", re.I)
_UNUSED = re.compile(r"không dùng|khoá kỹ thuật|khóa kỹ thuật|một giá trị cho mọi dòng", re.I)


def slug(text: str, limit: int = 40) -> str:
    s = re.sub(r"[^a-z0-9]+", "_", normalize(text or "")).strip("_")
    return s[:limit].rstrip("_") or "x"


@dataclass
class View:
    name: str
    label: str
    description: str | None
    base_tables: list[str]
    tables: list[str]                                   # bảng chính + bảng đi kèm, theo thứ tự khai
    dimensions: list[str] = field(default_factory=list)  # "Bảng.cột"
    measures: list[str] = field(default_factory=list)
    segments: list[str] = field(default_factory=list)
    declared: bool = False                               # True = admin đã khai thành phần; False = tự gợi ý
    labels: dict[str, str] = field(default_factory=dict)  # "Bảng.cột" → tên hiển thị admin đặt
    alias: dict[str, str] = field(default_factory=dict)   # "Bảng.cột" → tên thành phần AI thấy
    member_of: dict[str, str] = field(default_factory=dict)  # tên thành phần → "Bảng.cột"
    instructions: str | None = None                      # hướng dẫn cho AI do phòng nghiệp vụ soạn

    def dim(self, member: str) -> tuple[str, str] | None:
        """(bảng, cột) của một thành phần chiều — nhận cả tên thành phần lẫn "Bảng.cột"."""
        member = self.member_of.get(member, member)
        if member not in self.dimensions or "." not in member:
            return None
        t, c = member.split(".", 1)
        return t, c

    def ref(self, member: str) -> str:
        """Tên thành phần của "Bảng.cột" (để in câu mẫu cho AI); không có thì giữ nguyên."""
        return self.alias.get(member, member)


def member_label(d: Dictionary, v: "View", member: str) -> str:
    t, _, c = member.partition(".")
    col = d.tables[t].column(c) if t in d.tables else None
    return v.labels.get(member) or (col.display_name if col and col.display_name else c)


def _aliases(d: Dictionary, v: "View") -> None:
    """Tên thành phần: <tên bảng>.<tên trường> sinh từ tên tiếng Việt, không trùng trong view."""
    taken: set[str] = set()
    for m in v.dimensions:
        t, _, c = m.partition(".")
        dt = d.tables[t]
        base = f"{slug(dt.display_name or t, 32)}.{slug(member_label(d, v, m), 40)}"
        name, i = base, 2
        while name in taken:
            name, i = f"{base}_{i}", i + 1
        taken.add(name)
        v.alias[m], v.member_of[name] = name, m


def suggest_members(d: Dictionary, base_tables: list[str], tables: list[str]) -> dict:
    """Thành phần gợi ý khi chủ đề chưa khai tay."""
    all_tables = [t for t in base_tables + tables if t in d.tables]
    dims = [f"{t}.{c.name}" for t in all_tables for c in d.tables[t].columns if c.filled]
    measures = [m["name"] for t in base_tables if t in d.tables for m in d.tables[t].metrics
                if m.get("name") and m.get("expr")]
    inside = set(all_tables)
    segments = [r["name"] for r in d.rules if set(d.rule_tables(r)) <= inside]
    return {"dimensions": dims, "measures": measures, "segments": segments}


def compact_members(d: Dictionary, base_tables: list[str], tables: list[str]) -> dict:
    """Gợi ý GỌN (như người làm Cube chọn tay ~20–30 trường hay hỏi): bỏ cột kỹ thuật (ID, ngày tạo / sửa, người sửa,
    mã phân vùng…), cột mô tả là không dùng / khoá kỹ thuật, cột chưa mô tả, và cột khoá ngoại khi bảng nó trỏ tới đã
    nằm trong view (SinhVien.maNganh trùng nghĩa Nganh.ma — giữ cột của bảng gốc cho rõ). Admin xem rồi lưu mới có tác
    dụng."""
    out = suggest_members(d, base_tables, tables)
    keep, dropped = [], {}
    for m in out["dimensions"]:
        reason = drop_reason(d, base_tables, tables, m)
        if reason:
            dropped[m] = reason
        else:
            keep.append(m)
    # dropped: "Bảng.cột" → (loại, lý do) — giao diện hiện lý do từng trường để admin xác nhận
    return {**out, "dimensions": keep, "dropped": dropped}


def drop_reason(d: Dictionary, base_tables: list[str], tables: list[str], member: str) -> tuple[str, str] | None:
    """Lý do một trường THỪA với AI, tính từ khai báo (không đoán): cột kỹ thuật, mô tả ghi không dùng, khoá ngoại trùng
    nghĩa với cột của bảng nó trỏ tới (bảng đó đã nằm trong chủ đề). None = không thừa. Cột mã / tên của chính bảng luôn
    giữ — cần để tra một đối tượng và để hiện tên khi chia nhóm."""
    t, _, c = member.partition(".")
    col = d.tables[t].column(c) if t in d.tables else None
    if col is None or c in set(d.entity_columns(t)):
        return None
    if _TECH.match(c):
        return "technical", "cột kỹ thuật"
    if _UNUSED.search(col.description or ""):
        return "unused", "mô tả ghi là không dùng"
    inside = set(base_tables + tables)
    target = next((r for r in d.relationships if (r.from_table, r.from_column) == (t, c) and r.to_table in inside
                   and r.from_table != r.to_table), None)
    if target:
        label = d.tables[target.to_table].display_name or target.to_table
        return "duplicate", f"trùng {label} · {target.to_column}"
    return None


# Độ nặng của chủ đề: số trường AI phải đọc mỗi lần lập phiếu. Như Looker khuyên Explore chỉ để trường hay hỏi — quá nhiều
# trường thì model dễ bỏ sót, chậm và tốn token. Ngưỡng là gợi ý cho người khai, không chặn gì.
WEIGHT_GOOD = 50
WEIGHT_HEAVY = 80


def weight(d: Dictionary, v: "View") -> dict:
    from semantic.dictionary import estimate_tokens

    text = render_view(d, v)
    n = len(v.dimensions)
    return {"dimensions": n, "measures": len(v.measures), "segments": len(v.segments), "chars": len(text),
            "tokens": estimate_tokens(text), "good": WEIGHT_GOOD, "heavy": WEIGHT_HEAVY,
            "level": "good" if n <= WEIGHT_GOOD else "heavy" if n <= WEIGHT_HEAVY else "too_heavy"}


def effective_members(d: Dictionary, subject: dict) -> tuple[dict, bool]:
    """(thành phần đang dùng, đã khai tay?). Thành phần khai tay trỏ tới cột / chỉ tiêu / quy tắc đã bị xoá thì bỏ."""
    base, tables = subject.get("base_tables") or [], subject.get("tables") or []
    raw = subject.get("members")
    if not raw:
        return suggest_members(d, base, tables), False
    inside = set(base + tables)
    dims = []
    for m in raw.get("dimensions") or []:
        t, _, c = m.partition(".")
        if t in inside and t in d.tables and d.tables[t].column(c):
            dims.append(m)
    # Khai tay được cả chỉ tiêu của bảng đi kèm (như view Cube gồm measure của nhiều cube): bộ máy gom riêng từng bảng
    # rồi ghép theo cột chia nhóm nên không nhân dòng. Tự gợi ý thì chỉ lấy chỉ tiêu bảng chính cho view gọn.
    measures = [m for m in raw.get("measures") or [] if d.metric(m) and d.metric(m)[0].name in inside]
    segments = [s for s in raw.get("segments") or [] if d.rule(s)]
    labels = {k: str(val).strip() for k, val in (raw.get("labels") or {}).items() if k in dims and str(val).strip()}
    return {"dimensions": dims, "measures": measures, "segments": segments, "labels": labels}, True


def views(d: Dictionary) -> list[View]:
    """View của từng chủ đề, theo quyền của người hỏi hiện tại (semantic/access.py — member_level của Cube): chủ đề người
    hỏi không được vào thì không có, thành phần bị ẩn thì bị bỏ — AI và trang Khám phá không thấy chúng."""
    from semantic import access

    out = []
    for s in d.subjects or []:
        members, declared = effective_members(d, s)
        members = access.visible(s, members)
        if members is None:
            continue
        tables = [t for t in (s.get("base_tables") or []) + (s.get("tables") or []) if t in d.tables]
        if not tables:
            continue
        v = View(s["name"], s["label"], s.get("description"), list(s.get("base_tables") or []), tables,
                 members["dimensions"], members["measures"], members["segments"], declared,
                 labels=members.get("labels") or {}, instructions=(s.get("instructions") or "").strip() or None)
        _aliases(d, v)
        out.append(v)
    return out


def render_view(d: Dictionary, v: View) -> str:
    """Khối chữ của một view cho prompt: chỉ các thành phần được đưa ra, kèm mô tả / giá trị / cách gọi của cột."""
    lines = [f"[View {v.name}] {v.label}" + (f" — {_sentence(v.description)}" if v.description else "")]
    if v.instructions:
        # như agent instructions của Looker: quy ước nghiệp vụ của chủ đề, đọc trước khi chọn thành phần
        lines.append("\nHƯỚNG DẪN CỦA CHỦ ĐỀ (phòng nghiệp vụ soạn — làm theo khi lập phiếu):\n" + v.instructions.strip())
    by_table: dict[str, list[str]] = {}
    for m in v.dimensions:
        t, c = m.split(".", 1)
        by_table.setdefault(t, []).append(c)
    lines.append("\nTHÀNH PHẦN CHIỀU (dimensions) — dùng để lọc, chia nhóm, hiển thị. Ghi đúng tên thành phần:")
    for t in v.tables:
        cols = by_table.get(t)
        if not cols:
            continue
        dt = d.tables[t]
        head = f"[Bảng {t}]" + (f" {dt.display_name}" if dt.display_name else "")
        if dt.grain:
            head += f" — {_sentence(dt.grain)}"
        lines.append(head)
        for name in cols:
            c = dt.column(name)
            if c is not None:
                # Dùng lại cách in cột của từ điển (mô tả, giá trị, cách gọi), đổi tên cột thô thành tên thành phần;
                # tên admin đặt (nếu có) đứng đầu.
                m = f"{t}.{name}"
                # tên cột gốc trong ngoặc: quy định nghiệp vụ / mô tả hay nhắc "Bảng.cột" — AI đối chiếu được
                text = c.render(False).replace(f"  - {c.name}:", f"  - {v.ref(m)} (cột {t}.{name}):", 1)
                if m in v.labels:
                    text = text.replace(f"  - {v.ref(m)} (cột {t}.{name}):",
                                        f"  - {v.ref(m)} (cột {t}.{name}): {_sentence(v.labels[m])}", 1)
                if dt.time_column == name and t in v.base_tables:
                    # như agg_time_dimension của dbt: mốc ngày không nói cột nào thì tính theo cột này
                    text += " Cột thời gian chính của bảng — mốc ngày câu hỏi không nói rõ cột nào thì dùng cột này."
                lines.append(text)
    lines.append("\nCHỈ TIÊU (measures) — con số câu hỏi hỏi:")
    for name in v.measures:
        found = d.metric(name)
        if not found:
            continue
        table, m = found
        label = f' "{m["label"]}"' if m.get("label") else ""
        default = f" Luôn lọc: {', '.join(m['default_filters'])}." if m.get("default_filters") else ""
        syn = f" Gọi là: {', '.join(m['synonyms'])}." if m.get("synonyms") else ""
        desc = f" {_sentence(m.get('description'))}" if m.get("description") else ""
        lines.append(f"  - {name}{label} (bảng {table.name}).{desc}{default}{syn}")
    if v.segments:
        lines.append("\nQUY TẮC (segments) — điều kiện có ngưỡng do phòng nghiệp vụ duyệt:")
        for name in v.segments:
            r = d.rule(name)
            if not r:
                continue
            text = f'  - {name} "{r["label"]}": {d.rule_condition_text(r)}. Khi thoả: {r["outcome_true"]}.'
            if r.get("synonyms"):
                text += f" Gọi là: {', '.join(r['synonyms'])}."
            lines.append(text)
    scope = default_scope(d, v)
    if scope:
        lines.append("\nPHẠM VI MẶC ĐỊNH của view: " + scope + ". Hệ thống tự áp phạm vi này khi câu hỏi không nói gì về "
                     "nó. Câu hỏi NÊU điều kiện này (hoặc điều kiện khác trên cùng cột) thì vẫn ghi vào filters như mọi "
                     "điều kiện khác — nhất là với chỉ tiêu được miễn phạm vi mặc định. Câu hỏi nói rõ tính cả ngoài phạm "
                     "vi (toàn bộ, mọi trường hợp…) thì ghi all_scope = true kèm all_scope_phrase.")
    return "\n".join(lines)


def default_scope(d: Dictionary, v: View) -> str | None:
    """Điều kiện mặc định của chủ đề (kiểu conditionally_filter của Looker), viết thành chữ cho prompt; None khi không có."""
    subject = next((s for s in d.subjects if s.get("name") == v.name), None)
    parts = []
    for ref in (subject or {}).get("default_filters") or []:
        t = d.tables.get(ref.get("table"))
        f = next((f for f in (t.filters if t else []) if f.get("name") == ref.get("filter")), None)
        if f:
            parts.append(f'{f.get("label") or f["name"]} ({f.get("expr") or ""})')
    if not parts:
        return None
    text = "; ".join(parts)
    exempt = [d.metric(m)[1].get("label") or m for m in (subject.get("exempt_metrics") or []) if d.metric(m)]
    if exempt:
        text += f' — không áp cho chỉ tiêu: {", ".join(exempt)}'
    words = [w for w in subject.get("release_words") or [] if w]
    if words:
        text += f' — người hỏi muốn tính toàn bộ thường nói: {", ".join(words)}'
    return text + " — không áp khi phiếu đã lọc / chia nhóm trên chính cột đó"


def explore_link(d: Dictionary, plan: dict | None, domain: str) -> str | None:
    """Phiếu của chatbot → link trang Khám phá mở sẵn đúng chủ đề, chỉ tiêu, cột chia, bộ lọc (như Looker / Cube cho
    "mở câu trả lời trong Explore" để người dùng tự kiểm, đổi bộ lọc, vẽ biểu đồ). Điều kiện mặc định của chủ đề không
    ghi vào link — trang Khám phá tự áp như chatbot. None khi phiếu không có gì để mở."""
    import json
    from urllib.parse import urlencode

    from semantic.engine import listing_root

    if not plan or plan.get("clarification") or plan.get("unanswerable"):
        return None
    metrics = [m for m in plan.get("metrics") or ([plan["metric"]] if plan.get("metric") else []) if d.metric(m)]
    rule = d.rule(plan["rule"]) if plan.get("rule") else None
    entity = bool(rule and plan.get("rule_mode") == "entity")
    dims = [g for g in plan.get("group_by") or []] + [c for c in plan.get("columns") or []]
    if entity:
        dims += [{"table": c["table"], "column": c["column"]} for c in rule["conditions"] if c.get("column")]
    filters = []
    for v in (plan.get("values") or []) + (plan.get("invalid_values") or []):
        if v.get("source") == "default":
            continue
        vals = v["value"] if isinstance(v["value"], list) else [v["value"]]
        op = "CONTAINS" if v.get("match") == "contains" else ("IN" if len(vals) > 1 else "=")
        filters.append([v["table"], v["column"], op, [str(x) for x in vals]])
    for c in plan.get("comparisons") or []:
        vals = c["value"] if isinstance(c["value"], list) else [c["value"]]
        filters.append([c["table"], c["column"], c["op"], [str(x) for x in vals]])
    if rule and not entity and rule.get("combine", "AND") == "AND":
        # quy tắc → bộ lọc theo đúng điều kiện đã duyệt (Khám phá chưa có ô quy tắc; điều kiện OR thì không ghép được)
        filters += [[c["table"], c["column"], c["op"], [str(x) for x in c.get("values") or []]]
                    for c in rule["conditions"] if c.get("column")]
    if not metrics and not dims:
        return None
    view = plan.get("view_name")
    if not view:
        subject = d.subject_for(metrics[0] if metrics else None, plan.get("tables") or [])
        view = subject["name"] if subject else None
    params: dict[str, str] = {"domain": domain}
    if view:
        params["v"] = view
    else:
        root = d.metric(metrics[0])[0].name if metrics else listing_root(d, [x["table"] for x in dims])
        if not root:
            return None
        params["root"] = root
    seen, keys = set(), []
    for g in dims:
        k = f'{g["table"]}.{g["column"]}' + (f':{g["grain"]}' if g.get("grain") else "")
        if k not in seen:
            seen.add(k)
            keys.append(k)
    if keys:
        params["d"] = ",".join(keys)
    if metrics:
        params["m"] = ",".join(metrics)
    if filters:
        params["f"] = json.dumps(filters, ensure_ascii=False)
    if plan.get("release_word"):
        params["def"] = "0"
    return "/explore?" + urlencode(params)
