"""
Cụm thời gian tương đối ("năm nay", "kỳ này", "kỳ trước", "năm ngoái") → điều kiện lọc, do CODE dịch.

Trước đây LLM tự đoán "năm nay" là gì: từng lọc học kỳ 20251–20253 rồi đếm sinh viên đang đi học thay cho sinh viên mới
nhập học, có lần còn tự thêm "khoá 2023". Nay:
  - "bây giờ" đọc từ bảng lịch (config SEMANTIC_CALENDARS): học kỳ có cờ hiện tại — sang kỳ mới phần mềm đào tạo đổi
    cờ là hệ thống tự theo, không sửa gì;
  - mỗi bảng khai MỘT cột kỳ / năm (trang Semantic Layer, tab Thời gian và grain), chỉ tiêu dùng cột của bảng nó;
  - code dịch theo loại cột: năm (2025) hoặc mã học kỳ (20252).
"""
from __future__ import annotations

import logging
import re
from dataclasses import dataclass, field
from datetime import datetime
from zoneinfo import ZoneInfo

from config import get_settings
from utils.text_norm import normalize

logger = logging.getLogger(__name__)


def local_now() -> datetime:
    """Giờ hiện tại theo múi giờ của ứng dụng (APP_TIMEZONE), không theo giờ máy chủ (UTC). Trả datetime không kèm múi
    giờ để so được với cột ngày giờ trong dữ liệu."""
    try:
        tz = ZoneInfo(get_settings().APP_TIMEZONE)
    except Exception:  # tên múi giờ sai → dùng giờ máy chủ, không làm hỏng câu trả lời
        return datetime.now()
    return datetime.now(tz).replace(tzinfo=None)

# (cụm bỏ dấu, ý nghĩa). Cụm dài đứng trước để "học kỳ này" không bị đọc thành "kỳ này" hai lần.
_PHRASES: list[tuple[str, str]] = sorted([
    ("hoc ky nay", "this_term"), ("ky nay", "this_term"), ("hoc ky hien tai", "this_term"), ("ky hien tai", "this_term"),
    ("hoc ky truoc", "last_term"), ("ky truoc", "last_term"), ("hoc ky vua roi", "last_term"), ("ky vua roi", "last_term"),
    ("nam nay", "this_year"), ("nam hoc nay", "this_year"), ("nam hoc hien tai", "this_year"), ("nam hien tai", "this_year"),
    ("nam ngoai", "last_year"), ("nam truoc", "last_year"), ("nam hoc truoc", "last_year"), ("nam hoc vua roi", "last_year"),
    ("nam kia", "years_ago:2"), ("nam hoc kia", "years_ago:2"),
    ("hoc ky truoc nua", "terms_ago:2"), ("ky truoc nua", "terms_ago:2"),
], key=lambda x: -len(x[0]))

# Khoảng thời gian (như dateRange của Cube): "3 năm gần đây", "2 kỳ gần nhất", "từ năm 2022 đến 2024", "giai đoạn
# 2022–2024". Ý nghĩa ghi dạng chuỗi: last_years:3 / last_terms:2 / years:2022:2024.
# Một mốc lùi N bước (như "3 years ago" của Looker): "3 năm trước", "cách đây 2 kỳ" → years_ago:3 / terms_ago:2 — đúng
# MỘT năm / kỳ, không phải cả khoảng. "trong 3 năm trước" mới là khoảng (như "3 năm gần đây").
# Thứ tự quan trọng: cụm nào khớp trước thì bị xoá khỏi câu, cụm sau không đọc lại ("3 năm trước" không còn bị đọc thành
# "năm trước").
_RECENT = r"(gan day|gan nhat|qua|vua qua|tro lai day|cuoi cung|cuoi)"
_RANGES: list[tuple[re.Pattern, str]] = [
    (re.compile(rf"\b(\d{{1,2}}) (nam hoc|nam) {_RECENT}\b"), "last_years"),
    (re.compile(rf"\b(\d{{1,2}}) (hoc ky|ky) {_RECENT}\b"), "last_terms"),
    (re.compile(r"\btrong (\d{1,2}) (nam hoc|nam) truoc(?: day)?\b"), "last_years"),
    (re.compile(r"\btrong (\d{1,2}) (hoc ky|ky) truoc(?: day)?\b"), "last_terms"),
    (re.compile(r"\b(\d{1,2}) (nam hoc|nam) (?:ve )?truoc(?: day)?\b"), "years_ago"),
    (re.compile(r"\bcach day (\d{1,2}) (nam hoc|nam)\b"), "years_ago"),
    (re.compile(r"\b(\d{1,2}) (hoc ky|ky) (?:ve )?truoc(?: day)?\b"), "terms_ago"),
    (re.compile(r"\bcach day (\d{1,2}) (hoc ky|ky)\b"), "terms_ago"),
    (re.compile(r"\btu (?:nam hoc |nam |khoa )?(\d{4}) (?:den|toi) (?:nam hoc |nam |khoa )?(\d{4})\b"), "years"),
    (re.compile(r"\b(?:giai doan|khoang|thoi ky) (\d{4}) (?:den |toi )?(\d{4})\b"), "years"),
]
# "theo từng năm", "qua các năm", "mỗi học kỳ" → chia nhóm theo cột kỳ / năm (granularity của Cube).
_BY = re.compile(r"\b(?:(?:theo|qua|cua|trong) (?:tung|moi|cac)|tung|moi) (nam hoc|nam|hoc ky|ky)\b")


