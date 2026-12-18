"""
Kiểm phiếu truy vấn theo mô hình — phần chung, không biết tên bảng / chữ nghiệp vụ nào.

Looker và Cube kiểm truy vấn AI lập bằng chính mô hình (trường có trong Explore / view không, trường ẩn thì không dùng),
Cortex Analyst và Genie trả "không trả lời được" khi câu hỏi nằm ngoài mô hình. Ở đây làm cùng tinh thần, thêm đòi hỏi
CĂN CỨ: mỗi thành phần phiếu dùng phải kèm cụm chữ của câu hỏi, và cụm đó phải ăn khớp với siêu dữ liệu đã khai của
thành phần (tên, cách gọi, giá trị, cách gọi giá trị; mô tả chỉ dùng khi không thành phần nào có chữ đó trong tên).
Code chỉ so chữ với siêu dữ liệu — thêm bảng / domain mới thì khai mô tả, cách gọi trên Semantic Layer, không sửa code.

Các phép kiểm (lỗi → gửi lại AI lập lại phiếu, như cơ chế sửa phiếu đã có):
  - cụm căn cứ phải có trong câu hỏi;
  - cụm căn cứ phải ăn khớp với thành phần nó trỏ tới ("mức lương" → "Điểm trúng tuyển trung bình" là không khớp);
  - chỉ tiêu / cột chia nhóm / quy tắc đã dùng phải có căn cứ; cụm đã trỏ tới một cột thì cột đó phải được dùng (chia
    nhóm hoặc lọc) — "mỗi cơ sở" mà phiếu không chia theo cơ sở là thiếu;
  - xếp hạng / phép tính phải có cụm chữ của câu hỏi;
  - mâu thuẫn với định nghĩa: lọc cột mà chỉ tiêu luôn lọc giá trị khác; chia nhóm theo đúng cột chỉ tiêu luôn lọc
    (chỉ ra một nhóm); quy tắc lọc đúng cột mà chỉ tiêu tỉ lệ đã tính (tỉ lệ thành 100%).
"""
from __future__ import annotations

import re
import unicodedata
from dataclasses import dataclass, field

from semantic import timeframe
from semantic.dictionary import Dictionary, value_key
from semantic.views import View, member_label
from utils.text_norm import normalize

# Cụm chỉ lượng / phép gộp của tiếng Việt ("bao nhiêu", "trung bình", "tỉ lệ"…): thuộc ngôn ngữ, không thuộc bảng nào.
# Không coi là căn cứ nội dung — "mức lương trung bình" không được khớp "điểm trúng tuyển trung bình" chỉ vì chung chữ
# "trung bình". (Bỏ dấu, viết thường — như normalize.)
_QUANTITY = (
    "bao nhieu", "so luong", "tong so", "trung binh", "ti le", "ty le", "phan tram", "cao nhat", "thap nhat",
    "nhieu nhat", "it nhat", "lon nhat", "nho nhat", "toi da", "toi thieu",
)
_QUANTITY_RE = re.compile(r"\b(" + "|".join(re.escape(p) for p in _QUANTITY) + r")\b")
_SUPPORT = 0.5      # ít nhất nửa chữ nội dung của cụm có trong tên / cách gọi / giá trị / mô tả của thành phần
_OUTSIDE = 0.34     # sau lượt sửa, chỉ tiêu phủ dưới 1/3 cụm của nó → câu hỏi nói về thứ view không có
_BETTER = 0.6       # thành phần cùng loại phủ ≥ 60% cụm bằng tên / cách gọi, và hơn hẳn thành phần AI chọn


def _words(text: str) -> list[str]:
    return [w for w in re.split(r"[^a-z0-9]+", normalize(text or "")) if w]


def _toned(text: str) -> bool:
    """Cụm có dấu tiếng Việt không — có thì so giữ dấu ("lương" ≠ "lượng"), gõ không dấu thì so bỏ dấu."""
    return any(ord(ch) > 127 for ch in text or "")


