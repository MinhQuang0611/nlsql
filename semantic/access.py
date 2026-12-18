"""
Phân quyền dữ liệu — làm theo data access policies của Cube
(https://docs.cube.dev/docs/data-modeling/data-access-policies), khai trên từng chủ đề (view).

Người hỏi (AccessContext — securityContext của Cube): tài khoản, các nhóm (groups), thuộc tính (attributes, vd don_vi).
Chính sách của chủ đề (cột subject_area.access_policy — access_policy của view Cube):

    [{"group": "khoa",                                    # hoặc "groups": [...]; "*" = mọi nhóm
      "member_level": {"includes": "*",                   # thành phần được thấy: includes / excludes
                       "excludes": ["SinhVien.ten"]},
      "row_level": {"filters": [{"member": "Nganh.maDonVi", "operator": "equals",
                                 "values": ["{ securityContext.don_vi }"]}]}},
     {"group": "phong_dao_tao", "member_level": {"includes": "*"}}]

Ngữ nghĩa theo tài liệu Cube:
  - Chủ đề chưa khai chính sách nào: không giới hạn.
  - Đã khai: nhóm không khớp chính sách nào bị từ chối ("access is automatically denied to all other groups").
  - Thành phần được thấy nếu BẤT KỲ chính sách khớp nào cho phép ("A member is accessible if any matching policy
    grants it").
  - Dòng: với mỗi thành phần được hỏi, dòng thấy được là HỢP bộ lọc dòng của các chính sách cho phép thành phần đó; giữa
    các thành phần thì GIAO. Chính sách không có row_level thấy mọi dòng. Các bộ lọc trong một chính sách: AND.
Thành phần dùng trong bộ lọc dòng là cột bất kỳ nối được từ bảng gốc của truy vấn theo quan hệ đã duyệt (như field của
access_filter ở Looker — trường của Explore, kể cả view được join), không cần nằm trong danh sách đưa cho AI.

Thực thi ở MỘT chỗ: semantic/engine.py build() đọc người hỏi hiện tại (current()) — chatbot, Khám phá, Dashboard đều
dựng SQL ở đó. AI không thấy và không gỡ được bộ lọc; thành phần bị ẩn bị bỏ khỏi view trước khi đưa cho AI
(semantic/views.py views()).
"""
from __future__ import annotations

import re
from contextlib import contextmanager
from contextvars import ContextVar, Token
from dataclasses import dataclass, field
from typing import Any, Iterator

# Phép so của Cube (REST API filter format) → phép so của bộ máy (semantic/engine.py).
OPERATORS = {
    "equals": "IN", "notEquals": "NOT IN", "contains": "CONTAINS", "notContains": "NOT CONTAINS",
    "gt": ">", "gte": ">=", "lt": "<", "lte": "<=", "set": "IS NOT NULL", "notSet": "IS NULL",
}
_NO_VALUES = {"set", "notSet"}
_WORDS = {"equals": "=", "notEquals": "≠", "contains": "chứa", "notContains": "không chứa", "gt": ">", "gte": "≥",
          "lt": "<", "lte": "≤", "set": "có giá trị", "notSet": "để trống"}
_TEMPLATE = re.compile(r"^\{\s*securityContext\.([A-Za-z_][A-Za-z0-9_]*)\s*\}$")


class Denied(Exception):
    """Người hỏi không được xem — bộ máy đổi thành engine.AccessDenied (một QueryError) để mọi nơi gọi báo lỗi như nhau."""


@dataclass(frozen=True)
class AccessContext:
    username: str
    full_name: str = ""
    groups: tuple[str, ...] = ()
    attributes: dict[str, Any] = field(default_factory=dict, compare=False, hash=False)
    sudo: bool = field(default=False, compare=False)  # quản trị đang "xem với quyền của" người này (không phải họ đăng nhập)

    @property
    def label(self) -> str:
        return self.full_name or self.username


_current: ContextVar[AccessContext | None] = ContextVar("nlsql_access_context", default=None)


def current() -> AccessContext | None:
    """Người hỏi của request đang chạy; None = không giới hạn (quản trị — hệ thống chưa có đăng nhập)."""
    return _current.get()


def set_current(ctx: AccessContext | None) -> Token:
    return _current.set(ctx)


def reset(token: Token) -> None:
    _current.reset(token)


@contextmanager
def acting_as(ctx: AccessContext | None) -> Iterator[None]:
    token = _current.set(ctx)
    try:
        yield
    finally:
        _current.reset(token)


# ── đọc chính sách ───────────────────────────────────────────────────────────

def _subject(d, view: str | None) -> dict | None:
    return next((s for s in d.subjects or [] if s.get("name") == view), None) if view else None


def policies_of(subject: dict | None) -> list[dict]:
    return [p for p in (subject or {}).get("access_policy") or [] if isinstance(p, dict)]


def policy_groups(p: dict) -> list[str]:
    g = p.get("groups") if p.get("groups") is not None else [p.get("group")]
    return [str(x) for x in (g if isinstance(g, list) else [g]) if x]