@dataclass
class Term:
    code: str
    year: int
    start: datetime | None
    main: bool
    label: str
    in_data: bool = True   # False = kỳ hệ thống dựng theo ngày thật, bảng lịch của dữ liệu chưa có


@dataclass
class Calendar:
    terms: list[Term] = field(default_factory=list)   # cũ → mới theo ngày bắt đầu
    current: Term | None = None                        # kỳ hiện tại theo NGÀY THẬT (như Looker / Cube)
    data_current: Term | None = None                   # dữ liệu có đến kỳ nào (kỳ được đánh dấu hiện tại trong dữ liệu)
    from_flag: bool = True                             # False = dữ liệu không đánh dấu kỳ nào, "có đến" đoán theo ngày

    def previous_main(self, term: Term) -> Term | None:
        earlier = [t for t in self.terms if t.main and t.start and term.start and t.start < term.start]
        return earlier[-1] if earlier else None

    def year_label(self, year: int) -> str:
        return f"năm học {year}–{year + 1}"

    def beyond_data(self, kind: str, values: list) -> str | None:
        """Mốc được hỏi nằm sau mốc dữ liệu có đến: "all" = chưa có gì, "some" = chỉ có một phần, None = có đủ."""
        dc = self.data_current
        if dc is None or not values:
            return None
        if kind == "year":
            after = [v for v in values if int(v) > dc.year]
        else:
            later = {t.code for t in self.terms if t.start and dc.start and t.start > dc.start} | \
                {t.code for t in self.terms if not t.in_data}
            after = [v for v in values if str(v) in later]
        return None if not after else "all" if len(after) == len(values) else "some"


