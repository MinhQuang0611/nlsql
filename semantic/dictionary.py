"""
Từ điển nghiệp vụ: đọc metadata admin khai trên trang /semantic-layer (3 bảng Postgres nội bộ)
và ghép thành khối chữ cho prompt chọn bảng.

Từ điển chỉ BỔ SUNG thông tin cho LLM, không sinh SQL. Ngoài khối chữ, code dùng nó vào hai việc:
kiểm kết quả LLM trích ra (chỉ tiêu có thật, giá trị nằm trong danh sách đóng) và tìm bảng cầu nối
theo quan hệ đã duyệt.

Hai mức in:
  - rút gọn (prompt chọn bảng): chỉ cột có người điền thông tin — mô tả, từ đồng nghĩa, phép gộp,
    danh sách đóng, cách gọi giá trị. Tên tiếng Việt điền sẵn từ Excel không tính. Bỏ cột cá nhân;
  - đầy đủ (prompt sinh SQL, thay cho schema của bảng đã khai): mọi cột kèm kiểu dữ liệu. Cột cá nhân
    chỉ in tên + kiểu kèm nhãn, không bao giờ in giá trị — dùng được để lọc / đếm, không SELECT ra.
Dòng "Giá trị:" chỉ in khi cột đã tick Danh sách đóng (is_enum). Quan hệ chỉ lấy status = approved.
"""
from __future__ import annotations

import logging
import re
import time
import unicodedata
from collections import deque
from dataclasses import dataclass, field
from functools import cached_property
from typing import Any

from sqlalchemy import select

from api.models.data_dictionary import ColumnDictionary, DatasetDictionary, RelationshipContract
from api.models.expert_rule import ExpertRule
from api.models.subject_area import SubjectArea
from api.models.view_example import ViewExample
from config import get_settings
from db.connection import get_internal_db_context
from utils.text_norm import normalize

logger = logging.getLogger(__name__)

# Bảo vệ cột cá nhân (is_pii): tắt thì cột cá nhân như cột thường — in trong prompt, SELECT ra được.
PII_PROTECTION = get_settings().semantic_pii_protection

_CACHE_TTL = 120  # giây — admin bấm Lưu thì tối đa 2 phút sau luồng hỏi đáp thấy bản mới
_cache: dict[str, tuple[float, "Dictionary"]] = {}

_NUMERIC_TYPE = re.compile(r"int|float|decimal|double|numeric|real", re.I)
_WORD = re.compile(r"[^\W_]+")
# Phụ âm đầu hay viết lẫn trong tiếng Việt: "suất xắc" ~ "xuất sắc", "chường" ~ "trường", "rớt" ~ "dớt".
_PHON = (("ngh", "ng"), ("gh", "g"), ("tr", "ch"), ("gi", "d"), ("r", "d"), ("x", "s"))
# Từ nối không dùng để phân biệt chỉ tiêu ("điểm trung bình CỦA môn" không vì chữ "của" mà khớp câu hỏi hơn).
_FILLER = {"cua", "la", "va", "cac", "nhung", "co", "cho", "ve", "theo", "trong", "bao", "nhieu", "nao", "gi", "mot",
           "nhu", "thi", "o", "tai", "duoc", "voi", "sinh", "vien"}
_CUE_GENERIC = {"hoc", "nganh", "tung", "moi", "khoa", "lop", "mon", "la", "bao", "nhieu", "cua", "trong", "theo", "nao"}
_AGG_PHRASES = ("trung binh", "tong", "ti le", "ty le", "cao nhat", "thap nhat", "nhieu nhat", "it nhat", "so luong", "phan tram")
_CARDINALITY = {"many_to_one": "nhiều-một", "one_to_one": "một-một", "many_to_many": "nhiều-nhiều"}


def _is_numeric_type(data_type: str | None) -> bool:
    return bool(data_type and _NUMERIC_TYPE.search(data_type))


def _lit(value: Any, numeric: bool = False) -> str:
    """Giá trị viết như trong SQL: số để trần, chữ trong nháy đơn — để LLM viết đúng kiểu cột."""
    if numeric or (isinstance(value, (int, float)) and not isinstance(value, bool)):
        return str(value)
    return "'" + str(value).replace("'", "''") + "'"


def value_key(value: Any) -> str:
    """Dạng so sánh của một giá trị: 2023, 2023.0 và "2023" là một."""
    if isinstance(value, float) and value.is_integer():
        value = int(value)
    return str(value).strip()


def _sentence(text: str | None) -> str:
    text = (text or "").strip()
    if text and text[-1] not in ".!?:;":
        text += "."
    return text


def _join(*parts: str) -> str:
    return " ".join(p for p in parts if p)


def _number(value: Any) -> float | None:
    try:
        return float(value)
    except (TypeError, ValueError):
        return None


def _compare(value: Any, op: str, targets: list[Any]) -> bool | None:
    """Giá trị một dòng kết quả so với điều kiện quy tắc. None khi không so được (trống, lệch kiểu)."""
    if op == "IS NULL":
        return value is None or value == ""
    if op == "IS NOT NULL":
        return not (value is None or value == "")
    if value is None or not targets:
        return None
    if op in ("=", "!=", "IN", "NOT IN"):
        hit = value_key(value) in {value_key(t) for t in targets}
        return hit if op in ("=", "IN") else not hit
    a, b = _number(value), _number(targets[0])
    if a is None or b is None:
        return None
    return {">": a > b, ">=": a >= b, "<": a < b, "<=": a <= b}.get(op)


def _phon(token: str) -> str:
    for a, b in _PHON:
        if token.startswith(a):
            return b + token[len(a):]
    return token


def _tone_clash(toks: list[tuple], surface: tuple | None) -> bool:
    """
    Người dùng gõ có dấu và dấu khác chữ của cách gọi cùng mặt chữ: "sinh viên năm nay" không phải "sinh viên nam".
    Chỉ xét khi cách gọi được khai có dấu (surface) và từ người dùng gõ có dấu; gõ không dấu ("sinh vien nam") vẫn khớp.
    """
    if not surface or len(surface) != len(toks):
        return False
    for tok, want in zip(toks, surface):
        typed = tok[1]
        if normalize(typed) != typed and normalize(typed) == normalize(want) and typed != want:
            return True
    return False


def question_tokens(text: str) -> list[tuple[str, str, str, str]]:
    """Từng từ của câu: (gốc, gốc viết thường, bỏ dấu, bỏ dấu + gộp phụ âm đầu hay viết lẫn)."""
    out = []
    for word in _WORD.findall(unicodedata.normalize("NFC", text or "")):
        norm = normalize(word).replace(" ", "")
        if norm:
            out.append((word, word.lower(), norm, _phon(norm)))
    return out


@dataclass
class ScanHit:
    """Một cụm trong câu hỏi khớp giá trị của từ điển (Dictionary.scan)."""
    start: int                                  # vị trí từ trong câu (question_tokens)
    end: int
    phrase: str
    targets: list[tuple[str, str, list[Any]]]   # (bảng, cột, mã) — nhiều phần tử = khớp nhiều cột
    explicit: bool                              # khớp cách gọi admin đã khai; False = chỉ khớp chữ của giá trị