def matching(policies: list[dict], ctx: AccessContext) -> list[dict]:
    mine = set(ctx.groups)
    return [p for p in policies if "*" in policy_groups(p) or mine & set(policy_groups(p))]


def grants(p: dict, member: str) -> bool:
    """Chính sách p có cho thấy thành phần này không (member_level của Cube; không khai member_level = mọi thành phần)."""
    ml = p.get("member_level")
    if not ml:
        return True
    inc, exc = ml.get("includes"), ml.get("excludes")
    ok = inc is None or inc == "*" or member in (inc or [])
    if exc == "*" or (isinstance(exc, list) and member in exc):
        ok = False
    return ok


def _view_members(d, subject: dict) -> set[str]:
    from semantic.views import effective_members  # import muộn: views.py gọi visible() của module này

    m, _ = effective_members(d, subject)
    return set(m.get("dimensions") or []) | set(m.get("measures") or []) | set(m.get("segments") or [])


def visible(subject: dict, members: dict, ctx: AccessContext | None = None) -> dict | None:
    """Thành phần của chủ đề người hỏi được thấy (để dựng view cho AI / trang Khám phá). None = không được vào chủ đề."""
    ctx = ctx if ctx is not None else current()
    if ctx is None:
        return members
    pols = policies_of(subject)
    if not pols:
        return members
    match = matching(pols, ctx)
    if not match:
        return None
    keep = lambda m: any(grants(p, m) for p in match)  # noqa: E731
    return {**members,
            "dimensions": [m for m in members.get("dimensions") or [] if keep(m)],
            "measures": [m for m in members.get("measures") or [] if keep(m)],
            "segments": [m for m in members.get("segments") or [] if keep(m)],
            "labels": {k: v for k, v in (members.get("labels") or {}).items() if keep(k)}}


# ── bộ lọc dòng ──────────────────────────────────────────────────────────────

def _values(raw: list, ctx: AccessContext) -> list:
    out: list = []
    for v in raw or []:
        m = _TEMPLATE.match(v.strip()) if isinstance(v, str) else None
        if not m:
            out.append(v)
            continue
        name = m.group(1)
        got = ctx.attributes.get(name)
        if got is None or got == "" or got == []:
            # như Looker: người dùng phải có giá trị của thuộc tính mà bộ lọc truy cập dùng
            raise Denied(f"Tài khoản {ctx.label} chưa có thuộc tính {name} — không áp được giới hạn quyền.")
        out.extend(got if isinstance(got, list) else [got])
    return out


def row_filters(d, p: dict, ctx: AccessContext) -> list[dict] | None:
    """Bộ lọc của bộ máy cho một chính sách; None = chính sách thấy mọi dòng."""
    rl = p.get("row_level") or {}
    flts = rl.get("filters") or []
    if not flts:
        return None
    out = []
    for f in flts:
        member, op = f.get("member") or "", f.get("operator") or "equals"
        t, _, c = member.partition(".")
        if t not in d.tables or d.tables[t].column(c) is None:
            raise Denied(f"Chính sách quyền trỏ tới {member} — cột này không còn trong từ điển.")
        if op not in OPERATORS:
            raise Denied(f"Chính sách quyền dùng phép so {op} chưa hỗ trợ.")
        vals = [] if op in _NO_VALUES else _values(f.get("values") or [], ctx)
        if op not in _NO_VALUES and not vals:
            raise Denied(f"Chính sách quyền trên {member} chưa có giá trị.")
        out.append({"table": t, "column": c, "op": OPERATORS[op], "values": vals, "access": True,
                    "note": _note(d, t, c, op, vals)})
    return out


def _note(d, t: str, c: str, op: str, vals: list) -> str:
    tb = d.tables[t]
    col = tb.column(c)
    label = f"{tb.display_name or t} › {(col.display_name if col and col.display_name else c)}"
    if op in _NO_VALUES:
        return f"{label} {_WORDS[op]}"
    return f"{label} {_WORDS.get(op, op)} {', '.join(map(str, vals))}"


@dataclass
class Scope:
    """Giới hạn áp cho một truy vấn: AND các nhóm, mỗi nhóm OR các phương án, mỗi phương án AND các bộ lọc."""
    view: str
    groups: list[list[list[dict]]]
    notes: list[str]
    user: str

    @property
    def filters(self) -> list[dict]:
        return [f for g in self.groups for alt in g for f in alt]