def content_words(phrase: str, toned: bool = False) -> list[str]:
    """Chữ nội dung của một cụm, bỏ cụm chỉ lượng ("số lượng", "trung bình"…). toned=True: giữ dấu (viết thường)."""
    raw = [w for w in re.split(r"[^\w]+", unicodedata.normalize("NFC", (phrase or "").lower())) if w]
    flat = [normalize(w) for w in raw]
    keep, i = [], 0
    while i < len(raw):
        if i + 1 < len(raw) and f"{flat[i]} {flat[i + 1]}" in _QUANTITY:
            i += 2
            continue
        keep.append(raw[i] if toned else flat[i])
        i += 1
    return [w for w in keep if w]


def in_question(phrase: str, texts: list[str]) -> bool:
    """Cụm căn cứ có trong câu hỏi không — mọi chữ của cụm đều có mặt (không đòi đứng liền, AI hay rút gọn)."""
    words = _words(phrase)
    if not words:
        return False
    asked = {w for t in texts for w in _words(t)}
    return all(w in asked for w in words)


@dataclass
class Vocab:
    """Chữ của từng thành phần trong view: strong = tên, cách gọi, giá trị, tên bảng; desc = mô tả."""
    strong: dict[str, set[str]] = field(default_factory=dict)   # bỏ dấu
    desc: dict[str, set[str]] = field(default_factory=dict)
    strong_t: dict[str, set[str]] = field(default_factory=dict)  # giữ dấu
    desc_t: dict[str, set[str]] = field(default_factory=dict)
    labels: dict[str, str] = field(default_factory=dict)
    kind: dict[str, str] = field(default_factory=dict)  # measure / dimension / segment

    def coverage(self, member: str, phrase: str, strong_only: bool = False) -> float:
        """Phần chữ nội dung của cụm có mặt trong siêu dữ liệu của thành phần (0–1). Cụm chỉ có chữ chỉ lượng → 1."""
        toned = _toned(phrase)
        strong, desc = (self.strong_t, self.desc_t) if toned else (self.strong, self.desc)
        words = set(content_words(phrase, toned))
        if not words:
            return 1.0
        hit = words & strong.get(member, set())
        if not strong_only:
            # mô tả dài, chữ gì cũng có — chỉ tính chữ không nằm trong tên / cách gọi của BẤT KỲ thành phần nào
            hit |= {w for w in words & desc.get(member, set()) if not any(w in x for x in strong.values())}
        return len(hit) / len(words)

    def supports(self, member: str, phrase: str) -> bool:
        return self.coverage(member, phrase) >= _SUPPORT

    def better(self, member: str, phrase: str) -> str | None:
        """Thành phần CÙNG LOẠI có tên / cách gọi phủ cụm này rõ hơn ("học kỳ chính": Số học kỳ chính hơn Số học kỳ)."""
        mine = self.coverage(member, phrase, strong_only=True)
        best, score = None, mine
        for other, k in self.kind.items():
            if other == member or k != self.kind.get(member) or k == "dimension":
                continue
            sc = self.coverage(other, phrase, strong_only=True)
            if sc >= _BETTER and sc > score + 1e-9:
                best, score = other, sc
        return best


def build_vocab(d: Dictionary, v: View) -> Vocab:
    voc = Vocab()

    def add(member: str, strong: list, desc: list) -> None:
        # bỏ cụm chỉ lượng y như phía câu hỏi — "số lượng ngành" không được góp chữ "luong" (lương)
        voc.strong[member] = {w for x in strong for w in content_words(str(x))}
        voc.desc[member] = {w for x in desc for w in content_words(str(x))}
        voc.strong_t[member] = {w for x in strong for w in content_words(str(x), True)}
        voc.desc_t[member] = {w for x in desc for w in content_words(str(x), True)}

    for m in v.dimensions:
        t, c = m.split(".", 1)
        dt, col = d.tables[t], d.tables[t].column(m.split(".", 1)[1])
        if not col:
            continue
        aliases = d.aliases_of(t, c)
        strong = [member_label(d, v, m), col.display_name or "", *col.synonyms, dt.display_name or "", *dt.synonyms,
                  *[str(x) for x in col.enum_values()], *aliases.keys(),
                  *[str(x) for codes in aliases.values() for x in codes]]
        add(m, strong, [col.description or ""])
        voc.labels[m], voc.kind[m] = member_label(d, v, m), "dimension"
    for name in v.measures:
        found = d.metric(name)
        if not found:
            continue
        mt, md = found
        add(name, [md.get("label") or "", *(md.get("synonyms") or []), mt.display_name or "", *mt.synonyms],
            [md.get("description") or ""])
        voc.labels[name], voc.kind[name] = md.get("label") or name, "measure"
    for name in v.segments:
        r = d.rule(name)
        if not r:
            continue
        add(name, [r.get("label") or "", *(r.get("synonyms") or [])], [r.get("description") or ""])
        voc.labels[name], voc.kind[name] = r.get("label") or name, "segment"
    return voc