async def load_calendar(domain: str) -> Calendar | None:
    """Đọc bảng lịch học kỳ. None nếu domain không khai lịch hoặc đọc lỗi."""
    cfg = get_settings().SEMANTIC_CALENDARS.get(domain)
    if not cfg:
        return None
    from utils import dictionary_queries as dq  # import muộn: tránh vòng import

    i = lambda name: dq.ident(domain, cfg[name])
    try:
        rows = await dq.run(domain, f"SELECT {i('code')}, {i('year')}, {i('start')}, {i('current')}, {i('main')}, "
                                    f"{i('label')} FROM {i('table')} WHERE {i('code')} IS NOT NULL "
                                    f"AND {i('year')} IS NOT NULL ORDER BY {i('start')}")
    except Exception as exc:
        logger.warning("[Timeframe] không đọc được lịch học kỳ %s: %s", cfg["table"], exc)
        return None
    cal = Calendar()
    flagged = None
    for code, year, start, cur, main, label in rows:
        t = Term(str(code), int(year), start, bool(main) if main is not None else True, str(label or code))
        cal.terms.append(t)
        if cur:
            flagged = t
    if not cal.terms:
        return None
    now = local_now()
    started = [t for t in cal.terms if t.start and t.start <= now]
    # Dữ liệu có đến đâu: kỳ được đánh dấu hiện tại; không đánh dấu thì kỳ bắt đầu gần nhất trước hôm nay.
    cal.data_current = flagged or (started[-1] if started else cal.terms[-1])
    cal.from_flag = flagged is not None
    # "Bây giờ" theo NGÀY THẬT như Looker / Cube (năm học bắt đầu từ tháng year_start_month, như fiscal_month_offset):
    # kỳ đã bắt đầu gần nhất của năm học hiện tại. Bảng lịch chưa có năm học đó (dữ liệu cũ) → dựng HK1 của năm học đó
    # để "năm nay / kỳ này" lọc ra trống kèm thông báo "dữ liệu có đến …", không lùi về năm của dữ liệu.
    start_month = int(cfg.get("year_start_month") or 9)
    ay = now.year if now.month >= start_month else now.year - 1
    year_terms = [t for t in cal.terms if t.year == ay]
    in_year = [t for t in year_terms if t.start and t.start <= now]
    if in_year:
        cal.current = in_year[-1]
    elif year_terms:
        cal.current = year_terms[0]   # năm học đã có trong lịch nhưng kỳ đầu chưa bắt đầu
    else:
        pattern = all(t.code == f"{t.year}{t.code[len(str(t.year)):]}" and t.code[len(str(t.year)):].isdigit()
                      for t in cal.terms)  # mã kỳ dạng <năm><số thứ tự> (20251) — dựng được mã kỳ mới
        synthetic = Term(f"{ay}1" if pattern else f"{ay}-1", ay, datetime(ay, start_month, 1), True,
                         f"Học kỳ 1 năm học {ay} - {ay + 1}", in_data=False)
        cal.terms.append(synthetic)
        cal.current = synthetic
    return cal


def find_phrases(texts: list[str]) -> list[tuple[str, str]]:
    """Các cụm thời gian tương đối / khoảng thời gian trong câu hỏi: [(cụm bỏ dấu, ý nghĩa)], không trùng ý nghĩa."""
    found, seen = [], set()
    for text in texts:
        q = f" {normalize(text)} "
        for pattern, kind in _RANGES:
            for m in pattern.finditer(q):
                if kind == "years":
                    a, b = sorted((int(m.group(1)), int(m.group(2))))
                    if b - a > 30:
                        continue
                    meaning = f"years:{a}:{b}"
                else:
                    n = int(m.group(1))
                    if not 1 <= n <= 30:
                        continue
                    meaning = f"{kind}:{n}"
                if meaning not in seen:
                    found.append((m.group(0).strip(), meaning))
                    seen.add(meaning)
            q = pattern.sub(" ", q)
        for phrase, meaning in _PHRASES:
            if f" {phrase} " in q and meaning not in seen:
                found.append((phrase, meaning))
                seen.add(meaning)
                q = q.replace(f" {phrase} ", " ")
    return found


def group_by_period(texts: list[str]) -> str | None:
    """Câu hỏi muốn chia theo năm / kỳ ("theo từng năm", "qua các học kỳ"): 'year' / 'semester', không thì None."""
    for text in texts:
        m = _BY.search(f" {normalize(text)} ")
        if m:
            return "year" if m.group(1).startswith("nam") else "semester"
    return None


def resolve(cal: Calendar, meaning: str, kind: str) -> tuple[list, str]:
    """(giá trị lọc, diễn giải cho câu trả lời) của một cụm theo loại cột: year → [2026]; semester → ['20261'].
    Mốc nằm sau mốc dữ liệu có đến → diễn giải ghi rõ chưa có số liệu (dữ liệu cũ hơn ngày thật)."""
    vals, note = _resolve(cal, meaning, kind)
    gap = cal.beyond_data(kind, vals)
    if gap == "all":
        note += f" — dữ liệu hiện có đến {cal.data_current.label}, chưa có số liệu mốc này: phải nói rõ khi trả lời"
    elif gap == "some":
        note += f" — dữ liệu hiện có đến {cal.data_current.label}, phần sau mốc đó chưa có số liệu: nói rõ khi trả lời"
    return vals, note