def resolve(d, view: str | None, members: list[str], ctx: AccessContext | None) -> Scope | None:
    """Giới hạn của người hỏi cho một truy vấn trên chủ đề `view` hỏi các thành phần `members` ("Bảng.cột", tên chỉ
    tiêu, tên quy tắc). None = không giới hạn. Raise Denied khi không được xem."""
    if ctx is None:
        return None
    subject = _subject(d, view)
    if subject is None:
        # như Cube khuyên: người dùng chỉ truy vấn qua view; bảng thô chỉ dành cho người làm mô hình
        raise Denied(f"Tài khoản {ctx.label} chỉ xem được dữ liệu qua các chủ đề.")
    pols = policies_of(subject)
    if not pols:
        return None
    match = matching(pols, ctx)
    label = subject.get("label") or subject.get("name")
    if not match:
        groups = ", ".join(ctx.groups) or "chưa có nhóm"
        raise Denied(f"Tài khoản {ctx.label} ({groups}) không có quyền xem chủ đề \"{label}\".")
    in_view = _view_members(d, subject)
    every = tuple(range(len(match)))
    needed: list[tuple[int, ...]] = []
    for m in dict.fromkeys(members):
        if m not in in_view:
            # cột code tự thêm (cột kỳ / thời gian, điều kiện mặc định…): không phải thành phần của chủ đề
            idx = every
        else:
            idx = tuple(i for i, p in enumerate(match) if grants(p, m))
            if not idx:
                raise Denied(f"Tài khoản {ctx.label} không có quyền xem trường {_member_label(d, m)}.")
        if idx not in needed:
            needed.append(idx)
    if not needed:
        needed = [every]
    groups, notes = [], []
    for idx in needed:
        alts = [row_filters(d, match[i], ctx) for i in idx]
        if any(a is None for a in alts):
            continue  # một chính sách cho phép thấy mọi dòng của thành phần này
        uniq = []
        for a in alts:
            if a not in uniq:
                uniq.append(a)
        if uniq not in groups:
            groups.append(uniq)
            notes.append(" hoặc ".join(" và ".join(f["note"] for f in a) for a in uniq))
    return Scope(view=subject["name"], groups=groups, notes=notes, user=ctx.label)


def _member_label(d, m: str) -> str:
    t, _, c = m.partition(".")
    if t in d.tables and d.tables[t].column(c) is not None:
        col = d.tables[t].column(c)
        return f"{d.tables[t].display_name or t} › {col.display_name or c}"
    found = d.metric(m)
    return (found[1].get("label") or m) if found else m


# ── kiểm khi lưu ─────────────────────────────────────────────────────────────

def validate(d, subject: dict, policies: list) -> list[str]:
    """Lỗi của chính sách khi lưu chủ đề (rỗng = hợp lệ). Kiểm theo đúng khuôn của Cube."""
    from semantic.compile import _join_tree

    errs: list[str] = []
    if not isinstance(policies, list):
        return ["access_policy phải là danh sách chính sách."]
    in_view = _view_members(d, subject)
    roots = [t for t in subject.get("base_tables") or [] if t in d.tables]
    for i, p in enumerate(policies, start=1):
        if not isinstance(p, dict):
            errs.append(f"Chính sách {i}: phải là một khối.")
            continue
        if not policy_groups(p):
            errs.append(f"Chính sách {i}: thiếu group / groups.")
        ml = p.get("member_level")
        if ml is not None:
            if not isinstance(ml, dict) or (ml.get("includes") is None and ml.get("excludes") is None):
                # Cube: "When member_level is defined, it must set at least one of includes or excludes."
                errs.append(f"Chính sách {i}: member_level phải có includes hoặc excludes.")
            else:
                for key in ("includes", "excludes"):
                    val = ml.get(key)
                    if val is None or val == "*":
                        continue
                    if not isinstance(val, list):
                        errs.append(f"Chính sách {i}: {key} phải là \"*\" hoặc danh sách thành phần.")
                        continue
                    for m in val:
                        if m not in in_view:
                            errs.append(f"Chính sách {i}: {m} không phải thành phần của chủ đề.")
        rl = p.get("row_level")
        for f in (rl or {}).get("filters") or []:
            member, op = f.get("member") or "", f.get("operator") or "equals"
            t, _, c = member.partition(".")
            if t not in d.tables or d.tables[t].column(c) is None:
                errs.append(f"Chính sách {i}: không có cột {member}.")
                continue
            if op not in OPERATORS:
                errs.append(f"Chính sách {i}: phép so {op} chưa hỗ trợ ({', '.join(OPERATORS)}).")
            vals = f.get("values") or []
            if op not in _NO_VALUES and not vals:
                errs.append(f"Chính sách {i}: bộ lọc trên {member} chưa có giá trị.")
            for v in vals:
                if isinstance(v, str) and "securityContext" in v and not _TEMPLATE.match(v.strip()):
                    errs.append(f"Chính sách {i}: giá trị {v!r} phải có dạng \"{{ securityContext.ten_thuoc_tinh }}\".")
            # bộ lọc phải áp được cho MỌI bảng chính của chủ đề, không thì từ chối lúc hỏi — báo ngay khi lưu
            far = [r for r in roots if r != t and _join_tree(d, r, {t}) is None]
            if far:
                errs.append(f"Chính sách {i}: bảng {', '.join(far)} không nối được tới {t} theo quan hệ đã duyệt — "
                            "truy vấn trên các bảng đó sẽ bị từ chối. Bỏ row_level cho nhóm này nếu đó là dữ liệu chung.")
    return errs