@dataclass
class EvidenceResult:
    errors: list[str] = field(default_factory=list)      # gửi lại AI lập lại phiếu
    unsupported_measures: list[str] = field(default_factory=list)  # cụm của chỉ tiêu không khớp — sau khi sửa vẫn sai
    #                                                       thì câu hỏi nằm ngoài mô hình
    outside: list[str] = field(default_factory=list)     # cụm AI khai không thành phần nào biểu diễn được
    drop_order: bool = False
    drop_calc: bool = False
    uncited_segment: bool = False


def check_evidence(d: Dictionary, v: View, voc: Vocab, sel, texts: list[str]) -> EvidenceResult:
    """Đối chiếu phiếu `sel` (ViewQuery) với căn cứ AI khai."""
    out = EvidenceResult()
    member = lambda ref: v.member_of.get(ref, ref) if ref else None  # tên thành phần AI thấy → "Bảng.cột" / tên
    label = lambda m: voc.labels.get(m, m)
    time_words = {normalize(p) for p, _ in timeframe.find_phrases(texts)}
    is_time = lambda p: any(w in normalize(p) or normalize(p) in w for w in time_words if w)

    items = []  # (cụm, thành phần)
    for e in getattr(sel, "evidence", None) or []:
        phrase = (e.phrase or "").strip()
        if not phrase:
            continue
        m = member(e.member)
        if m is None:
            if not is_time(phrase):
                out.outside.append(phrase)
            continue
        if not in_question(phrase, texts):
            out.errors.append(f'Cụm căn cứ "{phrase}" không có trong câu hỏi — chỉ chép cụm chữ đúng như câu hỏi.')
            continue
        alt = voc.better(m, phrase)
        if not voc.supports(m, phrase):
            if alt:  # view có thành phần đúng — gợi ý, không coi là thông tin ngoài view
                out.errors.append(f'Cụm "{phrase}" không ăn khớp với "{label(m)}" mà khớp "{label(alt)}" (theo tên / '
                                  f'cách gọi đã khai) — đọc lại mô tả và chọn đúng.')
                items.append((phrase, m))
                continue
            out.errors.append(f'Cụm "{phrase}" không ăn khớp với "{label(m)}" (tên, cách gọi, giá trị, mô tả đều không '
                              f'nói tới). Chọn thành phần khác đúng nghĩa; nếu view không có thông tin này thì để member '
                              f'null cho cụm đó và không dùng thành phần thay thế.')
            if m in v.measures and voc.coverage(m, phrase) < _OUTSIDE:
                out.unsupported_measures.append(phrase)
            continue
        if alt:
            out.errors.append(f'Cụm "{phrase}" khớp "{label(alt)}" rõ hơn "{label(m)}" (theo tên / cách gọi đã khai) — '
                              f'đọc lại mô tả hai thành phần và chọn đúng.')
        items.append((phrase, m))
    cited = {m for _, m in items}

    measures = [x for x in getattr(sel, "measures", None) or [] if x in v.measures]
    dims = [member(x) for x in getattr(sel, "dimensions", None) or [] if v.dim(x)]
    filters = [member(f.member) for f in getattr(sel, "filters", None) or [] if v.dim(f.member)]
    segment = getattr(sel, "segment", None)
    used_dims = set(dims) | set(filters) | {member(getattr(sel, "calc_of", None))} \
        | {member(getattr(sel, "time_dimension", None))}

    for m in measures:
        if m not in cited:
            out.errors.append(f'Chỉ tiêu "{label(m)}" chưa có cụm nào của câu hỏi làm căn cứ trong evidence.')
    for m in dims:
        if m not in cited:
            out.errors.append(f'Cột chia nhóm "{label(m)}" chưa có cụm nào của câu hỏi làm căn cứ trong evidence.')
    if segment and segment not in cited:
        out.errors.append(f'Quy tắc "{label(segment)}" chưa có cụm nào của câu hỏi làm căn cứ trong evidence. Câu hỏi '
                          f'không nói tới quy tắc này thì để segment null.')
        out.uncited_segment = True
    # cụm đã được chỉ tiêu / quy tắc đã chọn phủ là THỨ ĐƯỢC ĐẾM ("sinh viên" trong "bao nhiêu sinh viên"), không đòi
    # phải chia nhóm / lọc theo cột cùng tên
    counted = lambda p: any(voc.supports(x, p) for x in measures + ([segment] if segment else []))
    for phrase, m in items:
        if m in v.dimensions and m not in used_dims and not is_time(phrase) and not counted(phrase):
            out.errors.append(f'Cụm "{phrase}" ứng với "{label(m)}" nhưng phiếu chưa chia nhóm hay lọc theo cột đó.')
        elif m in v.measures and m not in measures:
            out.errors.append(f'Cụm "{phrase}" ứng với chỉ tiêu "{label(m)}" nhưng phiếu chưa chọn chỉ tiêu đó.')
        elif m in v.segments and m != segment:
            out.errors.append(f'Cụm "{phrase}" ứng với quy tắc "{label(m)}" nhưng phiếu chưa chọn quy tắc đó.')

    if getattr(sel, "order", None) or getattr(sel, "top_n", None):
        rank = (getattr(sel, "rank_phrase", None) or "").strip()
        if not rank or not in_question(rank, texts):
            out.errors.append("Phiếu có xếp hạng (order / top_n) nhưng rank_phrase không phải cụm chữ của câu hỏi "
                              "('nhiều nhất', 'top 5'…). Câu hỏi không hỏi xếp hạng thì để order, top_n null.")
            out.drop_order = True
    if getattr(sel, "calc", None):
        cp = (getattr(sel, "calc_phrase", None) or "").strip()
        if not cp or not in_question(cp, texts):
            out.errors.append("Phiếu có phép tính (calc) nhưng calc_phrase không phải cụm chữ của câu hỏi "
                              "('chiếm bao nhiêu %', 'tăng bao nhiêu so với'…). Không hỏi thì để calc null.")
            out.drop_calc = True
    return out