@dataclass
class DictColumn:
    name: str
    display_name: str | None
    data_type: str | None
    semantic_role: str | None
    description: str | None
    unit: str | None
    synonyms: list[str]
    aggregations: list[str]
    is_pii: bool
    is_enum: bool
    sample_values: list[Any]
    value_aliases: dict[str, list[str]]

    @property
    def filled(self) -> bool:
        return bool(self.description or self.synonyms or self.aggregations or self.value_aliases
                    or (self.is_enum and self.sample_values))

    @property
    def numeric(self) -> bool:
        return _is_numeric_type(self.data_type)

    def enum_values(self) -> list[Any]:
        return [v for v in self.sample_values if v is not None] if self.is_enum else []

    def literal(self, value: Any) -> str:
        """Giá trị theo kiểu của cột: cột chữ thì luôn có nháy, kể cả khi LLM trả số (TrinhDoDaoTao.ma = '7')."""
        return _lit(value, numeric=True) if self.numeric else _lit(str(value))

    def render(self, full: bool = False) -> str:
        head = f"  - {self.name}" + (f" {self.data_type}" if full and self.data_type else "") + ":"
        if full and self.is_pii and PII_PROTECTION:
            return _join(head, _sentence(self.display_name),
                         "Cột cá nhân: chỉ dùng để lọc, đếm, gom nhóm; không SELECT ra giá trị từng người.")
        if full and not self.filled:
            return _join(head, _sentence(self.display_name))
        # Mô tả hay mở đầu bằng chính tên hiển thị ("Mã ngành. Biến thể…") — khỏi in hai lần.
        display = self.display_name
        if display and normalize(self.description or "").startswith(normalize(display)):
            display = None
        text = _join(head, _sentence(display), _sentence(self.description))
        if self.semantic_role == "measure" and self.aggregations:
            unit = f" (đơn vị: {self.unit})" if self.unit else ""
            text = _join(text, f"Đo lường{unit}, chỉ dùng {', '.join(self.aggregations)}.")
        if self.synonyms:
            text = _join(text, f"Gọi là: {', '.join(self.synonyms)}.")
        values = self.enum_values()
        if values:
            text = _join(text, "Giá trị: " + " | ".join(_lit(v) for v in values) + ".")
        if self.value_aliases:
            # Gom theo cách gọi rồi gộp các cách gọi chỉ cùng tập mã: "qtkd" → 3 mã ở 3 trình độ,
            # "clc" → mọi mã chất lượng cao, mà "cntt clc" vẫn là mục riêng → '7480201_CLC'.
            groups: dict[tuple[str, ...], list[str]] = {}
            for name, codes in self.alias_map().items():
                groups.setdefault(tuple(_lit(c, self.numeric) for c in codes), []).append(name)
            items = [f"{'/'.join(names)} → {', '.join(codes)}" for codes, names in groups.items()]
            text = _join(text, "Cách gọi giá trị: " + "; ".join(items) + ".")
        return text

    def alias_map(self) -> dict[str, list[str]]:
        """Cách gọi → các mã, giữ thứ tự khai."""
        out: dict[str, list[str]] = {}
        for code, names in self.value_aliases.items():
            for name in names or []:
                codes = out.setdefault(name, [])
                if code not in codes:
                    codes.append(code)
        return out


@dataclass
class DictTable:
    name: str
    display_name: str | None
    grain: str | None
    description: str | None
    business_group: str | None
    time_column: str | None
    synonyms: list[str]
    columns: list[DictColumn]
    filters: list[dict]
    metrics: list[dict]
    period: dict | None = None  # cột kỳ / năm để hiểu "năm nay": {table, column, kind}; table có thể là bảng nối tới

    def column(self, name: str) -> DictColumn | None:
        return next((c for c in self.columns if c.name == name), None)

    def render(self, full: bool = False, metrics: set[str] | None = None) -> str:
        """metrics: chỉ in các chỉ tiêu này (ứng viên theo câu hỏi); None = in hết."""
        head = f"[Bảng {self.name}]"
        if self.display_name:
            head += f" {self.display_name}"
        if self.grain:
            head += f" — {_sentence(self.grain)}"
        if self.synonyms:
            head = _join(_sentence(head), f"Gọi là: {', '.join(self.synonyms)}.")
        lines = [head]
        if self.description:
            lines.append(f"  Ghi chú: {_sentence(self.description)}")
        if self.time_column:
            lines.append(f"  Cột thời gian chính: {self.time_column}.")
        lines += [c.render(full) for c in self.columns
                  if full or (c.filled and not c.is_pii) or (c.is_pii and not PII_PROTECTION)]
        personal = [c for c in self.columns if c.is_pii]
        if personal and not full and PII_PROTECTION:
            # Ẩn hẳn thì LLM không biết có cột họ tên, đem "minh quang" lọc vào cột mã sinh viên.
            names = ", ".join(f"{c.name} ({c.display_name})" if c.display_name else c.name for c in personal)
            lines.append(f"  Cột cá nhân (chỉ dùng để lọc, đếm, gom nhóm; không in giá trị từng người): {names}.")
        for f in self.filters:
            if not f.get("name") or not f.get("expr"):
                continue
            label = f' "{f["description"]}"' if f.get("description") else ""
            syn = f" Gọi là: {', '.join(f['synonyms'])}." if f.get("synonyms") else ""
            lines.append(f"  Điều kiện lọc {f['name']}{label} = {f['expr']}.{syn}")
        for m in self.metrics:
            if not m.get("name") or not m.get("expr") or (metrics is not None and m["name"] not in metrics):
                continue
            label = f' "{m["label"]}"' if m.get("label") else ""
            default = f", luôn lọc {', '.join(m['default_filters'])}" if m.get("default_filters") else ""
            syn = f"Gọi là: {', '.join(m['synonyms'])}." if m.get("synonyms") else ""
            lines.append(_join(f"  Chỉ tiêu {m['name']}{label} = {m['expr']}{default}.", syn,
                               _sentence(m.get("description"))))
        return "\n".join(lines)

    def phrases(self) -> list[str]:
        """Mọi cách gọi admin đã khai trong bảng — để dò khớp nguyên văn với câu hỏi."""
        out = list(self.synonyms)
        for c in self.columns:
            if c.is_pii and PII_PROTECTION:
                continue
            out += c.synonyms
            for names in c.value_aliases.values():
                out += names
        for item in self.filters + self.metrics:
            out += item.get("synonyms") or []
        return out


@dataclass
class Relationship:
    from_table: str
    from_column: str
    to_table: str
    to_column: str
    cardinality: str | None

    def render(self) -> str:
        card = _CARDINALITY.get(self.cardinality or "")
        return f"- {self.from_table}.{self.from_column} = {self.to_table}.{self.to_column}" + (f" ({card})" if card else "")


