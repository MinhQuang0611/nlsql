"""
Nhánh B — dịch phiếu (semantic_plan) ra SQL bằng code, không gọi LLM.

Một khuôn cho mọi dạng có chỉ tiêu (đếm, chia theo, xếp hạng, so sánh giữa các nhóm):

    SELECT [chia theo], [công thức chỉ tiêu] AS [tên chỉ tiêu]
    FROM [bảng chỉ tiêu] JOIN …                      -- theo quan hệ đã duyệt, chiều nhiều → một
    WHERE [điều kiện luôn lọc của chỉ tiêu] AND [lọc]
    GROUP BY [chia theo]
    ORDER BY [tên chỉ tiêu] DESC|ASC
    LIMIT [top_n] WITH TIES

Ô trống thì bỏ phần tương ứng. Không dịch được (không có chỉ tiêu, có quy tắc có điều kiện, bảng không nối được theo
chiều nhiều → một…) thì trả None để LLM viết SQL như cũ (nhánh A). Chỉ nối theo chiều nhiều → một (điểm → sinh viên
→ ngành) nên mỗi dòng của bảng chỉ tiêu không bị nhân lên, phép đếm không sai.
"""
from __future__ import annotations

import logging
from collections import deque

import sqlglot
from sqlglot import exp

from semantic.dictionary import Dictionary

logger = logging.getLogger(__name__)

_DOWN = {"many_to_one", "one_to_one", None, ""}   # chiều nối không nhân dòng của bảng gốc


def _q(name: str) -> str:
    return f"`{name}`"


def _qualify(expr: str, alias: str) -> str | None:
    """Gắn bí danh bảng cho các cột không ghi bảng trong biểu thức của từ điển ("diemChu = 'F'" → t0.`diemChu` = 'F')."""
    try:
        tree = sqlglot.parse_one(expr, read="clickhouse")
    except Exception:
        return None
    for col in tree.find_all(exp.Column):
        if not col.table:
            col.set("table", exp.to_identifier(alias))
    return tree.sql(dialect="clickhouse")


def _join_tree(d: Dictionary, root: str, need: set[str]) -> dict[str, tuple[str, str, str]] | None:
    """
    Cây nối từ bảng chỉ tiêu tới các bảng cần, chỉ đi chiều nhiều → một (và một-một hai chiều), đường ngắn nhất.
    Trả {bảng: (bảng cha, cột ở cha, cột ở bảng này)}; None nếu có bảng không tới được.
    """
    edges: dict[str, list[tuple[str, str, str]]] = {}
    for r in d.relationships:
        if r.cardinality in _DOWN:
            edges.setdefault(r.from_table, []).append((r.to_table, r.from_column, r.to_column))
        if r.cardinality == "one_to_one":
            edges.setdefault(r.to_table, []).append((r.from_table, r.to_column, r.from_column))
    parent: dict[str, tuple[str, str, str] | None] = {root: None}
    queue = deque([root])
    while queue:
        node = queue.popleft()
        for nxt, col_here, col_next in edges.get(node, []):
            if nxt not in parent:
                parent[nxt] = (node, col_here, col_next)
                queue.append(nxt)
    if any(t not in parent for t in need):
        return None
    tree: dict[str, tuple[str, str, str]] = {}
    for t in need:
        while t != root and t not in tree:
            tree[t] = parent[t]
            t = parent[t][0]
    return tree


def compile_plan(plan: dict | None, d: Dictionary | None, dialect: str = "clickhouse",
                 info: dict | None = None) -> str | None:
    """
    Phiếu kế hoạch → SQL, qua bộ máy truy vấn chung (semantic/engine.py) — cùng bộ máy với trang Khám phá, nên cùng
    câu hỏi ra cùng con số. Tên cột kết quả giữ như trước (tên cột phân nhóm, tên mã chỉ tiêu) cho các node sau.
    Dịch được: chỉ tiêu (một / nhiều, kể cả ở nhiều bảng), quy tắc, liệt kê, phép so. Không dịch được (bảng không nối
    được theo chiều nhiều → một, phiếu thiếu thông tin…) thì trả None để LLM viết SQL như cũ (nhánh A).
    """
    if not plan or d is None or dialect != "clickhouse":
        return None
    from semantic import engine  # import muộn: engine dùng các hàm trợ giúp ở module này

    q = engine.from_plan(plan, d)
    if q is None:
        return None
    # chủ đề của phiếu — bộ máy áp chính sách quyền của chủ đề này (semantic/access.py)
    for part in q.get("parts") or [q]:
        part["view"] = plan.get("view_name")
    try:
        if "parts" in q:
            sql, notes = engine.build_parts(d, q, with_access=True)
            if info is not None:
                info["access"] = notes
                info["pii"] = _pii_aliases(d, q)
            return sql
        built = engine.build(d, q)
    except engine.AccessDenied:
        raise  # người gọi (node compile) nói rõ là do quyền, không coi như phiếu hỏng
    except engine.QueryError as exc:
        logger.info("[Compile] không dịch được bằng code (%s) — để LLM viết SQL", exc)
        return None
    if len(built.statements) != 1:  # chatbot luôn gộp một câu; phòng khi phiếu đổi
        return None
    if info is not None:
        info["access"] = built.access
        info["pii"] = [c["alias"] for c in built.columns if c.get("pii")]
    return built.statements[0][0]


def _pii_aliases(d: Dictionary, q: dict) -> list[str]:
    """Tên cột kết quả là thông tin cá nhân của truy vấn nhiều phần (mỗi phần dựng riêng rồi ghép)."""
    from semantic import engine

    out: list[str] = []
    for part in q.get("parts") or []:
        for c in engine.build(d, part).columns:
            if c.get("pii") and c["alias"] not in out:
                out.append(c["alias"])
    return out