def _resolve(cal: Calendar, meaning: str, kind: str) -> tuple[list, str]:
    cur = cal.current
    if meaning.startswith("terms_ago:"):  # đúng một kỳ chính lùi N kỳ ("2 kỳ trước", "kỳ trước nữa")
        n, term = int(meaning.split(":")[1]), cur
        for _ in range(n):
            term = cal.previous_main(term) if term else None
        if term is None:
            return [], f"không có học kỳ lùi {n} kỳ trong dữ liệu"
        label = f"{term.label} ({n} học kỳ trước)"
        return ([term.year], f"{cal.year_label(term.year)}, năm của {label}") if kind == "year" else ([term.code], label)
    if meaning.startswith("years_ago:"):  # đúng một năm học lùi N năm ("3 năm trước", "năm kia")
        n = int(meaning.split(":")[1])
        year = cur.year - n
        what = f"{cal.year_label(year)} ({n} năm trước)"
        if kind == "year":
            return [year], what
        codes = [t.code for t in cal.terms if t.year == year]
        return codes, f"{what}, gồm các học kỳ {', '.join(codes)}" if codes else f"{what} — không có học kỳ nào trong dữ liệu"
    if ":" in meaning:  # khoảng thời gian
        head, *nums = meaning.split(":")
        if head == "last_terms":
            mains = [t for t in cal.terms if t.main and t.start and cur.start and t.start <= cur.start]
            terms = mains[-int(nums[0]):]
            if not terms:
                return [], "không có học kỳ nào trong dữ liệu"
            if kind == "year":
                years = sorted({t.year for t in terms})
                return years, f"{len(terms)} học kỳ gần nhất ({terms[0].label} – {terms[-1].label}), tức các năm học bắt đầu {', '.join(map(str, years))}"
            return [t.code for t in terms], f"{len(terms)} học kỳ gần nhất: {', '.join(t.code for t in terms)}"
        if head == "last_years":
            years = list(range(cur.year - int(nums[0]) + 1, cur.year + 1))
            what = f"{nums[0]} năm học gần nhất tính cả năm hiện tại ({cal.year_label(years[0])} đến {cal.year_label(years[-1])})"
        else:
            years = list(range(int(nums[0]), int(nums[1]) + 1))
            what = f"các năm {years[0]}–{years[-1]}"
        if kind == "year":
            return years, what
        codes = [t.code for t in cal.terms if t.year in years]
        return codes, f"{what}, gồm các học kỳ {', '.join(codes)}" if codes else f"{what} — không có học kỳ nào trong dữ liệu"
    if meaning == "this_term":
        term, year = cur, cur.year
    elif meaning == "last_term":
        term = cal.previous_main(cur)
        if term is None:
            return [], "không có học kỳ trước trong dữ liệu"
        year = term.year
    elif meaning == "this_year":
        term, year = None, cur.year
    else:  # last_year
        term, year = None, cur.year - 1
    if kind == "year":
        return [year], cal.year_label(year) + (f" ({term.label})" if term else "")
    if term is not None:
        return [term.code], term.label
    codes = [t.code for t in cal.terms if t.year == year]
    return codes, f"{cal.year_label(year)}, gồm các học kỳ {', '.join(codes)}"


def now_note(cal: Calendar) -> str:
    """Mốc "bây giờ" (theo ngày thật) + dữ liệu có đến đâu khi hai mốc lệch nhau."""
    out = f"mốc hiện tại là {cal.current.label} (theo ngày hôm nay {local_now():%d/%m/%Y})"
    dc = cal.data_current
    if dc is not None and dc.code != cal.current.code:
        out += f"; dữ liệu hiện có đến {dc.label}"
    return out


# ── Khoảng NGÀY THÁNG trên cột ngày (như dateRange của Cube) ─────────────────────────────────────────────────────
# Dùng cho cột ngày thật (ngày vào Đảng, ngày sinh…), khác với học kỳ / năm học ở trên. LLM chỉ chép nguyên cụm thời
# gian ("quý này", "tháng 3/2025", "từ 01/09/2024 đến nay"); code tính ra [ngày đầu, ngày sau ngày cuối) theo hôm nay.
from datetime import date, timedelta  # noqa: E402

_ROMAN = {"i": 1, "ii": 2, "iii": 3, "iv": 4}