def model_conflicts(d: Dictionary, metric: str | None, values: list[dict], dims: list[tuple[str, str]],
                    segment: str | None) -> list[str]:
    """Mâu thuẫn giữa phiếu và định nghĩa đã khai — kiểm trên siêu dữ liệu, không trên chữ."""
    found = d.metric(metric) if metric else None
    if not found:
        return []
    mt, md = found
    label = md.get("label") or metric
    errors = []
    defaults = d.default_conditions(metric)
    eq = lambda t, c: d.equivalent_columns(t, c) | {(t, c)}
    # 1. lọc một cột (hoặc cột tương đương qua khoá ngoại) mà chỉ tiêu luôn lọc giá trị khác → luôn ra 0
    for cond in defaults:
        same = eq(cond["table"], cond["column"])
        want = {value_key(x) for x in cond["values"]}
        for x in values:
            if (x["table"], x["column"]) in same:
                got = {value_key(y) for y in (x["value"] if isinstance(x["value"], list) else [x["value"]])}
                if got and not got & want:
                    errors.append(f'Chỉ tiêu "{label}" luôn lọc {cond["table"]}.{cond["column"]} = '
                                  f'{", ".join(map(str, cond["values"]))}, mâu thuẫn với điều kiện lọc giá trị '
                                  f'{", ".join(sorted(got))} — chọn chỉ tiêu khác đúng với điều kiện đó.')
    # 2. chia nhóm theo đúng cột chỉ tiêu luôn lọc → chỉ ra một nhóm
    for cond in defaults:
        same = eq(cond["table"], cond["column"])
        if any((t, c) in same for t, c in dims):
            errors.append(f'Chỉ tiêu "{label}" luôn lọc {cond["table"]}.{cond["column"]} nên chia nhóm theo cột đó chỉ '
                          f'ra một nhóm — chọn chỉ tiêu không lọc cột này.')
    # 3. điều kiện lọc đúng cột mà chỉ tiêu tỉ lệ / dẫn xuất đã tính trên đó ("tỉ lệ nữ" + lọc giới tính = Nữ) → 100%
    if md.get("aggregation") in ("RAW", "DERIVED") and md.get("expr"):
        in_expr = {(mt.name, c.name) for c in mt.columns if re.search(rf"\b{re.escape(c.name)}\b", md["expr"])}
        hit = sorted({f'{x["table"]}.{x["column"]}' for x in values if (x["table"], x["column"]) in in_expr
                      and x.get("source") not in ("default", "time")})
        if hit:
            errors.append(f'Chỉ tiêu "{label}" đã tính trên {", ".join(hit)} — lọc thêm cột đó làm sai con số (tỉ lệ thành '
                          f'100%). Bỏ điều kiện đó (chỉ tiêu đã nói đủ ý).')
    # 4. quy tắc lọc đúng cột mà chỉ tiêu tỉ lệ / dẫn xuất đã tính → tỉ lệ thành 100% (hoặc trung bình lệch)
    rule = d.rule(segment) if segment else None
    if rule and md.get("aggregation") in ("RAW", "DERIVED", "AVG") and md.get("expr"):
        in_expr = {(mt.name, c.name) for c in mt.columns if re.search(rf"\b{re.escape(c.name)}\b", md["expr"])}
        hit = [f'{c["table"]}.{c["column"]}' for c in rule.get("conditions") or []
               if (c.get("table"), c.get("column")) in in_expr]
        if hit:
            errors.append(f'Quy tắc "{rule.get("label")}" lọc {", ".join(hit)} — cột mà chỉ tiêu "{label}" đã tính trên '
                          f'đó; lọc thêm làm sai con số. Bỏ quy tắc (chỉ tiêu đã nói đủ ý).')
    return errors