@dataclass
class Dictionary:
    domain: str
    tables: dict[str, DictTable]
    relationships: list[Relationship] = field(default_factory=list)
    rules: list[dict] = field(default_factory=list)  # quy tắc có điều kiện (bảng expert_rule)
    # Tên thật của mã, đọc từ DB lúc nạp: (bảng, cột khoá) → {tên: [mã]}, ví dụ "Công nghệ Thông tin định hướng ứng
    # dụng" → 7480201_UDU. Dùng như cách gọi khi so khớp, KHÔNG in vào prompt (HocPhan có hơn nghìn tên).
    label_aliases: dict[tuple[str, str], dict[str, list[Any]]] = field(default_factory=dict)
    # Mọi tên thật (bỏ dấu) của cột nhãn ở bảng nhỏ — để biết một giá trị LLM ghi có phải tên có thật trong DB.
    known_labels: dict[tuple[str, str], set[str]] = field(default_factory=dict)
    subjects: list[dict] = field(default_factory=list)  # chủ đề (bảng subject_area): nhóm bảng + điều kiện mặc định
    examples: dict[str, list[dict]] = field(default_factory=dict)  # câu hỏi mẫu đã duyệt theo chủ đề (bảng view_example)
    calendar: Any = None  # semantic.timeframe.Calendar — lịch học kỳ, "bây giờ" là kỳ nào

    def aliases_of(self, table: str, column: str) -> dict[str, list[Any]]:
        """Cách gọi → mã của một cột: admin khai trước, rồi tên thật đọc từ DB (tên trùng cách gọi đã khai thì bỏ)."""
        t = self.tables.get(table)
        c = t.column(column) if t else None
        if c is None:
            return {}
        out = c.alias_map()
        declared = {normalize(n) for n in out}
        for name, codes in self.label_aliases.get((table, column), {}).items():
            if normalize(name) not in declared:
                out[name] = codes
        return out

    def metric_ambiguity(self, question: str) -> tuple[list[str], list[str]]:
        """
        Câu hỏi chỉ nói phần chung của nhiều chỉ tiêu ("điểm trung bình" — chung của điểm tích luỹ, điểm học kỳ, điểm
        môn) mà không có cách gọi riêng nào → (các chỉ tiêu có thể, câu hỏi viết lại theo từng chỉ tiêu). Không mơ hồ
        → ([], []). So theo cụm từ liền nhau ≥ 3 từ, bỏ dấu + gộp phụ âm đầu.
        """
        text = unicodedata.normalize("NFC", question or "")
        words = [(m.start(), m.end(), _phon(normalize(m.group()).replace(" ", ""))) for m in _WORD.finditer(text)]
        words = [w for w in words if w[2]]
        q = [w[2] for w in words]
        full, partial = set(), {}
        for t in self.tables.values():
            for m in t.metrics:
                if not m.get("name") or not m.get("expr"):
                    continue
                for phrase in [m.get("label") or ""] + (m.get("synonyms") or []):
                    key = [_phon(w) for w in normalize(phrase).split()]
                    if len(key) < 2:
                        continue
                    best, at = 0, None
                    for i in range(len(q)):
                        for j in range(len(key)):
                            n = 0
                            while i + n < len(q) and j + n < len(key) and q[i + n] == key[j + n]:
                                n += 1
                            if n > best:
                                best, at = n, (i, i + n)
                    if best == len(key):
                        full.add(m["name"])
                    elif best >= 3 and best > partial.get(m["name"], (0, None))[0]:
                        partial[m["name"]] = (best, at)
        # Chỉ tiêu cực trị (phép gộp MAX / MIN đã khai) chỉ khớp một phần thì không là ứng viên mơ hồ khi còn ứng viên
        # khác: câu nói đủ tên chỉ tiêu cực trị đã là khớp trọn (không mơ hồ), câu chỉ nói phần chung ("điểm trung bình")
        # là hỏi giá trị, không hỏi cực trị. Dựa trên phép gộp đã khai, không trên danh sách chữ.
        extreme = {n for n in partial if (self.metric(n)[1].get("aggregation") or "").upper() in ("MAX", "MIN")}
        if extreme and len(partial) > len(extreme):
            for name in extreme:
                del partial[name]
        if full or len(partial) < 2:
            return [], []
        # Mọi chỉ tiêu khớp ≥ 3 từ đều là ứng viên — khớp dài hơn vài từ nối ("điểm trung bình CỦA môn" khớp thêm chữ
        # "của") không làm nó thành chỉ tiêu được nhắc riêng. Đoạn mơ hồ là phần chung của các đoạn khớp.
        cands = list(partial)
        i = max(partial[name][1][0] for name in cands)
        j = min(partial[name][1][1] for name in cands)
        if j - i < 3:
            return [], []
        # Đoạn chung phải tự nói một phép tính ("điểm TRUNG BÌNH" → hỏi con số tổng hợp, mơ hồ giữa tích luỹ / học kỳ /
        # môn). "điểm đầu vào" chung của trung bình / cao nhất / thấp nhất nhưng không có phép tính nào: câu đang hỏi giá
        # trị của từng người ("minh quang điểm đầu vào bao nhiêu"), không phải mơ hồ giữa các chỉ tiêu.
        span = " ".join(q[i:j])
        aggs = [" ".join(_phon(w) for w in a.split()) for a in _AGG_PHRASES]
        if not any(f" {a} " in f" {span} " for a in aggs):
            return [], []
        # Tách hoà: chữ còn lại của câu hỏi (ngoài đoạn mơ hồ, bỏ từ nối) có trong cách gọi của đúng một chỉ tiêu
        # ("điểm trung bình … năm nay" — chỉ gpa_hoc_ky có cách gọi "điểm trung bình năm nay") → chọn chỉ tiêu đó.
        # So ở dạng gộp phụ âm đầu (q đã gộp: "trong" → "chong"), bỏ từ nối và chữ chung chung ("học", "ngành", "từng")
        # — "…nam TRONG từng ngành HỌC" từng làm "tỉ lệ nợ tín chỉ TRONG kỳ / HỌC kỳ" thắng "tỉ lệ nam nữ".
        weak = {_phon(w) for w in _FILLER | _CUE_GENERIC}
        rest = {w for k, w in enumerate(q) if not i <= k < j and w not in weak}
        cue = {}
        for name in cands:
            m = self.metric(name)[1]
            words_m = {_phon(w) for ph in [m.get("label") or ""] + (m.get("synonyms") or []) for w in normalize(ph).split()}
            cue[name] = len(rest & words_m)
        top = max(cue.values())
        if top > 0 and sum(1 for v in cue.values() if v == top) == 1:
            cands = [max(cue, key=cue.get)]
        start, end = words[i][0], words[j - 1][1]
        options = []
        for name in cands:
            label = (self.metric(name)[1].get("label") or name)
            if start > 0:
                label = label[0].lower() + label[1:]
            options.append(text[:start] + label + text[end:])
        return cands, options

    # ── khối chữ cho prompt ─────────────────────────────────────────────────
    def render(self, tables: list[str] | None = None, full: bool = False, metrics: set[str] | None = None) -> str:
        names = tables if tables is not None else list(self.tables)
        return "\n".join(self.tables[t].render(full, metrics) for t in names if t in self.tables)

    def render_plan(self, plan: dict) -> str:
        """Kế hoạch node schema đã kiểm (state.semantic_plan) thành mục chữ cho prompt sinh SQL."""
        tables = plan.get("tables") or []
        bridges = plan.get("bridges") or []
        head = ", ".join(tables) + (f" ({', '.join(bridges)} là bảng cầu nối)" if bridges else "")
        lines = [f"- Bảng: {head}"]

        found = self.metric(plan["metric"]) if plan.get("metric") else None
        if found:
            table, m = found
            defaults = []
            for name in m.get("default_filters") or []:
                f = next((f for f in table.filters if f.get("name") == name), None)
                defaults.append(f"{name}: {f['expr']}" if f and f.get("expr") else name)
            label = f' "{m["label"]}"' if m.get("label") else ""
            cond = f", luôn lọc {' AND '.join(defaults)}" if defaults else ", không có điều kiện mặc định"
            lines.append(f"- Chỉ tiêu: {m['name']}{label} = {m['expr']} trên bảng {table.name}{cond}")
        elif plan.get("columns"):
            lines.append("- Chỉ tiêu: không — câu hỏi liệt kê đối tượng, không đếm / tính.")
        else:
            lines.append("- Chỉ tiêu: không có chỉ tiêu sẵn — tự viết phép tính theo câu hỏi.")
        extras = [x for x in (plan.get("metrics") or [])[1:] if self.metric(x)]
        for x in extras:
            table, m = self.metric(x)
            label = f' "{m["label"]}"' if m.get("label") else ""
            lines.append(f"- Chỉ tiêu thêm: {m['name']}{label} = {m['expr']} — thêm một cột kết quả AS {m['name']}")
        if extras:
            lines.append("- Câu hỏi hỏi nhiều con số: MỘT câu SELECT trả đủ các cột chỉ tiêu trên. Điều kiện \"luôn lọc\" "
                         "riêng của từng chỉ tiêu đặt trong hàm đếm của chỉ tiêu đó (countIf / sumIf / avgIf), không đặt "
                         "ở WHERE chung.")

        rule = self.rule(plan["rule"]) if plan.get("rule") else None
        if rule:
            text = self.rule_condition_text(rule)
            if plan.get("rule_mode") == "entity":
                cols = ", ".join(f"{c['table']}.{c['column']} AS {c['column']}" for c in rule["conditions"])
                lines.append(f'- Quy tắc: {rule["name"]} "{rule["label"]}" ({text}). Câu hỏi về MỘT đối tượng: '
                             f"KHÔNG lọc theo điều kiện quy tắc; SELECT đúng các cột {cols} của đối tượng đó "
                             "để hệ thống tự so với ngưỡng.")
            else:
                lines.append(f'- Quy tắc: {rule["name"]} "{rule["label"]}" — lọc ĐÚNG điều kiện đã duyệt: {text}. '
                             "Không đổi cột, phép so hay con số.")

        def cond(v: dict) -> str:
            t = self.tables.get(v["table"])
            c = t.column(v["column"]) if t else None
            one = c.literal if c else _lit
            col = f'{v["table"]}.{v["column"]}'
            if v.get("match") == "contains":
                return self.name_like(v["table"], v["column"], v["value"], col, bool(v.get("any_order")))
            if isinstance(v["value"], list):
                return f"{col} IN ({', '.join(one(x) for x in v['value'])})"
            return f"{col} = {one(v['value'])}"

        values = plan.get("values") or []
        if values:
            # Nhiều cụm cùng một cột ("nam và nữ") là "một trong các giá trị", ghi gộp thành IN — ghi rời từng "= …"
            # thì đọc như AND (gioiTinh = 'Nam' AND gioiTinh = 'Nữ' không ra dòng nào).
            merged: dict[tuple, dict] = {}
            for v in values:
                key = (v["table"], v["column"]) if v.get("match") != "contains" else (v["table"], v["column"], id(v))
                if key in merged:
                    m = merged[key]
                    have = m["value"] if isinstance(m["value"], list) else [m["value"]]
                    more = v["value"] if isinstance(v["value"], list) else [v["value"]]
                    merged[key] = {**m, "phrase": f'{m["phrase"]}", "{v["phrase"]}',
                                   "value": have + [x for x in more if value_key(x) not in {value_key(y) for y in have}]}
                else:
                    merged[key] = v
            lines.append("- Lọc: " + " ; ".join(f'"{v["phrase"]}" → {cond(v)}' for v in merged.values()))
        for c in plan.get("comparisons") or []:
            t = self.tables.get(c["table"])
            col = t.column(c["column"]) if t else None
            one = col.literal if col else _lit
            vals = c["value"] if isinstance(c["value"], list) else [c["value"]]
            rhs = f"({', '.join(one(x) for x in vals)})" if c["op"] == "NOT IN" else one(vals[0])
            lines.append(f'- Lọc (phép so): "{c.get("phrase", "")}" → {c["table"]}.{c["column"]} {c["op"]} {rhs}')
        if plan.get("group_by"):
            lines.append("- Chia nhóm: GROUP BY " + ", ".join(
                f'{g["table"]}.{g["column"]}' + (f' (gom theo {g["grain"]})' if g.get("grain") else "")
                for g in plan["group_by"]))
        calc = plan.get("calc") or {}
        if calc.get("type") == "percent_of_total":
            of = calc.get("of") or {}
            lines.append("- Phép tính: thêm cột ti_trong_phan_tram = chỉ tiêu * 100 / tổng chỉ tiêu của MỌI nhóm "
                         "(sum(...) OVER ())" + (f'; tính theo từng {of["table"]}.{of["column"]} rồi mới lọc lấy nhóm được '
                                                 "hỏi (tổng phải là tổng mọi nhóm)" if of.get("table") else ""))
        elif calc.get("type") == "change_vs_previous":
            lines.append("- Phép tính: so mỗi kỳ với kỳ liền trước — cột ky_truoc, chenh_lech, ti_le_thay_doi_phan_tram "
                         "(lagInFrame theo cột kỳ / năm), xếp theo kỳ tăng dần")
        if plan.get("columns"):
            # Phiếu liệt kê của luồng view: các cột cần hiển thị, không gom nhóm, không phép đếm.
            lines.append("- Liệt kê: SELECT " + ", ".join(f'{g["table"]}.{g["column"]}' for g in plan["columns"])
                         + " (có thể thêm cột nhận diện cần thiết), không GROUP BY.")
        if plan.get("order"):
            lines.append(f'- Sắp xếp: theo chỉ tiêu, {"giảm dần" if plan["order"] == "desc" else "tăng dần"}'
                         + (f'; lấy {plan["top_n"]} nhóm đầu, gồm cả nhóm bằng số (LIMIT {plan["top_n"]} WITH TIES)'
                            if plan.get("top_n") else ""))
        for v in plan.get("invalid_values") or []:
            lines.append(f'- Không có trong dữ liệu: "{v["phrase"]}" → {cond(v)}. '
                         f'{v.get("problem", "")} Vẫn lọc đúng giá trị này, không bỏ điều kiện.')

        keep = set(tables)
        joins = [f"{r.from_table}.{r.from_column} = {r.to_table}.{r.to_column}" for r in self.relationships
                 if r.from_table in keep and r.to_table in keep]
        if joins:
            lines.append("- JOIN: " + " ; ".join(joins))
        elif len(tables) > 1:
            lines.append("- JOIN: chưa có quan hệ đã duyệt giữa các bảng này — tự suy từ schema.")
        return "\n".join(lines)

    def render_joins(self, tables: list[str] | None = None) -> str:
        keep = set(tables) if tables is not None else None
        rows = [r.render() for r in self.relationships
                if keep is None or (r.from_table in keep and r.to_table in keep)]
        return "\n".join(rows) if rows else "Chưa có quan hệ nào được duyệt."

    # ── tra cứu để kiểm kết quả LLM ─────────────────────────────────────────
    def metric_names(self) -> list[str]:
        return [m["name"] for t in self.tables.values() for m in t.metrics if m.get("name") and m.get("expr")]

    def metric(self, name: str) -> tuple[DictTable, dict] | None:
        for t in self.tables.values():
            for m in t.metrics:
                if m.get("name") == name and m.get("expr"):
                    return t, m
        return None

    def check_value(self, table: str, column: str, value: Any) -> str | None:
        """None nếu giá trị dùng được; ngược lại là lý do, viết để gửi lại cho LLM sửa."""
        problem = self.value_problem(table, column, value)
        return problem[1] if problem else None

    def value_problem(self, table: str, column: str, value: Any) -> tuple[str, str, list[Any]] | None:
        """
        (loại, lý do, mã thật) khi giá trị không dùng được nguyên như vậy:
          - "missing_column": bảng không có cột này — điều kiện vô nghĩa, phải bỏ;
          - "not_in_list": giá trị ngoài danh sách đóng — có thể câu hỏi hỏi đúng thứ chưa có dữ liệu ("khoá 2011");
          - "alias": LLM ghi cách gọi ("CNTT") thay cho mã thật — mã thật ở phần tử thứ ba.
        """
        t = self.tables.get(table)
        if t is None:
            return None  # bảng chưa khai: không có gì để đối chiếu
        c = t.column(column)
        if c is None:
            return "missing_column", f"Bảng {table} không có cột {column}.", []
        key = value_key(value)
        allowed = c.enum_values()
        if allowed and key not in {value_key(v) for v in allowed} and key not in c.value_aliases:
            shown = " | ".join(_lit(v) for v in allowed[:20])
            return "not_in_list", f"Giá trị {_lit(value)} không có trong danh sách đóng của {table}.{column}: {shown}.", []
        # Cột không đóng thì không biết hết giá trị, nhưng vẫn bắt được lỗi hay gặp nhất:
        # LLM ghi cách gọi ("CNTT") thay cho giá trị thật ("7480201").
        amap = self.aliases_of(table, column)
        if key not in c.value_aliases and key not in {value_key(x) for cs in amap.values() for x in cs}:
            codes = list(dict.fromkeys(code for name, cs in amap.items() if normalize(name) == normalize(key) for code in cs))
            if codes:
                real = ", ".join(_lit(code, c.numeric) for code in codes)
                return ("alias", f"{_lit(value)} là cách gọi, không phải giá trị thật của {table}.{column}. "
                                 f"Giá trị thật: {real}.", codes)
        return None

    def equivalent_columns(self, table: str, column: str) -> set[tuple[str, str]]:
        """Cột cùng nghĩa qua quan hệ đã duyệt: lọc SinhVien.maNganh hay Nganh.ma là như nhau."""
        out = {(table, column)}
        for r in self.relationships:
            if (r.from_table, r.from_column) == (table, column):
                out.add((r.to_table, r.to_column))
            if (r.to_table, r.to_column) == (table, column):
                out.add((r.from_table, r.from_column))
        return out

    def entity_columns(self, table: str) -> tuple[str | None, str | None]:
        """(cột khoá chính, cột nhãn) của bảng theo vai trò đã khai — SinhVien → (ma, ten)."""
        t = self.tables.get(table)
        if t is None:
            return None, None
        keys = [c.name for c in t.columns if c.semantic_role == "key" and c.name not in ("_id", "externalId")
                and not c.name.endswith("Id")]
        key = "ma" if "ma" in keys else (keys[0] if keys else None)
        label = next((c.name for c in t.columns if c.semantic_role == "label"), None)
        return key, label

    # ── chủ đề + điều kiện mặc định ──────────────────────────────────────────
    def subject_for(self, metric: str | None, tables: list[str], used: set[str] | None = None) -> dict | None:
        """
        Chủ đề của câu hỏi: có chỉ tiêu thì là chủ đề nhận bảng của chỉ tiêu làm bảng chính. Không có chỉ tiêu (câu liệt
        kê) thì là chủ đề có bảng chính trong kế hoạch VÀ chứa được mọi bảng đã khai của kế hoạch: "danh sách sinh viên
        nữ ngành CNTT" (SinhVien + Nganh) là Hồ sơ sinh viên, không phải Danh mục (Nganh là bảng chính của Danh mục nhưng
        Danh mục không chứa SinhVien). Nhiều chủ đề cùng thoả (LLM chọn thừa LopHanhChinhSinhVien nên Lớp hành chính
        cũng chứa đủ) thì giữ chủ đề có bảng chính được kế hoạch dùng thật (`used`: bảng có điều kiện lọc / chia nhóm).
        Vẫn còn nhiều, hoặc không có, thì không đoán.
        """
        found = self.metric(metric) if metric else None
        if found:
            return next((s for s in self.subjects if found[0].name in s["base_tables"]), None)
        need = {t for t in tables if t in self.tables}
        hits = [s for s in self.subjects if set(s["base_tables"]) & need
                and need <= set(s["base_tables"]) | set(s["tables"])]
        if len(hits) > 1 and used:
            hits = [s for s in hits if set(s["base_tables"]) & used]
        return hits[0] if len(hits) == 1 else None

    @staticmethod
    def release_word(subject: dict | None, texts: list[str]) -> str | None:
        """Từ nhả mặc định của chủ đề có trong câu hỏi ("toàn bộ", "tất cả"…), hoặc None."""
        if not subject:
            return None
        q = " ".join(f" {normalize(t)} " for t in texts if t)
        return next((w for w in subject.get("release_words") or [] if normalize(w) and f" {normalize(w)} " in q), None)

    def subject_defaults(self, plan: dict, texts: list[str]) -> tuple[dict | None, list[dict], list[str]]:
        """
        Điều kiện mặc định của chủ đề cần THÊM vào kế hoạch, kiểu conditionally_filter … unless của Looker.
        Trả (chủ đề, các điều kiện thêm dạng phần tử của plan["values"], lý do nhả từng điều kiện để ghi log / popup).

        Nhả (không áp) khi:
          - câu hỏi có từ nhả mặc định của chủ đề ("toàn bộ", "tất cả"…);
          - chỉ tiêu nằm trong danh sách miễn (so_sv_toan_bo đếm mọi trạng thái);
          - kế hoạch đã nói về đúng cột đó: có điều kiện lọc / chia nhóm trên cột (hỏi "đã thôi học", "theo trạng thái"),
            chỉ tiêu tự lọc cột đó (so_sv_thoi_hoc) hoặc tự tính trên cột đó (ty_le_thoi_hoc), quy tắc dùng cột đó;
          - câu hỏi tra một đối tượng cụ thể (lọc theo mã / tên của bảng chính: "số điện thoại của Hoàng Nam") — người
            được hỏi đã ra trường thì vẫn phải tìm thấy.
        """
        metric = plan.get("metric")
        used_tables = {v["table"] for v in (plan.get("values") or []) + (plan.get("invalid_values") or [])}
        used_tables |= {g["table"] for g in plan.get("group_by") or []}
        subject = self.subject_for(metric, plan.get("tables") or [], used_tables)
        if not subject or not subject.get("default_filters"):
            return subject, [], []
        label = subject["label"]
        if plan.get("scope_all"):
            # Luồng chủ đề: AI ghi trong phiếu là câu hỏi nói rõ tính toàn bộ, kèm cụm chữ của câu hỏi (như người dùng
            # Looker tự đặt bộ lọc trên cột của conditionally_filter) — không so từ khoá.
            return subject, [], [f'câu hỏi nói rõ phạm vi toàn bộ ("{plan["scope_all"]}") — bỏ điều kiện mặc định của '
                                 f'chủ đề "{label}"']
        word = self.release_word(subject, texts)
        if word:
            return subject, [], [f'câu hỏi có "{word}" — bỏ điều kiện mặc định của chủ đề "{label}"']
        if metric and metric in (subject.get("exempt_metrics") or []):
            return subject, [], [f'chỉ tiêu {metric} được miễn điều kiện mặc định của chủ đề "{label}"']
        values = (plan.get("values") or []) + (plan.get("invalid_values") or [])
        for t in subject["base_tables"]:
            ident = {c for c in self.entity_columns(t) if c}
            hit = next((v for v in values if v["table"] == t and v["column"] in ident), None)
            if hit:
                return subject, [], [f'câu hỏi tra đối tượng cụ thể ("{hit.get("phrase", "")}") — '
                                     f'không áp điều kiện mặc định của chủ đề "{label}"']

        used: set[tuple[str, str]] = {(v["table"], v["column"]) for v in values}
        used |= {(g["table"], g["column"]) for g in plan.get("group_by") or []}
        rule = self.rule(plan["rule"]) if plan.get("rule") else None
        used |= {(c["table"], c["column"]) for c in (rule or {}).get("conditions", [])}
        found = self.metric(metric) if metric else None
        if found:
            mt, m = found
            used |= {(c["table"], c["column"]) for c in self.default_conditions(metric)}
            used |= {(c["table"], c["column"]) for c in self.default_comparisons(metric)}
            for name in m.get("default_filters") or []:  # điều kiện viết tay: tìm tên cột trong biểu thức
                f = next((f for f in mt.filters if f.get("name") == name), None) or {}
                used |= {(mt.name, c.name) for c in mt.columns if re.search(rf"\b{re.escape(c.name)}\b", f.get("expr") or "")}
            used |= {(mt.name, c.name) for c in mt.columns if re.search(rf"\b{re.escape(c.name)}\b", m.get("expr") or "")}
        talked = set()
        for t, c in used:
            talked |= self.equivalent_columns(t, c)

        added, notes = [], []
        for ref in subject["default_filters"]:
            t = self.tables.get(ref["table"])
            f = next((f for f in (t.filters if t else []) if f.get("name") == ref["filter"]), None)
            conds = [c for c in (f or {}).get("conditions") or [] if c.get("column") and c.get("op") in ("=", "IN")
                     and c.get("values")]
            if not conds:
                continue
            busy = [c["column"] for c in conds if (t.name, c["column"]) in talked]
            if busy:
                notes.append(f'kế hoạch đã nói về {t.name}.{", ".join(busy)} — nhả điều kiện mặc định '
                             f'{ref["filter"]} của chủ đề "{label}"')
                continue
            for c in conds:
                vals = c["values"]
                added.append({"phrase": f'mặc định của chủ đề "{label}"', "table": t.name, "column": c["column"],
                              "value": vals[0] if len(vals) == 1 else list(vals), "source": "default",
                              "filter": ref["filter"], "subject": label})
        return subject, added, notes

    def is_person_name(self, table: str, column: str) -> bool:
        """Cột họ tên người (nhãn + thông tin cá nhân): người hỏi hay gõ lộn thứ tự ("nam hoàng" cho "… Hoàng Nam")."""
        t = self.tables.get(table)
        c = t.column(column) if t else None
        return bool(c and c.is_pii and c.semantic_role == "label")

    def name_like(self, table: str, column: str, value: Any, col_ref: str, any_order: bool = False) -> str:
        """
        Điều kiện "chứa" cho cột chữ tự do. any_order (đặt ở node schema khi khớp liền không ra ai, chỉ cho cột họ tên
        người): mỗi chữ một ILIKE, không cần đúng thứ tự — "nam hoàng" tìm được "… Hoàng Nam".
        """
        words = str(value).strip("%").split()
        if any_order and self.is_person_name(table, column) and len(words) > 1:
            return " AND ".join(f"{col_ref} ILIKE {_lit('%' + w + '%')}" for w in words)
        return f"{col_ref} ILIKE {_lit('%' + str(value).strip('%') + '%')}"

    def is_free_text(self, table: str, column: str, value: Any) -> bool:
        """
        Cột chữ tự do (họ tên, tên môn, tên lớp): người hỏi hiếm khi gõ đủ nguyên văn ("minh quang" chứ không phải
        "Nguyễn Minh Quang") nên lọc theo kiểu "chứa" (ILIKE) thay cho so bằng.
        """
        t = self.tables.get(table)
        c = t.column(column) if t else None
        if c is None or not isinstance(value, str) or c.numeric or c.enum_values() or value in c.value_aliases:
            return False
        return c.semantic_role == "label" or c.is_pii

    # ── quét câu hỏi ────────────────────────────────────────────────────────
    @cached_property
    def _lexicon(self) -> dict[tuple[str, str], list[tuple]]:
        """
        Từ vựng để quét câu hỏi, chỉ mục theo (kiểu so, từ đầu). Mỗi mục: (kiểu so, khoá, độ dài, loại, đã khai, đích).
          - cách gọi giá trị admin khai → loại "value", đã khai;
          - chữ của giá trị trong danh sách đóng ("Xuất sắc", "Đang học") → "value", chưa khai. Bỏ giá trị số và giá trị
            ngắn dưới 4 ký tự ("Khá", "Nam", "CLC" dễ trùng chữ thường); giá trị một từ phải trùng cả dấu ("Giỏi" ≠ "giới");
          - cách gọi bảng / cột / chỉ tiêu / điều kiện lọc → "term": không sinh điều kiện, chỉ chiếm chỗ để cụm dài
            hơn thắng ("điểm trung bình hệ 4" không bị đọc thành học lực "Trung bình").
        Cụm nhiều từ so theo bỏ dấu + gộp phụ âm đầu (chịu lỗi chính tả); cụm một từ so bỏ dấu, không gộp.
        """
        index: dict[tuple[str, str], list[tuple]] = {}

        def add(text: str, kind: str, explicit: bool, target: tuple | None, min_len: int = 3) -> None:
            norm = normalize(text)
            words = norm.split()
            if len(norm) < min_len or not words:
                return
            if len(words) > 1:
                mode, key = "phon", tuple(_phon(w) for w in words)
            elif explicit or kind == "term":
                mode, key = "norm", (words[0],)
            else:
                mode, key = "exact", (unicodedata.normalize("NFC", str(text)).strip().lower(),)
                if len(_WORD.findall(key[0])) != 1:
                    return
            # Chữ có dấu admin gõ, để không khớp "năm" (người dùng gõ có dấu) với cách gọi "sinh viên nam". Cụm admin gõ
            # không dấu ("cntt udu") thì để None — không so dấu.
            words_raw = tuple(w.lower() for w in _WORD.findall(unicodedata.normalize("NFC", str(text))))
            surface = words_raw if any(normalize(w) != w for w in words_raw) and len(words_raw) == len(words) else None
            index.setdefault((mode, key[0]), []).append((mode, key, len(norm), kind, explicit, target, surface))

        for r in self.rules:  # "cận xuất sắc" phải chiếm chỗ trước giá trị "Xuất sắc" nằm bên trong
            for syn in [r.get("label") or ""] + (r.get("synonyms") or []):
                add(syn, "term", True, None)
        for tname, t in self.tables.items():
            for syn in t.synonyms + ([t.display_name] if t.display_name else []):
                add(syn, "term", True, None)
            for item in t.filters + t.metrics:
                for syn in item.get("synonyms") or []:
                    add(syn, "term", True, None)
            for c in t.columns:
                if c.is_pii and PII_PROTECTION:
                    continue
                for syn in c.synonyms:
                    add(syn, "term", True, None)
                for name, codes in self.aliases_of(tname, c.name).items():
                    add(name, "value", True, (tname, c.name, codes))
                for v in c.enum_values():
                    if isinstance(v, (int, float)) or normalize(str(v)).replace(" ", "").isdigit():
                        continue
                    add(str(v), "value", False, (tname, c.name, [v]), min_len=4)
        return index

    def is_term(self, text: str) -> bool:
        """Cụm chỉ là cách gọi bảng / cột / chỉ tiêu / điều kiện ("ngành", "sinh viên"), không phải một giá trị."""
        words = normalize(text).split()
        if not words:
            return False
        mode, key = ("phon", tuple(_phon(w) for w in words)) if len(words) > 1 else ("norm", (words[0],))
        return any(e[1] == key and e[3] == "term" for e in self._lexicon.get((mode, key[0]), ()))

    def scan(self, question: str) -> list[ScanHit]:
        """
        Mọi cụm trong câu hỏi khớp giá trị của từ điển, không chồng lên nhau, cụm dài thắng trước.
        "sinh viên ngành cntt udu khoá 2023" → "cntt udu" (Nganh.ma = 7480201_UDU) và "khoá 2023" (KhoaNganh.namBatDau).
        """
        toks = question_tokens(question)
        seqs = {"exact": [w[1] for w in toks], "norm": [w[2] for w in toks], "phon": [w[3] for w in toks]}
        cands: dict[tuple[int, int], list[tuple]] = {}
        for i in range(len(toks)):
            for mode, seq in seqs.items():
                for e in self._lexicon.get((mode, seq[i]), ()):
                    j = i + len(e[1])
                    if tuple(seq[i:j]) != e[1]:
                        continue
                    # "điểm trung bình", "điểm giỏi": sau chữ "điểm" là điểm số, không phải loại học lực.
                    if e[3] == "value" and not e[4] and i > 0 and seqs["norm"][i - 1] == "diem":
                        continue
                    if e[3] == "value" and _tone_clash(toks[i:j], e[6]):
                        continue
                    cands.setdefault((i, j), []).append(e)

        def rank(item):
            (i, _), es = item
            values = [e for e in es if e[3] == "value"]
            return -max(e[2] for e in es), not values, not any(e[4] for e in values), i

        taken = [False] * len(toks)
        hits = []
        for (i, j), es in sorted(cands.items(), key=rank):
            if any(taken[i:j]):
                continue
            taken[i:j] = [True] * (j - i)
            values = [e for e in es if e[3] == "value"]
            if not values:
                continue
            declared = [e for e in values if e[4]]
            merged: dict[tuple[str, str], list[Any]] = {}
            for e in declared or values:
                codes = merged.setdefault((e[5][0], e[5][1]), [])
                codes += [x for x in e[5][2] if x not in codes]
            hits.append(ScanHit(i, j, " ".join(w[0] for w in toks[i:j]),
                                [(t, c, codes) for (t, c), codes in merged.items()], bool(declared)))
        return sorted(hits, key=lambda h: h.start)

    # ── bảng cầu nối ────────────────────────────────────────────────────────
    def bridge(self, tables: list[str]) -> list[str]:
        """
        Bảng phải thêm để nối các bảng đã chọn với nhau qua quan hệ đã duyệt.
        Mỗi bảng chưa nối được thì đi đường ngắn nhất (BFS) từ cụm đã nối tới nó,
        ga nào nằm trên đường mà chưa được chọn thì thêm vào.
        """
        graph: dict[str, set[str]] = {}
        for r in self.relationships:
            graph.setdefault(r.from_table, set()).add(r.to_table)
            graph.setdefault(r.to_table, set()).add(r.from_table)
        targets = [t for t in tables if t in graph]
        if len(targets) < 2:
            return []
        connected, added = {targets[0]}, []
        for target in targets[1:]:
            if target in connected:
                continue
            prev: dict[str, str | None] = {n: None for n in connected}
            queue = deque(connected)
            while queue and target not in prev:
                node = queue.popleft()
                for nxt in graph[node]:
                    if nxt not in prev:
                        prev[nxt] = node
                        queue.append(nxt)
            if target not in prev:
                logger.info("[Dictionary] không có đường nối %s với %s qua quan hệ đã duyệt", target, sorted(connected))
                continue
            node = target
            while node is not None and node not in connected:
                connected.add(node)
                if node not in tables:
                    added.append(node)
                node = prev[node]
        return added

    def alias_lookup(self, phrase: str, prefer_table: str | None = None) -> tuple[str, str, list[str], int] | None:
        """
        (bảng, cột, mã, độ dài cách gọi) của cách gọi đã khai dài nhất nằm trọn trong cụm từ —
        "ngành cntt clc" khớp "cntt clc" chứ không phải "cntt". None nếu không khớp, hoặc cùng độ dài
        mà trỏ về nhiều cột khác nhau (không đoán, để nguyên lựa chọn của LLM).
        """
        p = f" {normalize(phrase)} "
        best_len, hits = 0, []
        for tname, t in self.tables.items():
            for c in t.columns:
                if c.is_pii and PII_PROTECTION:
                    continue
                for name, codes in self.aliases_of(tname, c.name).items():
                    n = normalize(name)
                    if len(n) < 3 or f" {n} " not in p or len(n) < best_len:
                        continue
                    if len(n) > best_len:
                        best_len, hits = len(n), []
                    hits.append((tname, c.name, codes))
        if not hits:
            return None
        if prefer_table:
            same = [h for h in hits if h[0] == prefer_table]
            hits = same or hits
        targets = {(h[0], h[1]) for h in hits}
        if len(targets) > 1:
            return None
        codes = list(dict.fromkeys(code for h in hits for code in h[2]))
        return hits[0][0], hits[0][1], codes, best_len

    def default_conditions(self, metric: str) -> list[dict]:
        """Điều kiện "luôn lọc" của chỉ tiêu, tách theo cột: [{filter, expr, table, column, values}]."""
        found = self.metric(metric)
        if not found:
            return []
        table, m = found
        out = []
        for name in m.get("default_filters") or []:
            f = next((f for f in table.filters if f.get("name") == name), None)
            if not f:
                continue
            for c in f.get("conditions") or []:  # điều kiện viết tay (mode raw) thì không tách được
                if c.get("column") and c.get("op") in ("=", "IN"):
                    out.append({"filter": name, "expr": f.get("expr", ""), "table": table.name,
                                "column": c["column"], "values": c.get("values") or []})
        return out

    def default_comparisons(self, metric: str) -> list[dict]:
        """Điều kiện "luôn lọc" dạng so sánh (soLanHoc > 1): [{filter, table, column, op, value}] — để lint kiểm."""
        found = self.metric(metric)
        if not found:
            return []
        table, m = found
        out = []
        for name in m.get("default_filters") or []:
            f = next((f for f in table.filters if f.get("name") == name), None)
            for c in (f or {}).get("conditions") or []:
                if c.get("column") and c.get("op") in (">", ">=", "<", "<=", "!=") and c.get("values"):
                    out.append({"filter": name, "table": table.name, "column": c["column"], "op": c["op"],
                                "value": c["values"][0]})
        return out

    def metric_match_length(self, name: str, question: str) -> int:
        """Số từ của cụm (tên / cách gọi) dài nhất của chỉ tiêu nằm liền nguyên trong câu hỏi; 0 nếu không cụm nào."""
        found = self.metric(name)
        if not found:
            return 0
        m = found[1]
        q = [w[3] for w in question_tokens(question)]
        best = 0
        for ph in [m.get("label") or ""] + (m.get("synonyms") or []):
            key = [_phon(w) for w in normalize(ph or "").split()]
            if len(key) >= 2 and len(key) > best and any(q[i:i + len(key)] == key for i in range(len(q) - len(key) + 1)):
                best = len(key)
        return best

    def phrase_in_question(self, phrases: list[str], question: str) -> bool:
        """Có cụm nào (≥ 2 từ) nằm liền nguyên trong câu hỏi không — so bỏ dấu + gộp phụ âm đầu."""
        q = [w[3] for w in question_tokens(question)]
        for ph in phrases:
            key = [_phon(w) for w in normalize(ph or "").split()]
            if len(key) >= 2 and any(q[i:i + len(key)] == key for i in range(len(q) - len(key) + 1)):
                return True
        return False

    # ── quy tắc có điều kiện ─────────────────────────────────────────────────
    def rule_names(self) -> list[str]:
        return [r["name"] for r in self.rules]

    def rule(self, name: str) -> dict | None:
        return next((r for r in self.rules if r["name"] == name), None)

    @staticmethod
    def rule_tables(rule: dict) -> list[str]:
        return list(dict.fromkeys(c["table"] for c in rule["conditions"]))

    @staticmethod
    def rule_condition_text(rule: dict) -> str:
        joiner = " AND " if rule.get("combine", "AND") == "AND" else " OR "
        return joiner.join(f"{c['table']}.{c['expr']}" for c in rule["conditions"])

    def render_rules(self, tables: set[str] | None = None) -> str:
        """Quy tắc có điều kiện in vào phiếu; `tables` thì chỉ in quy tắc mà mọi bảng của nó nằm trong tập đó (view)."""
        lines = []
        for r in self.rules:
            if tables is not None and not set(self.rule_tables(r)) <= tables:
                continue
            text = f'- {r["name"]} "{r["label"]}": {self.rule_condition_text(r)}. Khi thoả: {r["outcome_true"]}.'
            if r.get("outcome_false"):
                text += f" Khi không thoả: {r['outcome_false']}."
            if r.get("synonyms"):
                text += f" Gọi là: {', '.join(r['synonyms'])}."
            if r.get("examples"):
                text += f" Câu hỏi mẫu: {' / '.join(r['examples'][:3])}."
            if r.get("description"):
                text += f" {_sentence(r['description'])}"
            lines.append(text)
        return "\n".join(lines) if lines else "Không có."

    def _column_label(self, table: str, column: str) -> str:
        t = self.tables.get(table)
        c = t.column(column) if t else None
        return (c.display_name if c and c.display_name else column)

    def evaluate_rule(self, rule: dict, row: dict) -> tuple[bool | None, str]:
        """So một dòng kết quả với điều kiện quy tắc bằng code — LLM không tự phán ngưỡng."""
        values = {str(k).lower(): v for k, v in row.items()}
        results, details = [], []
        for c in rule["conditions"]:
            label = self._column_label(c["table"], c["column"])
            if c["column"].lower() not in values:
                return None, f"kết quả truy vấn không có cột {c['column']}"
            ok = _compare(values[c["column"].lower()], c["op"], c.get("values") or [])
            if ok is None:
                return None, f"{label} của đối tượng không có giá trị"
            results.append(ok)
            details.append(f"{label} = {values[c['column'].lower()]}, điều kiện {c['expr']} → {'đúng' if ok else 'sai'}")
        verdict = all(results) if rule.get("combine", "AND") == "AND" else any(results)
        return verdict, "; ".join(details)

    def answer_notes(self, plan: dict, rows: list[dict] | None = None) -> list[str]:
        """Câu bắt buộc phải có trong câu trả lời: ghi chú của chỉ tiêu, giá trị không có trong dữ liệu,
        kết luận theo quy tắc (câu hỏi về một đối tượng thì code tự so ngưỡng)."""
        notes = []
        rule = self.rule(plan["rule"]) if plan.get("rule") else None
        if rule:
            text = self.rule_condition_text(rule)
            if plan.get("rule_mode") != "entity":
                notes.append(f'Số liệu này là các trường hợp "{rule["outcome_true"]}" theo quy tắc '
                             f'"{rule["label"]}" ({text}).')
            elif not rows:
                notes.append(f'Không tìm thấy dữ liệu của đối tượng được hỏi, nên không kết luận được theo quy tắc '
                             f'"{rule["label"]}". Không được tự suy kết luận.')
            elif len(rows) > 1:
                notes.append(f"Kết quả có {len(rows)} dòng, hệ thống không tự kết luận theo quy tắc "
                             f'"{rule["label"]}". Không được tự suy kết luận.')
            else:
                verdict, detail = self.evaluate_rule(rule, rows[0])
                if verdict is None:
                    notes.append(f'Không đủ dữ liệu để kết luận theo quy tắc "{rule["label"]}" ({detail}). '
                                 "Không được tự suy kết luận.")
                else:
                    outcome = rule["outcome_true"] if verdict else (rule.get("outcome_false")
                                                                     or f'Không thuộc trường hợp "{rule["outcome_true"]}"')
                    notes.append(f'Kết luận (hệ thống đã so với ngưỡng của quy tắc "{rule["label"]}"): {outcome}. '
                                 f"Căn cứ: {detail}. Trả lời đúng kết luận này, không tự đổi.")
            if rule.get("exceptions"):
                notes.append(f"Ngoại lệ phải nhắc trong câu trả lời: {rule['exceptions']}")
        timed = {}
        for c in plan.get("comparisons") or []:
            if c.get("source") == "time" and c.get("time_note"):
                timed.setdefault(c.get("phrase") or "", c["time_note"])
        for phrase, label in timed.items():
            notes.append(f'"{phrase}" được hiểu là {label} (tính theo ngày hôm nay). Câu trả lời phải nói rõ khoảng '
                         "ngày này.")
        calc = (plan.get("calc") or {}).get("type")
        cols = {str(k).lower() for k in (rows[0] if rows else {})}
        if calc == "percent_of_total" and "ti_trong_phan_tram" not in cols:
            calc = None  # SQL không có cột tỉ trọng (không dịch được phép tính) — không bắt câu trả lời nói tỉ trọng
        if calc == "change_vs_previous" and "chenh_lech" not in cols:
            calc = None
        if calc == "percent_of_total":
            notes.append("Cột ti_trong_phan_tram là tỉ trọng (%) của nhóm trên TỔNG mọi nhóm — nêu cả con số và phần trăm.")
        elif calc == "change_vs_previous":
            notes.append("Các cột ky_truoc / chenh_lech / ti_le_thay_doi_phan_tram so mỗi kỳ với kỳ liền trước (dòng đầu "
                         "không có kỳ trước) — nêu rõ tăng hay giảm, bao nhiêu, bao nhiêu phần trăm.")
        names = plan.get("metrics") or ([plan["metric"]] if plan.get("metric") else [])
        found = [f for f in (self.metric(n) for n in names) if f]
        if len(found) > 1:
            # Câu nhiều con số: kết quả có một cột cho mỗi chỉ tiêu — nói rõ cột nào là con số nào để trả lời đủ, đúng tên.
            notes.append("Kết quả có nhiều con số, trả lời ĐỦ từng con số: "
                         + "; ".join(f'cột {m["name"]} là "{m.get("label") or m["name"]}"' for _, m in found) + ".")
        for _, m in found:
            if m.get("answer_note"):
                notes.append(f"Số liệu {m.get('label') or m['name']}: {m['answer_note']}." if len(found) > 1
                             else f"Số liệu này: {m['answer_note']}.")
        for v in plan.get("invalid_values") or []:
            t = self.tables.get(v["table"])
            c = t.column(v["column"]) if t else None
            have = ", ".join(str(x) for x in c.enum_values()) if c else ""
            notes.append(f'Câu hỏi nhắc "{v["phrase"]}" nhưng dữ liệu không có giá trị này'
                         + (f" (chỉ có: {have})" if have else "")
                         + f'. Phải nói rõ là chưa có dữ liệu cho "{v["phrase"]}", không được trả lời là 0.')
        return notes

    def keyword_hits(self, question: str) -> list[str]:
        """Bảng có cách gọi xuất hiện nguyên văn (bỏ dấu, không phân biệt hoa thường) trong câu hỏi."""
        q = f" {normalize(question)} "
        hits = []
        for name, t in self.tables.items():
            for phrase in t.phrases():
                p = normalize(phrase)
                if len(p) >= 3 and f" {p} " in q:
                    hits.append(name)
                    break
        return hits