def _month_start(y: int, m: int) -> date:
    return date(y + (m - 1) // 12, (m - 1) % 12 + 1, 1)


def _fmt(d: date) -> str:
    return d.strftime("%d/%m/%Y")


def _span(start: date, end: date, what: str) -> tuple[date, date, str]:
    last = end - timedelta(days=1)
    return start, end, f"{what} ({_fmt(start)} – {_fmt(last)})" if last != start else f"{what} ({_fmt(start)})"


def parse_date_range(text: str, today: date | None = None) -> tuple[date, date, str] | None:
    """Cụm thời gian theo ngày tháng → (ngày đầu, ngày SAU ngày cuối, diễn giải). None nếu không đọc được.
    Năm ở đây là năm DƯƠNG LỊCH (cột ngày), không phải năm học."""
    today = today or local_now().date()
    q = f" {normalize(text)} "
    tomorrow = today + timedelta(days=1)

    def dmy(dd: str, mm: str, yy: str) -> date | None:
        try:
            return date(int(yy), int(mm), int(dd))
        except ValueError:
            return None

    # từ dd/mm/yyyy đến dd/mm/yyyy | đến nay
    m = re.search(r" tu (?:ngay )?(\d{1,2}) (\d{1,2}) (\d{4}) (?:den|toi) (?:ngay )?(?:(\d{1,2}) (\d{1,2}) (\d{4})|nay|hien tai|hom nay) ", q)
    if m:
        a = dmy(*m.group(1, 2, 3))
        b = dmy(*m.group(4, 5, 6)) if m.group(4) else today
        if a and b and a <= b:
            return a, b + timedelta(days=1), f"từ {_fmt(a)} đến {_fmt(b)}"
    m = re.search(r" (?:tu|ke tu|sau) (?:ngay )?(\d{1,2}) (\d{1,2}) (\d{4}) ", q)
    if m and dmy(*m.group(1, 2, 3)):
        a = dmy(*m.group(1, 2, 3))
        return a, tomorrow, f"từ {_fmt(a)} đến nay ({_fmt(today)})"
    m = re.search(r" truoc (?:ngay )?(\d{1,2}) (\d{1,2}) (\d{4}) ", q)
    if m and dmy(*m.group(1, 2, 3)):
        b = dmy(*m.group(1, 2, 3))
        return date(1900, 1, 1), b, f"trước ngày {_fmt(b)}"
    m = re.search(r" ngay (\d{1,2}) (\d{1,2}) (\d{4}) ", q)
    if m and dmy(*m.group(1, 2, 3)):
        a = dmy(*m.group(1, 2, 3))
        return _span(a, a + timedelta(days=1), f"ngày {_fmt(a)}")
    word = {"ngay": "ngày", "tuan": "tuần", "thang": "tháng", "quy": "quý", "nam": "năm"}
    qstart = date(today.year, 3 * ((today.month - 1) // 3) + 1, 1)   # đầu quý hiện tại
    # N ngày / tuần / tháng / quý / năm qua — cả KHOẢNG tính cả hôm nay. "trong N ngày trước (đây)" cũng là khoảng.
    m = (re.search(r" (\d{1,3}) (ngay|tuan|thang|quy|nam) (?:qua|gan day|gan nhat|vua qua|tro lai day) ", q)
         or re.search(r" trong (\d{1,3}) (ngay|tuan|thang|quy|nam) truoc(?: day)? ", q))
    if m:
        n, unit = int(m.group(1)), m.group(2)
        if unit == "ngay":
            start = today - timedelta(days=n - 1)
        elif unit == "tuan":
            start = today - timedelta(weeks=n) + timedelta(days=1)
        elif unit == "thang":
            start = _month_start(today.year, today.month - n + 1)
        elif unit == "quy":
            start = _month_start(qstart.year, qstart.month - 3 * (n - 1))
        else:
            start = date(today.year - n + 1, 1, 1)
        return _span(start, tomorrow, f"{n} {word[unit]} gần nhất tính cả hôm nay")
    # N ngày / tuần / tháng / quý / năm trước, cách đây N … — đúng MỘT ngày / tuần / tháng / quý / năm lùi N bước (như
    # "3 days ago" của Looker): "3 ngày trước" là đúng ngày cách hôm nay 3 ngày, không phải cả 3 ngày.
    m = (re.search(r" (\d{1,3}) (ngay|tuan|thang|quy|nam) (?:ve )?truoc(?: day)? ", q)
         or re.search(r" cach day (\d{1,3}) (ngay|tuan|thang|quy|nam) ", q))
    if m:
        n, unit = int(m.group(1)), m.group(2)
        what = f"{n} {word[unit]} trước"
        if unit == "ngay":
            a = today - timedelta(days=n)
            return _span(a, a + timedelta(days=1), what)
        if unit == "tuan":
            a = today - timedelta(days=today.weekday() + 7 * n)
            return _span(a, a + timedelta(days=7), f"{what}, tuần thứ Hai – Chủ nhật")
        if unit == "thang":
            a = _month_start(today.year, today.month - n)
            return _span(a, _month_start(a.year, a.month + 1), f"{what}, tháng {a.month}/{a.year}")
        if unit == "quy":
            a = _month_start(qstart.year, qstart.month - 3 * n)
            return _span(a, _month_start(a.year, a.month + 3), f"{what}, quý {(a.month - 1) // 3 + 1}/{a.year}")
        return _span(date(today.year - n, 1, 1), date(today.year - n + 1, 1, 1), f"{what}, năm {today.year - n}")
    # tháng M[/YYYY], quý Q[/YYYY], năm YYYY
    m = re.search(r" thang (\d{1,2})(?: nam)? (\d{4}) ", q) or re.search(r" thang (\d{1,2}) ", q)
    if m and 1 <= int(m.group(1)) <= 12 and not re.search(r" (\d{1,3}) thang ", q):
        y = int(m.group(2)) if m.lastindex and m.lastindex >= 2 else today.year
        start = date(y, int(m.group(1)), 1)
        return _span(start, _month_start(y, int(m.group(1)) + 1), f"tháng {int(m.group(1))}/{y}")
    m = re.search(r" quy (\d|iv|iii|ii|i)(?: nam)? (\d{4}) ", q) or re.search(r" quy (\d|iv|iii|ii|i) ", q)
    if m:
        k = int(m.group(1)) if m.group(1).isdigit() else _ROMAN[m.group(1)]
        if 1 <= k <= 4:
            y = int(m.group(2)) if m.lastindex and m.lastindex >= 2 else today.year
            start = date(y, 3 * (k - 1) + 1, 1)
            return _span(start, _month_start(y, 3 * k + 1), f"quý {k}/{y}")
    m = re.search(r" nam (\d{4}) ", q)
    if m:
        y = int(m.group(1))
        return _span(date(y, 1, 1), date(y + 1, 1, 1), f"năm {y}")
    # tương đối
    rel = [
        (" hom nay ", lambda: (today, tomorrow, "hôm nay")),
        (" hom qua ", lambda: (today - timedelta(days=1), today, "hôm qua")),
        (" hom kia ", lambda: (today - timedelta(days=2), today - timedelta(days=1), "hôm kia")),
        (" tuan nay ", lambda: (today - timedelta(days=today.weekday()), tomorrow, "tuần này")),
        (" tuan truoc ", lambda: (today - timedelta(days=today.weekday() + 7), today - timedelta(days=today.weekday()), "tuần trước")),
        (" thang nay ", lambda: (date(today.year, today.month, 1), tomorrow, "tháng này")),
        (" thang truoc ", lambda: (_month_start(today.year, today.month - 1), date(today.year, today.month, 1), "tháng trước")),
        (" quy nay ", lambda: (date(today.year, 3 * ((today.month - 1) // 3) + 1, 1), tomorrow, "quý này")),
        (" quy truoc ", lambda: (_month_start(today.year, 3 * ((today.month - 1) // 3) - 2),
                                 date(today.year, 3 * ((today.month - 1) // 3) + 1, 1), "quý trước")),
        (" nam nay ", lambda: (date(today.year, 1, 1), tomorrow, f"năm {today.year}")),
        (" nam ngoai ", lambda: (date(today.year - 1, 1, 1), date(today.year, 1, 1), f"năm {today.year - 1}")),
        (" nam truoc ", lambda: (date(today.year - 1, 1, 1), date(today.year, 1, 1), f"năm {today.year - 1}")),
    ]
    for key, fn in rel:
        if key in q:
            return _span(*fn())
    return None