def rule_redundant(d: Dictionary, metric: str, segment: str) -> bool:
    """Quy tắc trùng hẳn điều kiện "luôn lọc" của chỉ tiêu (so trên định nghĩa đã khai)."""
    rule = d.rule(segment)
    if not rule or not d.metric(metric):
        return False
    have = {(c["table"], c["column"], "=", value_key(x)) for c in d.default_conditions(metric) for x in c["values"]}
    have |= {(c["table"], c["column"], c["op"], value_key(c["value"])) for c in d.default_comparisons(metric)}
    need = {(c["table"], c["column"], c["op"], value_key(x)) for c in rule.get("conditions") or []
            for x in (c.get("values") or [])}
    return bool(need) and need <= have


def supported_in(d: Dictionary, views: list[View], phrases: list[str]) -> View | None:
    """View khác có thành phần ăn khớp với các cụm này (độ phủ như check_evidence) — để lập lại phiếu ở view đó."""
    best, best_score = None, 0.0
    for v in views:
        voc = build_vocab(d, v)
        measures = [m for m, k in voc.kind.items() if k == "measure"]
        if not all(any(voc.supports(m, p) and voc.coverage(m, p) > 0 for m in measures) for p in phrases):
            continue
        # view khớp NHẤT (độ phủ bằng tên / cách gọi của chỉ tiêu, cụm kém nhất), không phải view đầu tiên khớp
        score = min(max(voc.coverage(m, p, strong_only=True) for m in measures) for p in phrases)
        if score > best_score:
            best, best_score = v, score
    return best