def estimate_tokens(text: str) -> int:
    # Tiếng Việt có dấu khoảng 3 ký tự một token với tokenizer của OpenAI — đủ cho việc so ngưỡng.
    return len(text) // 3


async def _load_label_aliases(domain: str, tables: dict[str, DictTable],
                              known: dict[tuple[str, str], set[str]] | None = None) -> dict[tuple[str, str], dict[str, list[Any]]]:
    """
    Bảng có cột khoá (giá trị không trùng) + cột nhãn: tên → mã, để "Công nghệ Thông tin định hướng ứng dụng" khớp
    7480201_UDU như một cách gọi. Chỉ lấy tên từ 2 từ, 6 ký tự trở lên; bảng quá 5.000 tên thì bỏ. Lỗi thì bỏ qua.
    """
    from utils import dictionary_queries as dq  # import muộn: tránh vòng import khi nạp module

    out: dict[tuple[str, str], dict[str, list[Any]]] = {}
    for t in tables.values():
        label = next((c for c in t.columns if c.semantic_role == "label" and not c.is_pii), None)
        if label is None:
            continue
        keys = [c for c in t.columns if c.semantic_role == "key" and not c.is_pii and c is not label
                and c.name not in ("_id", "externalId") and not c.name.endswith("Id")]  # bỏ khoá kỹ thuật
        keys.sort(key=lambda c: c.name != "ma")  # cột mã chính (ma) trước các mã phụ (maDmTrinhDo…)
        for key in keys:
            try:
                ti, ki, li = dq.ident(domain, t.name), dq.ident(domain, key.name), dq.ident(domain, label.name)
                total, distinct = (await dq.run(domain, f"SELECT count(*), count(DISTINCT {ki}) FROM {ti}"))[0]
                if not total or int(total) != int(distinct) or int(total) > 5000:
                    continue  # không phải khoá của bảng (LopHanhChinh.maNganh) hoặc bảng quá lớn
                rows = await dq.run(domain, f"SELECT {li}, {ki} FROM {ti} WHERE {li} IS NOT NULL AND {ki} IS NOT NULL")
            except Exception as exc:
                logger.warning("[Dictionary] không đọc được tên của %s.%s: %s", t.name, key.name, exc)
                break
            names: dict[str, list[Any]] = {}
            if known is not None:
                known[(t.name, label.name)] = {normalize(str(name)) for name, _ in rows}
            for name, code in rows:
                name = str(name).strip()
                if len(name.split()) >= 2 and len(normalize(name)) >= 6:
                    names.setdefault(name, []).append(code)
            if names:
                out[(t.name, key.name)] = names
            break
    return out


async def load_dictionary(domain: str) -> Dictionary | None:
    """Từ điển của domain, None nếu chưa khai bảng nào. Cache _CACHE_TTL giây."""
    now = time.monotonic()
    cached = _cache.get(domain)
    if cached and now - cached[0] < _CACHE_TTL:
        return cached[1] if cached[1].tables else None

    async with get_internal_db_context() as db:
        datasets = (await db.execute(
            select(DatasetDictionary).where(DatasetDictionary.domain == domain).order_by(DatasetDictionary.id)
        )).scalars().all()
        ids = [d.id for d in datasets]
        columns = (await db.execute(
            select(ColumnDictionary).where(ColumnDictionary.dataset_id.in_(ids))
            .order_by(ColumnDictionary.dataset_id, ColumnDictionary.position)
        )).scalars().all() if ids else []
        relationships = (await db.execute(
            select(RelationshipContract).where(RelationshipContract.domain == domain,
                                               RelationshipContract.status == "approved")
            .order_by(RelationshipContract.id)
        )).scalars().all()
        rules = (await db.execute(
            select(ExpertRule).where(ExpertRule.domain == domain).order_by(ExpertRule.id)
        )).scalars().all()
        subjects = (await db.execute(
            select(SubjectArea).where(SubjectArea.domain == domain).order_by(SubjectArea.id)
        )).scalars().all()
        examples = (await db.execute(
            select(ViewExample).where(ViewExample.domain == domain).order_by(ViewExample.id)
        )).scalars().all()

    by_dataset: dict[int, list[DictColumn]] = {}
    for c in columns:
        by_dataset.setdefault(c.dataset_id, []).append(DictColumn(
            name=c.column_name, display_name=c.display_name, data_type=c.data_type,
            semantic_role=c.semantic_role, description=c.description, unit=c.unit,
            synonyms=c.synonyms or [], aggregations=c.aggregations or [], is_pii=c.is_pii,
            is_enum=c.is_enum, sample_values=c.sample_values or [], value_aliases=c.value_aliases or {},
        ))
    tables = {
        d.dataset_name: DictTable(
            name=d.dataset_name, display_name=d.display_name, grain=d.grain, description=d.description,
            business_group=d.business_group, time_column=d.time_column, synonyms=d.synonyms or [],
            columns=by_dataset.get(d.id, []), filters=d.filters or [], metrics=d.metrics or [],
            period={"table": d.period_table or d.dataset_name, "column": d.period_column, "kind": d.period_kind}
            if d.period_column and d.period_kind else None,
        )
        for d in datasets
    }
    rels = [Relationship(r.from_table, r.from_column, r.to_table, r.to_column, r.cardinality) for r in relationships]
    rule_dicts = [{"name": r.name, "label": r.label, "description": r.description, "conditions": r.conditions or [],
                   "combine": r.combine, "outcome_true": r.outcome_true, "outcome_false": r.outcome_false,
                   "exceptions": r.exceptions, "synonyms": r.synonyms or [], "examples": r.examples or []}
                  for r in rules if r.conditions]
    subject_dicts = [{"name": s.name, "label": s.label, "description": s.description,
                      "base_tables": [t for t in s.base_tables or [] if t in tables],
                      "tables": [t for t in s.tables or [] if t in tables],
                      "default_filters": s.default_filters or [], "release_words": s.release_words or [],
                      "exempt_metrics": s.exempt_metrics or [], "members": s.members,
                      "instructions": getattr(s, "instructions", None),
                      "access_policy": getattr(s, "access_policy", None) or []} for s in subjects]
    result = Dictionary(domain=domain, tables=tables, relationships=rels, rules=rule_dicts, subjects=subject_dicts)
    for e in examples:
        result.examples.setdefault(e.subject, []).append({"id": e.id, "question": e.question, "query": e.query or {}})
    result.label_aliases = await _load_label_aliases(domain, tables, result.known_labels)
    from semantic.timeframe import load_calendar  # import muộn: timeframe dùng dictionary_queries
    result.calendar = await load_calendar(domain)
    _cache[domain] = (now, result)
    logger.info("[Dictionary] %s: %d bảng, %d quan hệ đã duyệt, %d quy tắc, %d chủ đề", domain, len(tables), len(rels),
                len(rule_dicts), len(subject_dicts))
    return result if tables else None
