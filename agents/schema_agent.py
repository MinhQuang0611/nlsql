"""
Schema linking: tìm những bảng cần cho câu hỏi.

Retrieval hai tầng + từ vựng, rồi LLM chọn từ danh sách ứng viên có mô tả.

Vì sao không dùng ngưỡng cosine tuyệt đối: điểm cosine giữa câu hỏi ngắn và mô tả
bảng luôn quanh 0.4–0.6, ngưỡng cũ 0.68 chưa bao giờ có bảng nào vượt qua — vector
search là code chết và LLM fallback (253 tên bảng trần, trần "5 bảng") gánh hết.
Thứ hạng thì ổn định; điểm tuyệt đối thì không.

Điểm của một bảng = kết hợp:
  - cosine của chính bảng (text ngắn: tên + mô tả TV)
  - cosine tốt nhất trong các CỘT của bảng ("trạng thái học" kéo SinhVien lên qua trangThaiHoc)
  - khớp từ vựng: mô tả TV / tên bảng xuất hiện nguyên cụm trong câu hỏi
"""
from __future__ import annotations

import asyncio
import json
import re
import logging
import math
from dataclasses import dataclass, field
from functools import lru_cache
from typing import Literal, Optional, Union

from langchain_core.messages import AIMessage, HumanMessage, SystemMessage
from langchain_openai import OpenAIEmbeddings
from pydantic import BaseModel, Field, create_model
from qdrant_client import AsyncQdrantClient
from qdrant_client.http.models import FieldCondition, Filter, MatchValue

from config import get_settings
from db.introspect import fetch_table_schema
from graph.state import AgentState, effective_query, TableSchema
from prompts.schema_select import (
    METRIC_PICK_HUMAN, METRIC_PICK_SYSTEM, VIEW_NOTE,
    SCHEMA_SELECT_DICT_HUMAN, SCHEMA_SELECT_DICT_SYSTEM, SCHEMA_SELECT_HUMAN, SCHEMA_SELECT_SYSTEM,
)
from utils import dictionary_queries as dq
from semantic import metric_index
from semantic.dictionary import _FILLER, Dictionary, estimate_tokens, load_dictionary, question_tokens, value_key
from utils.llm import make_llm
from utils.text_norm import normalize, split_camel

logger = logging.getLogger(__name__)
settings = get_settings()

_llm = make_llm(temperature=0)
_DICT_SELECT_MAX_TOKENS = 3000
_PLACEHOLDER = re.compile(r"\.\.\.|…|[\[\]]")  # chuỗi giả LLM chép ví dụ: "['CNTT', 'QTKD', ...]"

TABLE_TOP_K = 30          # số bảng lấy từ tầng bảng
COLUMN_TOP_K = 150        # số cột lấy từ tầng cột (nhiều bảng chia sẻ tên cột giống nhau)
CANDIDATES = 20           # số ứng viên đưa cho LLM
FALLBACK_PICK = 3         # nếu LLM lỗi: lấy top-N theo điểm kết hợp
_CATALOG_TTL = 600        # giây — cache danh sách bảng (tên, mô tả, số dòng) để quét từ vựng

W_TABLE, W_COLUMN, W_LEXICAL, W_PRIOR = 0.40, 0.30, 0.20, 0.10

# Từ chung chung trong mô tả bảng, không mang thông tin khi so khớp từng từ.
_STOPWORDS = {"thong", "tin", "danh", "muc", "bang", "du", "lieu", "cua", "va", "theo", "cac", "dm"}


@lru_cache(maxsize=1)
def _qdrant() -> AsyncQdrantClient:
    return AsyncQdrantClient(url=settings.qdrant_url, api_key=settings.qdrant_api_key)


@lru_cache(maxsize=1)
def _embeddings() -> OpenAIEmbeddings:
    return OpenAIEmbeddings(model=settings.embedding_model, api_key=settings.openai_api_key)


@dataclass
class Candidate:
    table: str
    desc: str = ""
    row_count: int = 0
    fk_tables: list[str] = field(default_factory=list)
    schema_json: str = ""
    table_score: float = 0.0
    column_score: float = 0.0
    lexical: float = 0.0
    matched_columns: list[str] = field(default_factory=list)

    @property
    def prior(self) -> float:
        # Bảng lớn thường là bảng thực thể / bảng sự kiện chính; bảng 0 dòng không trả lời được gì.
        return min(math.log10(self.row_count + 1) / 6.0, 1.0)

    @property
    def score(self) -> float:
        return (W_TABLE * self.table_score + W_COLUMN * self.column_score
                + W_LEXICAL * self.lexical + W_PRIOR * self.prior)


class TableSelection(BaseModel):
    tables: list[str] = Field(description="Tên các bảng cần thiết, viết đúng y nguyên.")


class ValuePick(BaseModel):
    phrase: str = Field(description="Cụm từ đúng như trong câu hỏi, ví dụ 'cntt', 'khoá 2023'.")
    table: str = Field(description="Bảng chứa cột lọc.")
    column: str = Field(description="Cột lọc, viết đúng tên trong DB.")
    value: Union[str, int, float, list[Union[str, int, float]]] = Field(
        description="Giá trị THẬT trong DB, ví dụ '7480201', 2023 — không phải cách gọi. "
                    "Một cách gọi ứng với nhiều giá trị thì ghi danh sách, ví dụ ['7340101', '8340101'].")


class GroupPick(BaseModel):
    table: str = Field(description="Bảng chứa cột chia nhóm.")
    column: str = Field(description="Cột chia nhóm, viết đúng tên trong DB.")


def _dict_selection_model(metric_names: list[str], rule_names: list[str], view: bool = False,
                          extra_names: list[str] | None = None) -> type[BaseModel]:
    """Khuôn đầu ra khi có từ điển. metric, rule là enum các chỉ tiêu / quy tắc đã khai: LLM chỉ chọn, không bịa tên."""
    metric_type = Optional[Literal[tuple(metric_names)]] if metric_names else Optional[str]
    rule_type = Optional[Literal[tuple(rule_names)]] if rule_names else Optional[str]
    extra = {}
    if view:
        # Luồng view: LLM không được lặng lẽ bỏ điều kiện mà view không biểu diễn được ("nam và nữ" khi view không có bảng
        # SinhVien) — khai ra để code quay về luồng cũ, như Cube trả "không sinh được query" khi view không đủ.
        extra["outside_view"] = (list[str], Field(
            default_factory=list,
            description="Các cụm trong câu hỏi (điều kiện lọc, đối tượng được đếm, chia theo) mà KHÔNG có cột nào trong "
                        "các bảng đã cho để biểu diễn. Đủ hết thì để trống."))
    return create_model(
        "DictSelection", **extra,
        tables=(list[str], Field(description="Tên các bảng cần thiết, viết đúng y nguyên.")),
        metric=(metric_type, Field(default=None, description="Tên chỉ tiêu trong từ điển đo đúng thứ câu hỏi hỏi; không có thì null.")),
        extra_metrics=(list[Literal[tuple(extra_names or metric_names)]] if (extra_names or metric_names) else list[str], Field(
            default_factory=list,
            description="Chỉ điền khi câu hỏi hỏi NHIỀU con số khác nhau cùng lúc ('tỉ lệ nam và tỉ lệ nữ', 'số sinh viên "
                        "và tỉ lệ nữ'): metric là con số thứ nhất, đây là các chỉ tiêu cho con số thứ hai trở đi, cùng bảng "
                        "với metric. Câu chỉ hỏi một con số thì để trống.")),
        values=(list[ValuePick], Field(default_factory=list, description="Các giá trị lọc câu hỏi nhắc tới.")),
        rule=(rule_type, Field(default=None, description="Tên quy tắc có điều kiện câu hỏi hỏi tới; không có thì null.")),
        rule_mode=(Optional[Literal["count", "entity"]], Field(
            default=None, description="Khi có rule: 'entity' nếu hỏi về một đối tượng cụ thể, 'count' nếu đếm / liệt kê.")),
        group_by=(list[GroupPick], Field(
            default_factory=list,
            description="Cột chia nhóm. Điền khi câu hỏi hỏi THEO TỪNG / MỖI nhóm, so sánh giữa các nhóm, hoặc xếp hạng "
                        "đối tượng ('ai … nhiều nhất' → cột mã của SinhVien; 'môn nào …' → HocPhan.ten; 'ngành nào …' → "
                        "Nganh.ma). Câu chỉ hỏi một con số tổng thì để trống.")),
        order=(Optional[Literal["desc", "asc"]], Field(
            default=None,
            description="Khi xếp hạng theo chỉ tiêu: 'nhiều nhất / cao nhất / top' → desc; 'ít nhất / thấp nhất' → asc. "
                        "Còn lại null.")),
        top_n=(Optional[int], Field(
            default=None,
            description="Số nhóm cần lấy khi xếp hạng: '… nhất' → 1, 'top 5' → 5. Không xếp hạng thì null.")),
        reason=(str, Field(description="Một câu: vì sao chọn các bảng và chỉ tiêu này.")),
        clarification=(Optional[str], Field(
            default=None, description="Chỉ điền khi câu hỏi mơ hồ giữa nhiều chỉ tiêu / cách hiểu khác nghĩa: câu hỏi "
                                      "ngược lại để người dùng chọn. Còn lại null.")),
        clarification_options=(list[str], Field(
            default_factory=list, description="Khi có clarification: 2–4 câu hỏi đầy đủ, mỗi câu ứng một cách hiểu.")),
    )


def _lexical_score(query_norm: str, table: str, desc: str) -> float:
    """
    1.0  mô tả TV xuất hiện nguyên cụm trong câu hỏi ("Ngành" trong "bao nhiêu ngành đào tạo")
    0.8  tên bảng (tách camelCase) xuất hiện nguyên cụm
    else tỉ lệ từ của mô tả có mặt trong câu hỏi (bỏ stopword) — chỉ là tie-breaker
    """
    d = normalize(desc)
    if d and len(d) >= 3 and f" {d} " in f" {query_norm} ":
        return 1.0
    t = split_camel(table)
    if t and f" {t} " in f" {query_norm} ":
        return 0.8
    tokens = [w for w in d.split() if w not in _STOPWORDS]
    if not tokens:
        return 0.0
    q = set(query_norm.split())
    return sum(1 for w in tokens if w in q) / len(tokens) * 0.6


_catalog_cache: dict[str, tuple[float, list[dict]]] = {}


async def _catalog(domain: str) -> list[dict]:
    """Payload gọn của MỌI bảng trong domain (không vector), cache theo TTL — để quét từ vựng."""
    import time
    now = time.monotonic()
    cached = _catalog_cache.get(domain)
    if cached and now - cached[0] < _CATALOG_TTL:
        return cached[1]
    rows: list[dict] = []
    offset = None
    while True:
        pts, offset = await _qdrant().scroll(
            f"schema_collection_{domain}", limit=256, offset=offset, with_payload=True, with_vectors=False,
        )
        rows.extend(p.payload for p in pts if p.payload)
        if offset is None:
            break
    _catalog_cache[domain] = (now, rows)
    return rows


async def _retrieve_candidates(domain: str, user_query: str) -> list[Candidate]:
    qdrant = _qdrant()
    vector = await _embeddings().aembed_query(user_query)
    table_res, column_res = await asyncio.gather(
        qdrant.query_points(f"schema_collection_{domain}", query=vector, limit=TABLE_TOP_K, with_payload=True),
        qdrant.query_points(f"schema_columns_{domain}", query=vector, limit=COLUMN_TOP_K, with_payload=True),
    )

    cands: dict[str, Candidate] = {}

    def get(table: str) -> Candidate:
        if table not in cands:
            cands[table] = Candidate(table=table)
        return cands[table]

    for hit in table_res.points:
        p = hit.payload or {}
        c = get(p["table_name"])
        c.table_score = max(c.table_score, hit.score)
        c.desc, c.row_count = p.get("table_desc", ""), p.get("row_count", 0)
        c.fk_tables, c.schema_json = p.get("fk_tables", []), p.get("schema_json", "")

    for hit in column_res.points:
        p = hit.payload or {}
        c = get(p["table_name"])
        if hit.score > c.column_score:
            c.column_score = hit.score
        if len(c.matched_columns) < 3:
            label = p.get("vi_name") or p["column_name"]
            c.matched_columns.append(f"{label} ({p['column_name']})")

    # Bảng chỉ xuất hiện ở tầng cột chưa có payload — nạp bổ sung.
    missing = [t for t, c in cands.items() if not c.schema_json]
    if missing:
        pts, _ = await qdrant.scroll(
            f"schema_collection_{domain}", limit=len(missing), with_payload=True, with_vectors=False,
            scroll_filter=Filter(should=[FieldCondition(key="table_name", match=MatchValue(value=t)) for t in missing]),
        )
        for pt in pts:
            p = pt.payload or {}
            c = cands[p["table_name"]]
            c.desc, c.row_count = p.get("table_desc", ""), p.get("row_count", 0)
            c.fk_tables, c.schema_json = p.get("fk_tables", []), p.get("schema_json", "")

    # Quét từ vựng trên TOÀN BỘ bảng: bảng có mô tả / tên khớp nguyên cụm luôn được vào
    # danh sách, kể cả khi vector xếp nó ngoài top-K ("Nganh" từng đứng hạng 26/253 cho
    # câu "bao nhiêu ngành đào tạo" vì mọi bảng *DaoTao khác đều khớp "đào tạo").
    query_norm = normalize(user_query)
    for p in await _catalog(domain):
        lex = _lexical_score(query_norm, p["table_name"], p.get("table_desc", ""))
        if lex >= 0.8 and p["table_name"] not in cands:
            c = get(p["table_name"])
            c.desc, c.row_count = p.get("table_desc", ""), p.get("row_count", 0)
            c.fk_tables, c.schema_json = p.get("fk_tables", []), p.get("schema_json", "")
    for c in cands.values():
        c.lexical = _lexical_score(query_norm, c.table, c.desc)

    ranked = sorted(cands.values(), key=lambda c: c.score, reverse=True)[:CANDIDATES]

    # Bảng có quy tắc nghiệp vụ (TABLE_RULES) là bảng trọng yếu — luôn cho LLM thấy, kèm quy tắc,
    # để câu hỏi mơ hồ ("tín chỉ tích luỹ", "lượt học") có cơ hội chọn đúng dù vector xếp thấp.
    present = {c.table for c in ranked}
    for p in await _catalog(domain):
        t = p["table_name"]
        if t in settings.TABLE_RULES and t not in present:
            c = cands.get(t) or Candidate(table=t)
            c.desc, c.row_count = p.get("table_desc", ""), p.get("row_count", 0)
            c.fk_tables, c.schema_json = p.get("fk_tables", []), p.get("schema_json", "")
            ranked.append(c)
    logger.info("[SchemaAgent] ứng viên: %s",
                ", ".join(f"{c.table}={c.score:.2f}(t{c.table_score:.2f}/c{c.column_score:.2f}/l{c.lexical:.1f}/p{c.prior:.1f})" for c in ranked))
    return ranked


def _format_candidates(cands: list[Candidate]) -> str:
    lines = []
    for c in cands:
        parts = [f"- {c.table}"]
        if c.desc:
            parts.append(f"— {c.desc}")
        parts.append(f"({c.row_count:,} dòng)".replace(",", "."))
        if c.matched_columns:
            parts.append("| cột khớp: " + ", ".join(c.matched_columns))
        if c.fk_tables:
            parts.append("| liên kết: " + ", ".join(c.fk_tables[:8]))
        lines.append(" ".join(parts))
    return "\n".join(lines)


async def _select_tables(user_query: str, cands: list[Candidate]) -> list[str]:
    rules = "\n".join(f"- {k}: {v}" for k, v in settings.TABLE_RULES.items())
    messages = [
        SystemMessage(content=SCHEMA_SELECT_SYSTEM),
        HumanMessage(content=SCHEMA_SELECT_HUMAN.format(
            user_query=user_query, candidates=_format_candidates(cands), rules=rules,
        )),
    ]
    try:
        result = await _llm.with_structured_output(TableSelection).ainvoke(messages)
        picked = [t.strip() for t in result.tables if t.strip()]
    except Exception as exc:
        logger.error("[SchemaAgent] LLM chọn bảng lỗi: %s", exc)
        picked = []

    allowed = {c.table for c in cands} | {t for c in cands for t in c.fk_tables}
    valid = [t for t in picked if t in allowed]
    dropped = set(picked) - set(valid)
    if dropped:
        logger.warning("[SchemaAgent] LLM trả bảng ngoài danh sách, bỏ: %s", dropped)
    if not valid:
        valid = [c.table for c in cands[:FALLBACK_PICK]]
        logger.warning("[SchemaAgent] không có lựa chọn hợp lệ — dùng top-%d: %s", FALLBACK_PICK, valid)
    return valid


_METRIC_VECTOR_PICK = 5   # số chỉ tiêu gần nghĩa lấy thêm ngoài nhóm khớp chữ
_METRIC_MAX = 8           # tối đa chỉ tiêu ứng viên đưa cho LLM


async def _metric_candidates(d: Dictionary, texts: list[str]) -> list[str] | None:
    """
    Chỉ tiêu ứng viên cho LLM chọn, thay vì cả danh mục (81 chỉ tiêu — phiếu dài, LLM hay chọn nhầm chỉ tiêu "anh em"):
      - khớp chữ (code): chỉ tiêu có cách gọi nằm trong câu hỏi, cụm khớp dài trước; cộng các chỉ tiêu mơ hồ ("điểm
        trung bình") — luôn có mặt;
      - gần nghĩa (Qdrant): thêm tối đa 5 chỉ tiêu gần câu hỏi nhất, bỏ cái đã có;
      - tối đa 8. Không tìm được (Qdrant lỗi) thì None — đưa cả danh mục như cũ.
    """
    names = d.metric_names()
    if not names:
        return None
    lens = {m: max(d.metric_match_length(m, t) for t in texts) for m in names}
    lexical = [m for m in sorted(names, key=lambda m: -lens[m]) if lens[m] > 0]
    lexical += [m for m in d.metric_ambiguity(texts[0])[0] if m not in lexical]
    try:
        hits = await metric_index.search(d, texts[0], _METRIC_VECTOR_PICK + len(lexical))
    except Exception as exc:
        logger.warning("[SchemaAgent] không tìm được chỉ tiêu theo nghĩa, đưa cả danh mục: %s", exc)
        return None
    vector = [n for n, _ in hits if n not in lexical][:_METRIC_VECTOR_PICK]
    picked = (lexical + vector)[:_METRIC_MAX]
    logger.info("[SchemaAgent] chỉ tiêu ứng viên: khớp chữ %s | gần nghĩa %s", lexical[:_METRIC_MAX],
                [n for n in vector if n in picked])
    return picked


def _dictionary_tables(d: Dictionary, user_query: str, cands: list[Candidate],
                       metrics: set[str] | None = None) -> list[str]:
    """
    Bảng của từ điển được in đầy đủ vào prompt. Khối còn ngắn thì đưa hết để LLM tự chọn.
    Vượt ngân sách token thì chỉ đưa bảng liên quan: bảng có cách gọi khớp nguyên văn câu hỏi,
    bảng nằm trong danh sách ứng viên (theo điểm), cộng bảng cầu nối, tới khi hết ngân sách.
    """
    budget = settings.semantic_dictionary_token_budget
    if estimate_tokens(d.render(metrics=metrics)) <= budget:
        return list(d.tables)
    ordered = d.keyword_hits(user_query) + [c.table for c in cands if c.table in d.tables]
    picked: list[str] = []
    for t in dict.fromkeys(ordered):
        if picked and estimate_tokens(d.render(picked + [t], metrics=metrics)) > budget:
            break
        picked.append(t)
    picked += [t for t in d.bridge(picked) if t in d.tables]
    logger.info("[SchemaAgent] từ điển vượt %d token — chỉ đưa %s", budget, picked)
    return picked


@dataclass
class _Checked:
    tables: list[str]
    metric: Optional[str]
    values: list[dict]          # hợp lệ
    rejected: list[dict]        # không có trong dữ liệu, kèm lý do
    conflicts: list[str]        # chỉ tiêu mâu thuẫn với giá trị câu hỏi nhắc
    errors: list[str]           # gửi lại LLM để chọn lại
    rule: Optional[str] = None
    rule_mode: Optional[str] = None
    notes: list[str] = field(default_factory=list)   # ghi chú cho người xem (popup), không bắt LLM chọn lại


def _apply_alias(d: Dictionary, v: dict) -> dict:
    """
    Cụm từ trùng một cách gọi đã khai thì dùng đúng cột + mã đã khai: admin khai "cntt → 7480201"
    là sự thật, không cần LLM đoán. LLM ghi tenVietTat = 'CNTT' hay ghi thiếu một mã của "qtkd"
    thì đổi lại — không tốn thêm lượt LLM.
    """
    hit = d.alias_lookup(v["phrase"], prefer_table=v["table"])
    if not hit:
        return v
    table, column, codes, _ = hit
    if (table, column) not in d.equivalent_columns(v["table"], v["column"]):
        # Đổi sang CỘT KHÁC chỉ khi cách gọi phủ hết phần mang giá trị của cụm (bỏ tên bảng / cột, từ nối):
        # "ngành CNTT" → Nganh.ma được; "sinh viên Nam Hoàng" có cách gọi "nam" (giới tính) nhưng còn "Hoàng" →
        # đó là họ tên, giữ lựa chọn của LLM. Đổi theo một phần của cụm từng biến "tên Nam Hoàng" thành "mọi sinh viên nam".
        names = {normalize(n) for n in d.aliases_of(table, column)}
        words = {w[2] for w in question_tokens(v["phrase"])}
        covered = {x for n in names if f" {n} " in f" {normalize(v['phrase'])} " for x in n.split()}
        generic = _name_words(d, table, column) | _name_words(d, v["table"], v["column"]) | _FILLER
        rest = words - covered - generic
        if rest:
            logger.info("[SchemaAgent] \"%s\": không đổi sang %s.%s theo cách gọi — cụm còn %s ngoài cách gọi",
                        v["phrase"], table, column, sorted(rest))
            return v
    value = codes[0] if len(codes) == 1 else codes
    if (table, column) != (v["table"], v["column"]) or value != v["value"]:
        logger.info("[SchemaAgent] \"%s\": %s.%s = %r → %s.%s = %r (theo cách gọi đã khai)",
                    v["phrase"], v["table"], v["column"], v["value"], table, column, value)
    return {**v, "table": table, "column": column, "value": value}


def _merge_split_phrases(d: Dictionary, values: list[dict]) -> list[dict]:
    """
    LLM hay tách "CNTT CLC" thành hai cụm "CNTT" + "CLC" trên cùng cột — đổi riêng từng cụm thì
    "CLC" thành mọi mã chất lượng cao. Cùng một cột mà có nhiều cụm: ghép lại tra lần nữa, khớp được
    cách gọi DÀI hơn từng cụm riêng ("cntt clc") thì gộp thành một điều kiện. Không khớp ("CNTT" và
    "ATTT" khi so sánh hai ngành) thì giữ nguyên các điều kiện.
    """
    groups: dict[tuple[str, str], list[dict]] = {}
    for v in values:
        groups.setdefault((v["table"], v["column"]), []).append(v)
    out = []
    for (table, column), group in groups.items():
        # "CNTT" nằm trọn trong "CNTT UDU" (LLM ghi cả hai): giữ cụm dài, bỏ cụm con.
        norm = [f" {normalize(v['phrase'])} " for v in group]
        group = [v for i, v in enumerate(group)
                 if not any(j != i and norm[i] != norm[j] and norm[i] in norm[j] for j in range(len(group)))]
        if len(group) > 1:
            joined = " ".join(v["phrase"] for v in group)
            hit = d.alias_lookup(joined, prefer_table=table)
            single = max((h[3] for h in (d.alias_lookup(v["phrase"], table) for v in group) if h), default=0)
            if hit and (hit[0], hit[1]) == (table, column) and hit[3] > single:
                logger.info("[SchemaAgent] gộp %s thành \"%s\" → %s", [v["phrase"] for v in group], joined, hit[2])
                group = [{**group[0], "phrase": joined, "value": hit[2][0] if len(hit[2]) == 1 else hit[2]}]
        out += group
    return out


def _phrase_span(qtoks: list[tuple], phrase: str) -> tuple[int, int] | None:
    """Vị trí cụm LLM ghi trong câu hỏi — so bỏ dấu, rồi so gộp phụ âm đầu. None nếu LLM viết lại khác câu."""
    p = question_tokens(phrase)
    n = len(p)
    for idx in (2, 3):
        seq, key = [w[idx] for w in qtoks], [w[idx] for w in p]
        for i in range(len(seq) - n + 1) if n else ():
            if seq[i:i + n] == key:
                return i, i + n
    return None


def _name_words(d: Dictionary, table: str, column: str) -> set[str]:
    """Các chữ (bỏ dấu) trong tên gọi của bảng và cột: tên DB, tên hiển thị, từ đồng nghĩa ("ngành", "tên", "khoá")."""
    t = d.tables.get(table)
    c = t.column(column) if t else None
    names = [table, column] + ([t.display_name or ""] + t.synonyms if t else []) + ([c.display_name or ""] + c.synonyms if c else [])
    return {w[2] for name in names for w in question_tokens(name)}


def _ground_free_text(d: Dictionary, table: str, column: str, value: str, texts: list[str]) -> str | None:
    """
    Giá trị lọc trên cột chữ tự do (họ tên, tên ngành, tên môn) không có danh sách để đối chiếu như cột mã, nên phải
    lấy từ CHỮ NGƯỜI DÙNG GÕ (câu gốc hoặc câu đã làm rõ). LLM có lúc tự chế giá trị ("['CNTT', 'QTKD', ...]" chép từ
    mô tả cột khi câu chỉ hỏi "bao nhiêu ngành") hoặc viết dài hơn ("Nguyễn Minh Quang" khi người dùng gõ "minh quang").
    So bỏ dấu, chịu lỗi chính tả. Trả về:
      - None khi không chữ nào của giá trị có trong câu (bỏ qua từ nối, tên gọi chung của bảng / cột như "ngành",
        "tên"): điều kiện do LLM tự thêm;
      - giá trị nguyên văn khi nó có trong câu, hoặc đủ mọi chữ chỉ khác thứ tự / cách viết ("12/03/2003" và
        "2003-03-12");
      - đoạn chữ liền nhau dài nhất của giá trị có trong câu, khi LLM viết dài hơn ("Nguyễn Minh Quang" → "Minh Quang");
      - còn lại (chỉ trùng vài con số) giữ nguyên giá trị.
    """
    vt = question_tokens(value)
    toks = [question_tokens(x) for x in texts if x]
    if not vt or not toks:
        return None
    if any(_phrase_span(tk, value) for tk in toks):
        return value
    generic = _name_words(d, table, column) | _FILLER
    seen = {w[i] for tk in toks for w in tk for i in (2, 3)}

    def found(w: tuple) -> bool:
        return w[2] in seen or w[3] in seen

    if not any(found(w) and len(w[2]) >= 2 and w[2] not in generic and not d.is_term(w[0]) for w in vt):
        return None
    if all(found(w) for w in vt):
        return value
    for n in range(len(vt) - 1, 0, -1):
        for i in range(len(vt) - n + 1):
            part = vt[i:i + n]
            if not any(ch.isalpha() for w in part for ch in w[2]):
                continue  # đoạn toàn số: thường là LLM đổi cách viết (ngày tháng), không cắt
            if n == 1 and (len(part[0][2]) < 3 or part[0][2] in generic):
                continue
            sub = " ".join(w[0] for w in part)  # giữ chữ LLM viết (thường đủ dấu, gần với dữ liệu hơn)
            if d.is_term(sub):
                continue
            if any(_phrase_span(tk, sub) for tk in toks):
                return sub
    return value


def _empty(value) -> bool:
    items = value if isinstance(value, list) else [value]
    return all(x is None or (isinstance(x, str) and not x.strip("%").strip()) for x in items) or not items


def _keys(value) -> set[str]:
    return {value_key(x) for x in (value if isinstance(value, list) else [value])}


def _reconcile_scan(d: Dictionary, question: str, values: list[dict], metric: str | None,
                    rule: dict | None) -> tuple[list[dict], list[str]]:
    """
    Đối chiếu các cụm LLM trích với các cụm CODE tự quét được trong câu hỏi (Dictionary.scan). LLM đọc từ điển
    theo xác suất nên có lúc cắt sai ("cntt udu" thành "cntt" + "udu") hay bỏ sót ("suất xắc"); cách gọi admin đã
    khai thì khớp chữ là chắc chắn.
      - Cụm khớp cách gọi đã khai, đúng một cột, mà LLM cắt / gán khác: thay bằng điều kiện theo cách gọi (code thắng).
      - Cụm LLM bỏ sót, hoặc khớp nhiều cột, hoặc chỉ khớp chữ của giá trị: KHÔNG tự thêm (có thể là phủ định, so
        sánh, hay nhắc qua) — trả gợi ý để LLM chọn lại một lần. Đã có điều kiện tương đương (giá trị LLM chọn,
        điều kiện luôn lọc của chỉ tiêu, cột của quy tắc) thì thôi.
    """
    hits = d.scan(question)
    if not hits:
        return values, []
    qtoks = question_tokens(question)
    spans = [_phrase_span(qtoks, v["phrase"]) for v in values]
    defaults = d.default_conditions(metric) if metric else []
    rule_cols = {(c["table"], c["column"]) for c in (rule or {}).get("conditions", [])}

    def on(v: dict, t: tuple) -> bool:
        return (v["table"], v["column"]) in d.equivalent_columns(t[0], t[1])

    hints = []
    for h in hits:
        over = [k for k, sp in enumerate(spans) if sp and sp[0] < h.end and h.start < sp[1]]
        if h.explicit and len(h.targets) == 1:
            t = h.targets[0]
            if len(over) == 1 and on(values[over[0]], t) and _keys(values[over[0]]["value"]) == _keys(t[2]):
                continue
            if over:
                # Chỉ thay điều kiện CÙNG cột, hoặc điều kiện có cụm nằm gọn trong cách gọi (LLM cắt lẻ "cntt" + "udu").
                # LLM gộp nhiều thứ vào một cụm ("khóa d23 cntt udu" → namBatDau = 2023) thì điều kiện cột khác là
                # đúng, giữ lại; cách gọi mới được THÊM vào. Thay hết từng làm mất điều kiện khoá.
                drop = [k for k in over if on(values[k], t)
                        or (spans[k] and h.start <= spans[k][0] and spans[k][1] <= h.end)
                        or _keys(values[k]["value"]) == _keys(t[2])]  # đúng mã nhưng LLM đặt nhầm cột (SinhVien.ma = '7480201_UDU')
                logger.info("[SchemaAgent] quét câu hỏi: %s → \"%s\" %s.%s = %r (theo cách gọi đã khai)",
                            [values[k]["phrase"] for k in drop] or "thêm", h.phrase, t[0], t[1], t[2])
                for k in sorted(drop, reverse=True):
                    values.pop(k)
                    spans.pop(k)
                values.append({"phrase": h.phrase, "table": t[0], "column": t[1],
                               "value": t[2][0] if len(t[2]) == 1 else list(t[2])})
                spans.append((h.start, h.end))
                continue
        elif any(on(values[k], t) for k in over for t in h.targets):
            continue
        covered = False
        for t in h.targets:
            eq, want = d.equivalent_columns(t[0], t[1]), _keys(t[2])
            if (any((v["table"], v["column"]) in eq and _keys(v["value"]) & want for v in values)
                    or any((dc["table"], dc["column"]) in eq and _keys(dc["values"]) & want for dc in defaults)
                    or rule_cols & eq):
                covered = True
        if covered:
            continue
        opts = " | ".join(f"{t[0]}.{t[1]} = {', '.join(repr(x) for x in t[2])}" for t in h.targets)
        hints.append(f"Câu hỏi có cụm \"{h.phrase}\" khớp từ điển ({opts}) nhưng kế hoạch chưa dùng. Nếu câu hỏi lọc "
                     "theo giá trị này thì thêm vào values (chọn đúng một cột theo ý câu hỏi); nếu không thì giữ nguyên.")
    return values, hints


def _context_aliases(d: Dictionary, values: list[dict], question: str, original: str,
                     previous: str) -> tuple[list[dict], list[str], list[str]]:
    """
    Câu router viết lại ("câu đã làm rõ") có thể đổi chữ người dùng gõ ("cntt udu" thành "Công nghệ thông tin UDU")
    làm mất cách gọi. Chữ NGƯỜI DÙNG GÕ đáng tin hơn câu viết lại, nên đối chiếu thêm:
      - câu gốc đang hỏi: cách gọi đã khai trong đó thắng giá trị kế hoạch trên cùng cột; kế hoạch thiếu → gợi ý chọn lại;
      - câu hỏi trước của người dùng (khi câu này là câu nối tiếp): chỉ SỬA giá trị kế hoạch trên cùng cột, và chỉ khi
        cụm của giá trị đó không có trong câu gốc (tức nó đến từ câu viết lại / lịch sử). Không tự thêm điều kiện cũ.
    Trả (giá trị, gợi ý cho LLM, ghi chú cho người xem).
    """
    hints, notes = [], []
    if not original or normalize(original) == normalize(question):
        return values, hints, notes
    orig_toks = question_tokens(original)
    claimed: set[tuple[str, str]] = set()
    for source, text in (("câu gốc", original), ("câu hỏi trước", previous)):
        if not text:
            continue
        for h in d.scan(text):
            if not h.explicit or len(h.targets) != 1:
                continue
            t = h.targets[0]
            eq = d.equivalent_columns(t[0], t[1])
            if eq & claimed:
                continue  # nguồn ưu tiên hơn đã nói về cột này
            claimed |= eq
            value = t[2][0] if len(t[2]) == 1 else list(t[2])
            on_col = [k for k, v in enumerate(values) if (v["table"], v["column"]) in eq]
            if source == "câu hỏi trước":
                on_col = [k for k in on_col if _phrase_span(orig_toks, values[k]["phrase"]) is None]
            for k in on_col:
                v = values[k]
                if _keys(v["value"]) != _keys(t[2]):
                    logger.info("[SchemaAgent] theo %s \"%s\": %s.%s = %r → %r (câu viết lại đã đổi chữ)",
                                source, h.phrase, v["table"], v["column"], v["value"], value)
                    notes.append(f"Câu viết lại đổi chữ \"{h.phrase}\" ({source}) — hệ thống dùng đúng cách gọi đã khai.")
                    values[k] = {**v, "phrase": h.phrase, "table": t[0], "column": t[1], "value": value}
            if not on_col and source == "câu gốc":
                hints.append(f"Câu hỏi của người dùng có cụm \"{h.phrase}\" ({t[0]}.{t[1]} = "
                             f"{', '.join(repr(x) for x in t[2])}) nhưng kế hoạch chưa dùng. Nếu câu hỏi lọc theo giá trị "
                             "này thì thêm vào values; nếu không thì giữ nguyên.")
    return values, hints, notes


def _entity_columns(d: Dictionary, table: str) -> tuple[str | None, str | None]:
    """(cột khoá chính, cột nhãn) của bảng theo vai trò đã khai — để chia nhóm theo đối tượng có cả mã lẫn tên."""
    return d.entity_columns(table)


def _check_shape(d: Dictionary, sel: BaseModel | None, values: list[dict],
                 texts: list[str] | None = None) -> tuple[list[dict], str | None, int | None]:
    """
    Soát ba ô chia nhóm / sắp xếp / lấy mấy nhóm của phiếu (nhánh B):
      - cột phải có thật trong từ điển; cột sai thì bỏ;
      - chia theo đối tượng (cột khoá hoặc nhãn) thì lấy cả mã lẫn tên — người trùng tên không bị gộp;
      - nhiều giá trị cùng một cột danh sách đóng ("nam và nữ") là chia theo cột đó;
      - sắp xếp / lấy mấy nhóm chỉ có nghĩa khi có chia nhóm.
    """
    picks = list(getattr(sel, "group_by", None) or []) if sel is not None else []
    group: list[dict] = []

    def add(table: str, column: str) -> None:
        if {"table": table, "column": column} not in group:
            group.append({"table": table, "column": column})

    ranking = sel is not None and (getattr(sel, "order", None) or getattr(sel, "top_n", None))
    entity = None
    for g in picks:
        t = d.tables.get(g.table)
        if t is None or t.column(g.column) is None:
            logger.warning("[SchemaAgent] bỏ cột chia nhóm không có trong từ điển: %s.%s", g.table, g.column)
            continue
        table, column = g.table, g.column
        # Cột mã trỏ sang bảng khác (DiemHocPhan.maHocPhan → HocPhan.ma): chia theo đối tượng của bảng đó (mã + tên)
        # để câu trả lời hiện "Đại số" chứ không phải "BAS1201".
        ref = next(((r.to_table, r.to_column) for r in d.relationships
                    if (r.from_table, r.from_column) == (table, column) and r.cardinality in ("many_to_one", "one_to_one")), None)
        if ref and all(_entity_columns(d, ref[0])):
            table, column = ref
        entity = entity or table
        if ranking and table != entity and texts:
            # Câu xếp hạng: đối tượng chính luôn giữ; cột chi tiết của bảng khác chỉ giữ khi câu hỏi nhắc tới bảng đó
            # ("… và là những MÔN nào"). "ai trượt nhiều nhất" không nhắc môn → không chia theo môn.
            tb = d.tables[table]
            names = [tb.display_name or ""] + tb.synonyms
            if not any(n and _phrase_span(question_tokens(x), n) for n in names for x in texts):
                logger.info("[SchemaAgent] bỏ chia nhóm theo %s.%s: câu xếp hạng không nhắc tới %s", table, column, table)
                continue
        key, label = _entity_columns(d, table)
        if column in (key, label) and key and label:
            add(table, key)
            add(table, label)
        else:
            add(table, column)
    by_col: dict[tuple[str, str], set[str]] = {}
    for v in values:
        if v.get("match") != "contains":
            by_col.setdefault((v["table"], v["column"]), set()).update(_keys(v["value"]))
    for (table, column), keys in by_col.items():
        c = d.tables[table].column(column) if table in d.tables else None
        if len(keys) > 1 and c is not None and c.enum_values():
            add(table, column)
    q = f" {normalize(texts[0])} " if texts else ""
    if q and not re.search(r" (nhat|top|xep hang|dung dau) ", q):
        ranking = False  # câu không xếp hạng: bỏ sắp xếp / lấy mấy nhóm LLM tự điền
    if q and group and not ranking and not re.search(
            r" (theo|tung|moi|nao|ai|nhung|cac|so sanh|phan bo|co cau|danh sach|liet ke) ", q):
        # Giữ cột chia nhóm suy từ nhiều giá trị cùng cột ("nam và nữ"); bỏ phần LLM tự điền không có căn cứ.
        auto = {(t, c) for (t, c), keys in by_col.items() if len(keys) > 1}
        dropped = [g for g in group if (g["table"], g["column"]) not in auto]
        if dropped:
            logger.info("[SchemaAgent] bỏ chia nhóm %s: câu hỏi không có chữ chia nhóm / xếp hạng",
                        [f'{g["table"]}.{g["column"]}' for g in dropped])
        group = [g for g in group if (g["table"], g["column"]) in auto]
    order = getattr(sel, "order", None) if sel is not None and group and ranking else None
    top_n = getattr(sel, "top_n", None) if sel is not None and group and ranking else None
    if top_n is not None and (not isinstance(top_n, int) or top_n < 1):
        top_n = None
    if top_n and not order:
        order = "desc"
    if order and not top_n and texts:
        # LLM điền sắp xếp mà bỏ trống số lượng: "top 5" / "5 môn …" → 5; "… nhiều nhất / cao nhất" → 1.
        q = normalize(texts[0])
        m = re.search(r"\btop\s*(\d+)\b", q) or re.search(r"\b(\d+)\s+(mon|sinh vien|nganh|lop|hoc phan|khoa)\b", q)
        if m:
            top_n = int(m.group(1))
        elif re.search(r"(^|\s)nhat(\s|$)", q):
            top_n = 1
    return group, order, top_n


_RULE_GENERIC = {"hoc", "luc", "diem", "dat", "loai", "du", "sinh", "vien", "dang", "con", "bi", "duoi", "tren", "gan", "can"}


def _unasked_sibling_base(d: Dictionary, metric: str, texts: list[str]) -> str | None:
    """
    Chỉ tiêu LLM chọn mà câu hỏi không có căn cứ: không chữ nào khớp cách gọi, và giá trị điều kiện luôn lọc ("Đã tốt
    nghiệp") cũng không có trong câu ("có bao nhiêu nam và nữ" chọn nhầm so_sv_da_tot_nghiep → 0). Trả chỉ tiêu GỐC cùng
    bảng — chỉ tiêu có cách gọi "bao nhiêu <bảng>" / "số <bảng>" (SinhVien → so_sinh_vien) — để giữ cách hiểu mặc định.
    """
    found = d.metric(metric)
    if not found or any(d.metric_match_length(metric, t) for t in texts):
        return None
    conds = d.default_conditions(metric)
    vals = [str(x) for c in conds for x in c["values"]]
    if not vals or any(_phrase_span(question_tokens(t), x) for t in texts for x in vals):
        return None
    table = found[0]
    generic = {normalize(f"{p} {n}") for n in [table.display_name or ""] + table.synonyms if n for p in ("bao nhiêu", "số")}
    for m in table.metrics:
        if m["name"] != metric and m.get("expr") and generic & {normalize(x) for x in m.get("synonyms") or []}:
            return m["name"]
    return None


def _drop_unasked_rule(d: Dictionary, chk: "_Checked", texts: list[str]) -> None:
    """
    Quy tắc có điều kiện (chế độ đếm) bị bỏ khi:
      - câu hỏi không có chữ đặc trưng nào của quy tắc ("nợ", "xuất sắc", "trượt"…; so gộp phụ âm đầu nên "suất xắc"
        vẫn khớp) — LLM tự gắn ("thôi học nhiều nhất" kèm quy tắc nợ tín chỉ → chỉ đếm người vừa thôi học vừa nợ);
      - hoặc chỉ tiêu đã luôn lọc đúng điều kiện của quy tắc (so_sv_no_tin_chi luôn lọc tongSoTinChiNo > 0) — trùng,
        giữ thì câu không dịch được ở nhánh B.
    """
    rule = d.rule(chk.rule)
    if not rule:
        return
    words = {w[3] for n in [rule.get("label") or ""] + (rule.get("synonyms") or []) for w in question_tokens(n)}
    words -= {w[3] for w in question_tokens(" ".join(_RULE_GENERIC | _FILLER))}
    asked = {w[3] for x in texts for w in question_tokens(x)}
    if words and not words & asked:
        logger.info("[SchemaAgent] bỏ quy tắc %s: câu hỏi không có chữ nào của quy tắc (%s)", chk.rule, sorted(words))
        chk.rule, chk.rule_mode = None, None
        return
    if chk.metric:
        have = {(c["table"], c["column"], "=", value_key(x)) for c in d.default_conditions(chk.metric) for x in c["values"]}
        have |= {(c["table"], c["column"], c["op"], value_key(c["value"])) for c in d.default_comparisons(chk.metric)}
        need = {(c["table"], c["column"], c["op"], value_key(x)) for c in rule["conditions"] for x in (c.get("values") or [])}
        if need and need <= have:
            logger.info("[SchemaAgent] bỏ quy tắc %s: chỉ tiêu %s đã luôn lọc đúng điều kiện này", chk.rule, chk.metric)
            chk.rule, chk.rule_mode = None, None


def _apply_timeframe(d: Dictionary, chk: "_Checked", metric: str | None, tables: list[str], group_by: list[dict],
                     texts: list[str], drop_guesses: bool = True) -> tuple[list[str], list[dict], str | None]:
    """
    Cụm thời gian tương đối ("năm nay", "kỳ này", "kỳ trước", "năm ngoái") → điều kiện lọc trên cột kỳ / năm đã khai của
    bảng chỉ tiêu (không có chỉ tiêu thì bảng chính của chủ đề / bảng đầu tiên có khai). Điều kiện LLM tự đoán cho cụm đó
    (học kỳ 20251–20253, "khoá 2023"…) bị bỏ — code dịch từ lịch, không đoán. Hai cụm ("kỳ này so với kỳ trước") thì lọc
    cả hai và chia nhóm theo cột kỳ / năm. Khoảng thời gian ("3 năm gần đây", "từ 2022 đến 2024") lọc cả khoảng; "theo từng
    năm / kỳ" chia nhóm theo cột kỳ / năm (bảng ghi theo kỳ mà hỏi theo năm thì theo năm học của bảng lịch).
    Trả (bảng, chia nhóm, ghi chú cho câu trả lời khi bảng không tính theo kỳ / năm).
    """
    from semantic import timeframe

    found = timeframe.find_phrases(texts)
    by = timeframe.group_by_period(texts)  # "theo từng năm / kỳ" — chia nhóm theo cột kỳ / năm
    if (not found and not by) or (found and d.calendar is None):
        return tables, group_by, None
    target = None
    if metric and d.metric(metric):
        target = d.metric(metric)[0]
    else:
        subject = d.subject_for(None, tables, {v["table"] for v in chk.values})
        order = (subject["base_tables"] if subject else []) + tables
        target = next((d.tables[t] for t in order if t in d.tables and d.tables[t].period), None)
    if target is None or not target.period:
        what = f'bảng {target.display_name or target.name}' if target else "dữ liệu được hỏi"
        logger.info("[SchemaAgent] câu hỏi có cụm thời gian %s nhưng %s chưa khai cột kỳ / năm — để nguyên",
                    [p for p, _ in found], what)
        if target is None or not found:
            return tables, group_by, None
        said = ", ".join(f'"{_surface(next((t for t in texts if p in normalize(t)), texts[0]), p)}"' for p, _ in found)
        return tables, group_by, (f"Câu hỏi có {said} nhưng số liệu của {what} không tách theo năm / kỳ (ví dụ số "
                                  "cộng dồn cả khoá). Phải nói rõ con số là toàn bộ, không riêng mốc thời gian đó.")
    spec = target.period
    words = {timeframe.normalize(p) for p, _ in found}

    def about_time(v: dict) -> bool:
        ph = timeframe.normalize(v.get("phrase", ""))
        if any(w in ph or (ph and ph in w) for w in words):
            return True  # điều kiện LLM gắn cho chính cụm "năm nay"
        if not drop_guesses:
            # Luồng chủ đề: thời gian do AI ghi trong phiếu (period_range) — chỉ gộp điều kiện AI ghi trùng chính cụm đó,
            # không bỏ điều kiện khác của AI ("các kỳ chính" trên bảng lịch là điều kiện thật, không phải đoán).
            return False
        # Cùng cột kỳ / năm hoặc bảng lịch mà cụm không có con số nào (người dùng không nói "2024", "học kỳ 1") là đoán.
        cal_table = get_settings().SEMANTIC_CALENDARS.get(d.domain, {}).get("table")
        explicit = any(ch.isdigit() for ch in ph)
        return not explicit and ((v["table"], v["column"]) == (spec["table"], spec["column"]) or v["table"] == cal_table)

    dropped = [v for v in chk.values if about_time(v)]
    if dropped:
        logger.info("[SchemaAgent] bỏ điều kiện thời gian LLM tự đoán: %s",
                    [f'"{v.get("phrase")}" {v["table"]}.{v["column"]} = {v["value"]!r}' for v in dropped])
        chk.values = [v for v in chk.values if not about_time(v)]
        keep = {v["table"] for v in chk.values + chk.rejected} | {g["table"] for g in group_by} | {target.name}
        if chk.rule and d.rule(chk.rule):
            keep |= set(d.rule_tables(d.rule(chk.rule)))
        tables = [t for t in tables if t in keep or t not in {v["table"] for v in dropped}]
    # Kỳ người dùng tự nêu ("học kỳ 1 năm 2024") nằm ở bảng lịch: chuyển sang đúng cột kỳ của bảng chỉ tiêu để cùng cột
    # với "kỳ này" (ghép thành IN + chia nhóm theo kỳ) — để hai cột khác nhau thì AND ra rỗng.
    cal = get_settings().SEMANTIC_CALENDARS.get(d.domain, {})
    explicit = []
    if spec["kind"] == "semester":
        for v in chk.values:
            if (v["table"], v["column"]) == (cal.get("table"), cal.get("code")) and (v["table"], v["column"]) != (spec["table"], spec["column"]):
                logger.info("[SchemaAgent] đổi \"%s\" %s.%s → %s.%s (cùng cột kỳ với cụm thời gian)", v.get("phrase"),
                            v["table"], v["column"], spec["table"], spec["column"])
                v.update(table=spec["table"], column=spec["column"])
                explicit.append(v)
    values = [x for v in explicit for x in (v["value"] if isinstance(v["value"], list) else [v["value"]])]
    for phrase, meaning in found:
        vals, note = timeframe.resolve(d.calendar, meaning, spec["kind"])
        if not vals:
            continue
        original = next((t for t in texts if phrase in timeframe.normalize(t)), texts[0])
        said = _surface(original, phrase)
        values += vals
        chk.values.append({"phrase": said, "table": spec["table"], "column": spec["column"],
                           "value": vals[0] if len(vals) == 1 else vals, "source": "time",
                           "time_note": f"{note}; {timeframe.now_note(d.calendar)}"})
        logger.info("[SchemaAgent] thêm điều kiện thời gian \"%s\" → %s.%s = %r (%s)", said, spec["table"],
                    spec["column"], vals[0] if len(vals) == 1 else vals, note)
    if ((len(found) > 1 or explicit) and values) or by:
        # Chia theo cột kỳ / năm của bảng chỉ tiêu. Hỏi "theo từng năm" mà bảng ghi theo học kỳ thì chia theo năm học
        # của bảng lịch (nối qua mã học kỳ), không chia theo từng kỳ.
        g_table, g_col = spec["table"], spec["column"]
        if by == "year" and spec["kind"] == "semester" and cal.get("table") and any(
                r.from_table == spec["table"] and r.from_column == spec["column"] and r.to_table == cal["table"]
                for r in d.relationships):
            g_table, g_col = cal["table"], cal["year"]
            # LLM đã chia theo cột mã học kỳ cho câu "theo từng năm" — thay bằng năm học
            group_by = [g for g in group_by if (g["table"], g["column"]) != (spec["table"], spec["column"])]
        taken = any((g["table"], g["column"]) in ((spec["table"], spec["column"]), (g_table, g_col))
                    or g["table"] == cal.get("table") for g in group_by)
        if not taken:
            logger.info("[SchemaAgent] chia nhóm theo thời gian: %s.%s", g_table, g_col)
            group_by = group_by + [{"table": g_table, "column": g_col}]
            if g_table not in tables:
                tables = tables + [g_table]
    if spec["table"] not in tables:
        tables = tables + [spec["table"]]
    used = {v["table"] for v in chk.values + chk.rejected} | {g["table"] for g in group_by} | {target.name}
    tables = [t for t in tables if t != cal.get("table") or t in used]
    return tables, group_by, None


def _surface(text: str, phrase_norm: str) -> str:
    """Chữ người dùng gõ (có dấu) ứng với cụm đã bỏ dấu — để câu trả lời / popup hiện "năm nay" thay vì "nam nay"."""
    toks = text.split()
    n = len(phrase_norm.split())
    for i in range(len(toks) - n + 1):
        cand = " ".join(toks[i:i + n])
        if normalize(cand) == phrase_norm:
            return cand.strip(" ?.,!")
    return phrase_norm


def _phrase_spans(phrases: list[str], text: str) -> list[tuple[int, int]]:
    """Vị trí (từ đầu, từ cuối) mọi chỗ một cụm nằm liền nguyên trong câu — so bỏ dấu + gộp phụ âm đầu."""
    from semantic.dictionary import _phon

    q = [w[3] for w in question_tokens(text)]
    out = []
    for ph in phrases:
        key = [_phon(w) for w in normalize(ph or "").split()]
        if key:
            out += [(i, i + len(key)) for i in range(len(q) - len(key) + 1) if q[i:i + len(key)] == key]
    return out


def _drop_rule_inside_metric(d: Dictionary, chk: "_Checked", texts: list[str]) -> None:
    """
    Quy tắc mà mọi chữ của nó trong câu hỏi đều nằm gọn trong cụm đã khớp chỉ tiêu thì chỉ tiêu đã nói đủ ý — bỏ quy tắc.
    "số sinh viên nợ tín chỉ trong kỳ này": cụm "nợ tín chỉ" của quy tắc no_tin_chi (nợ tích luỹ) nằm trong cụm "số sinh
    viên nợ tín chỉ trong kỳ" của chỉ tiêu so_sv_no_tin_chi_hoc_ky. Giữ quy tắc thì lọc thêm nợ tích luỹ (lệch số) và
    phiếu không dịch được ở nhánh B.
    """
    rule, found = d.rule(chk.rule), d.metric(chk.metric)
    if not rule or not found:
        return
    m = found[1]
    r_phr = [rule.get("label") or ""] + (rule.get("synonyms") or [])
    m_phr = [p for p in [m.get("label") or ""] + (m.get("synonyms") or []) if len(normalize(p).split()) >= 2]
    r_spans = [(t, sp) for t in texts for sp in _phrase_spans(r_phr, t)]
    if not r_spans:
        return
    if all(any(a <= sp[0] and sp[1] <= b for a, b in _phrase_spans(m_phr, t)) for t, sp in r_spans):
        logger.info("[SchemaAgent] bỏ quy tắc %s: chữ của quy tắc nằm gọn trong cụm của chỉ tiêu %s", chk.rule, chk.metric)
        chk.rule, chk.rule_mode = None, None


def _shape_from_question(d: Dictionary, question: str) -> tuple[list[dict], str | None]:
    """
    Câu "<đối tượng> nào … nhiều nhất" / "theo từng <đối tượng>" mà LLM không điền ô chia theo: tìm bảng có tên gọi
    (tên hiển thị, cách gọi bảng đã khai) đứng trước "nào" hoặc sau "theo (từng / mỗi)", chia theo mã + tên của bảng đó.
    """
    q = f" {normalize(question)} "
    for t in d.tables.values():
        for name in [t.display_name or ""] + t.synonyms:
            n = normalize(name)
            if len(n) < 3:
                continue
            if f" {n} nao " in q or any(f" {k} {n} " in q for k in ("theo", "theo tung", "moi", "tung")):
                key, label = _entity_columns(d, t.name)
                if key and label:
                    order = None
                    if " nhat " in q:  # "nhiều sinh viên thôi học nhất": hai chữ không cần đứng liền
                        order = "asc" if re.search(r" (it|thap|nho) ", q) else "desc"
                    return [{"table": t.name, "column": key}, {"table": t.name, "column": label}], order
    return [], None


def _infer_metric(d: Dictionary, chk: "_Checked") -> str | None:
    """
    Câu chia nhóm / xếp hạng mà LLM không chọn chỉ tiêu, nhưng ghi điều kiện lọc trùng đúng điều kiện "luôn lọc" của MỘT
    chỉ tiêu ("trượt" → DiemHocPhan.diemChu = 'F' = điều kiện của so_luot_truot): dùng chỉ tiêu đó và bỏ điều kiện trùng.
    Nhiều chỉ tiêu cùng khớp thì không đoán.
    """
    have = {(v["table"], v["column"], value_key(x)) for v in chk.values
            for x in (v["value"] if isinstance(v["value"], list) else [v["value"]])}
    hits = []
    for name in d.metric_names():
        conds = d.default_conditions(name)
        if conds and all((c["table"], c["column"], value_key(x)) in have for c in conds for x in c["values"]):
            hits.append((name, conds))
    if len(hits) != 1:
        return None
    name, conds = hits[0]
    covered = {(c["table"], c["column"]) for c in conds}
    chk.values = [v for v in chk.values if (v["table"], v["column"]) not in covered]
    logger.info("[SchemaAgent] suy chỉ tiêu %s từ điều kiện lọc trùng điều kiện luôn lọc của nó", name)
    return name


def _check_selection(d: Dictionary, sel: BaseModel, allowed: set[str], question: str = "",
                     original: str = "", previous: str = "") -> _Checked:
    """Đối chiếu kết quả LLM với từ điển. question = câu đã làm rõ; original / previous = chữ người dùng gõ."""
    errors: list[str] = []
    tables = [t.strip() for t in sel.tables if t.strip() in allowed]
    dropped = {t.strip() for t in sel.tables} - set(tables)
    if dropped:
        logger.warning("[SchemaAgent] LLM trả bảng ngoài danh sách, bỏ: %s", dropped)

    metric = sel.metric
    if metric:
        found = d.metric(metric)
        if found is None:
            errors.append(f"Chỉ tiêu {metric} không có trong từ điển.")
            metric = None
        elif found[0].name not in tables:
            tables.append(found[0].name)

    rule, rule_mode = getattr(sel, "rule", None), getattr(sel, "rule_mode", None)
    found_rule = d.rule(rule) if rule else None
    if rule and found_rule is None:
        errors.append(f"Quy tắc {rule} không có trong danh sách.")
        rule = None

    picked = []
    for raw in sel.values:
        if _empty(raw.value):  # LLM không biết giá trị (câu tham chiếu "người này" chưa làm rõ…) — bỏ, không bắt SQL lọc rỗng
            logger.warning("[SchemaAgent] bỏ giá trị rỗng: \"%s\" %s.%s = %r", raw.phrase, raw.table, raw.column, raw.value)
            continue
        if raw.table not in allowed:
            errors.append(f"Giá trị {raw.value!r} ({raw.phrase}): bảng {raw.table} không có trong từ điển hay danh sách bảng khác.")
            continue
        item = raw.model_dump()
        if isinstance(item["value"], list) and len(item["value"]) == 1:
            item["value"] = item["value"][0]  # ['Minh Quang'] → 'Minh Quang': cùng nghĩa, để các luật theo kiểu cột chạy đúng
        picked.append(_apply_alias(d, item))

    if question:
        # Cụm LLM ghi không có trong câu hỏi, cũng không ứng với cách gọi nào code quét được → LLM tự thêm điều kiện
        # câu hỏi không nhắc ("Đang học" khi chỉ hỏi điểm trung bình) — bỏ.
        texts = [question] + ([original] if original and original != question else [])
        toks = [question_tokens(x) for x in texts]
        hits = [h for x in texts for h in d.scan(x)]
        kept = []
        for v in picked:
            implied = any((v["table"], v["column"]) in d.equivalent_columns(t[0], t[1]) and _keys(v["value"]) & _keys(t[2])
                          for h in hits for t in h.targets)
            if all(_phrase_span(tk, v["phrase"]) is None for tk in toks) and not implied:
                logger.warning("[SchemaAgent] bỏ điều kiện câu hỏi không nhắc: \"%s\" %s.%s = %r",
                               v["phrase"], v["table"], v["column"], v["value"])
                continue
            # Cụm chỉ gọi tên loại đối tượng ("bao nhiêu NGÀNH" → Nganh.ma, "các MÔN" → HocPhan.ten) không nêu giá trị
            # nào — LLM hay lấy nó làm cớ chép ví dụ trong từ điển thành giá trị lọc. Bỏ, trừ khi code quét ra đúng giá trị.
            words = {w[2] for w in question_tokens(v["phrase"])} - _FILLER
            if not implied and not words:
                # Cụm toàn từ chung ("sinh viên", "các") không nêu giá trị nào — LLM gán đại ("sinh viên" → Đang học).
                logger.warning("[SchemaAgent] bỏ điều kiện: cụm \"%s\" không nêu giá trị (%s.%s = %r)",
                               v["phrase"], v["table"], v["column"], v["value"])
                continue
            if not implied and words and words <= _name_words(d, v["table"], v["column"]):
                logger.warning("[SchemaAgent] bỏ điều kiện: cụm \"%s\" chỉ là tên của %s.%s, không nêu giá trị (%r)",
                               v["phrase"], v["table"], v["column"], v["value"])
                continue
            kept.append(v)
        picked = kept
    picked, hints = _reconcile_scan(d, question, _merge_split_phrases(d, picked), metric, found_rule)
    errors += hints
    picked, hints, notes = _context_aliases(d, picked, question, original, previous)
    errors += hints

    user_texts = [x for x in (question, original) if x]
    user_hits = [h for x in user_texts for h in d.scan(x)]
    values, rejected, seen = [], [], set()
    for v in picked:
        key = (v["table"], v["column"], json.dumps(v["value"], ensure_ascii=False, sort_keys=True))
        if key in seen:  # LLM ghi một cụm hai lần (tenVietTat và ma) — sau khi đổi là trùng
            continue
        seen.add(key)
        items = v["value"] if isinstance(v["value"], list) else [v["value"]]
        problem = next((p for p in (d.value_problem(v["table"], v["column"], x) for x in items) if p), None)
        if problem and problem[0] == "alias":  # ghi cách gọi thay cho mã: đổi sang mã thật, không cần hỏi lại
            codes = problem[2]
            logger.info("[SchemaAgent] \"%s\": %r là cách gọi → mã %r", v["phrase"], v["value"], codes)
            v = {**v, "value": codes[0] if len(codes) == 1 else codes}
        elif problem:
            errors.append(f"Cụm \"{v['phrase']}\": {problem[1]}")
            if problem[0] == "not_in_list":
                # Cột có thật, giá trị không có: có thể câu hỏi hỏi đúng thứ chưa có dữ liệu — giữ để nói rõ.
                rejected.append({**v, "problem": problem[1]})
            else:
                # Cột không tồn tại: điều kiện vô nghĩa. Giữ lại thì SQL có nó → lỗi cột, bỏ nó → lint báo thiếu.
                logger.warning("[SchemaAgent] bỏ điều kiện \"%s\": %s", v["phrase"], problem[1])
            continue
        col_def = d.tables[v["table"]].column(v["column"]) if v["table"] in d.tables else None
        if col_def is not None and col_def.semantic_role == "measure" and user_texts:
            # "=" trên cột đo lường (số tín chỉ, điểm) chỉ có nghĩa khi câu hỏi nêu đúng con số đó ("nợ 3 tín chỉ").
            # "đang nợ tín chỉ" mà LLM ghi tongSoTinChiNo = 0 là tự chế — còn làm ngược nghĩa chỉ tiêu (> 0).
            nums = {w[2] for x in user_texts for w in question_tokens(x)}
            items = v["value"] if isinstance(v["value"], list) else [v["value"]]
            if not all(value_key(x) in nums or str(x) in nums for x in items):
                logger.warning("[SchemaAgent] bỏ điều kiện trên cột đo lường mà câu hỏi không nêu số: \"%s\" %s.%s = %r",
                               v["phrase"], v["table"], v["column"], v["value"])
                continue
        if d.is_free_text(v["table"], v["column"], v["value"]):
            if user_texts and not any((v["table"], v["column"]) in d.equivalent_columns(t[0], t[1])
                                      and _keys(v["value"]) & _keys(t[2]) for h in user_hits for t in h.targets):
                grounded = _ground_free_text(d, v["table"], v["column"], v["value"], user_texts)
                if grounded is None:
                    # Không chữ nào có trong câu: có thể LLM mở rộng viết tắt đúng ("dsa" → "Cấu trúc dữ liệu và giải
                    # thuật"), có thể tự chế. Bỏ một điều kiện đúng làm kết quả rộng ra mà không báo — tệ hơn giữ, nên
                    # chỉ bỏ khi chắc là chế: không phải tên có thật trong DB (cột có danh sách tên), hoặc rõ là chuỗi giả.
                    known = d.known_labels.get((v["table"], v["column"]))
                    nv = normalize(str(v["value"]))
                    if known and any(nv in k for k in known):
                        logger.info("[SchemaAgent] \"%s\" %s.%s = %r: không có trong câu nhưng là tên có thật — giữ",
                                    v["phrase"], v["table"], v["column"], v["value"])
                        grounded = v["value"]
                    elif _PLACEHOLDER.search(str(v["value"])):
                        logger.warning("[SchemaAgent] bỏ điều kiện tự chế (chuỗi giả): \"%s\" %s.%s = %r",
                                       v["phrase"], v["table"], v["column"], v["value"])
                        continue
                    elif known is not None:
                        # Người dùng nêu một thứ cụ thể ("môn xyz") mà DB không có tên nào như vậy: bỏ điều kiện thì ra
                        # số của TẤT CẢ — sai. Giữ ở invalid_values để SQL vẫn lọc và câu trả lời nói "không có dữ liệu".
                        problem = f"Không có {v['column']} nào như {v['value']!r} trong bảng {v['table']}."
                        logger.warning("[SchemaAgent] \"%s\" %s.%s = %r: không phải tên có thật — giữ, báo chưa có dữ liệu",
                                       v["phrase"], v["table"], v["column"], v["value"])
                        rejected.append({**v, "match": "contains", "problem": problem})
                        continue
                    else:
                        grounded = v["value"]  # cột không có danh sách tên để tra (họ tên): giữ
                if grounded != v["value"]:
                    logger.info("[SchemaAgent] \"%s\" %s.%s: %r → %r (cắt về đúng chữ người dùng gõ)",
                                v["phrase"], v["table"], v["column"], v["value"], grounded)
                    v = {**v, "value": grounded}
            v = {**v, "match": "contains"}
        values.append(v)
        if v["table"] not in tables:
            tables.append(v["table"])

    # Chỉ tiêu là định nghĩa cố định: điều kiện "luôn lọc" của nó trùng cột với giá trị câu hỏi nhắc mà
    # khác giá trị (so_sinh_vien luôn lọc 'Đang học', câu hỏi hỏi 'Thôi học') thì là chọn nhầm chỉ tiêu —
    # bắt chọn lại, không tự bỏ điều kiện của chỉ tiêu.
    conflicts = []
    if metric:
        for dc in d.default_conditions(metric):
            for v in values + rejected:
                if (v["table"], v["column"]) != (dc["table"], dc["column"]):
                    continue
                asked = {str(x) for x in (v["value"] if isinstance(v["value"], list) else [v["value"]])}
                if asked != {str(x) for x in dc["values"]}:
                    conflicts.append(f"Chỉ tiêu {metric} luôn lọc {dc['expr']}, mâu thuẫn với cụm \"{v['phrase']}\" "
                                     f"({v['column']} = {v['value']!r}). Chọn chỉ tiêu khác, hoặc để null nếu không có chỉ tiêu phù hợp.")
    errors += conflicts

    if rule:
        tables += [t for t in d.rule_tables(found_rule) if t not in tables]
        rule_mode = rule_mode or "count"
    return _Checked(tables, metric, values, rejected, conflicts, errors, rule, rule_mode if rule else None, notes)


_LISTING = re.compile(r"(^|\s)(danh sach|liet ke|nhung ai|ai (dang|co|la|dat|bi|duoc|thuoc|hoc)|"
                      r"(sinh vien|nguoi|hoc vien|lop|mon|nganh) nao)(\s|$)")
_COUNTING = re.compile(r"(^|\s)(bao nhieu|bn|so luong|tong so|dem|ti le|ty le|trung binh|nhieu nhat|it nhat|"
                       r"cao nhat|thap nhat|lon nhat|nho nhat|dong nhat|(?<!nam )nhat)(\s|$)")  # "… nhất" là xếp hạng, trừ "năm nhất"


def _is_listing(question: str) -> bool:
    """Câu hỏi liệt kê đối tượng ("ai đang…", "danh sách…", "sinh viên nào…") mà không hỏi con số."""
    q = normalize(question)
    return bool(_LISTING.search(q)) and not _COUNTING.search(q)


async def _drop_redundant_rule(d: Dictionary, chk: _Checked) -> None:
    """
    Đếm / liệt kê mà kế hoạch có cả quy tắc lẫn điều kiện giá trị CÙNG NGHĨA (quy tắc "Học lực xuất sắc" =
    trungBinhThang4 >= 3.6 và hocLuc = 'Xuất sắc') thì sinh SQL viết một, lint đòi cả hai → kẹt đến hết lượt.
    Kiểm thẳng trên dữ liệu: số dòng thoả quy tắc = số dòng thoả giá trị = số dòng thoả cả hai → cùng nghĩa → bỏ quy
    tắc, giữ giá trị. Câu hỏi về một đối tượng (entity) giữ quy tắc để code tự so ngưỡng. Lỗi truy vấn thì để nguyên.
    """
    rule = d.rule(chk.rule) if chk.rule else None
    if not rule or chk.rule_mode == "entity":
        return
    tables = d.rule_tables(rule)
    if len(tables) != 1:
        return
    table = tables[0]
    joiner = " AND " if rule.get("combine", "AND") == "AND" else " OR "
    rule_expr = joiner.join(f"({c['expr']})" for c in rule["conditions"])
    for v in chk.values:
        c = d.tables[table].column(v["column"]) if v["table"] == table and table in d.tables else None
        if c is None or v.get("match") == "contains":
            continue
        vals = v["value"] if isinstance(v["value"], list) else [v["value"]]
        col = dq.ident(d.domain, c.name)
        value_expr = f"{col} IN ({', '.join(c.literal(x) for x in vals)})"
        try:
            n = lambda e: f"SUM(CASE WHEN {e} THEN 1 ELSE 0 END)"  # chạy được cả ClickHouse lẫn Postgres
            a, b, both = (await dq.run(d.domain, f"SELECT {n(rule_expr)}, {n(value_expr)}, "
                                                 f"{n(f'({rule_expr}) AND {value_expr}')} FROM {dq.ident(d.domain, table)}"))[0]
        except Exception as exc:
            logger.warning("[SchemaAgent] không kiểm được quy tắc %s trùng giá trị: %s", rule["name"], exc)
            return
        if a and a == b == both:
            logger.info("[SchemaAgent] quy tắc %s trùng nghĩa với \"%s\" (%s = %r, cùng %d dòng) — bỏ quy tắc, giữ giá trị",
                        rule["name"], v["phrase"], c.name, v["value"], a)
            chk.rule, chk.rule_mode = None, None
            return


def _resolve_ambiguous_metric(d: Dictionary, question: str, chk: _Checked) -> dict | None:
    """
    Câu hỏi chỉ nói phần chung của nhiều chỉ tiêu ("điểm trung bình"): code quyết, không để LLM tự đoán.
      - Điều kiện lọc trong kế hoạch nằm ở bảng của đúng MỘT chỉ tiêu trong số đó (lọc học kỳ → bảng KqhtHocKy →
        gpa_hoc_ky): chọn chỉ tiêu đó, bỏ bảng của chỉ tiêu LLM chọn nhầm nếu không còn dùng.
      - Không phân định được: trả kế hoạch "hỏi lại" kèm câu hỏi viết lại theo từng chỉ tiêu (thành nút bấm).
    None khi câu hỏi không mơ hồ hoặc đã chọn quy tắc.
    """
    if chk.rule:
        return None
    cands, options = d.metric_ambiguity(question)
    if not cands:
        return None
    value_tables = {t for v in chk.values + chk.rejected for t, _ in d.equivalent_columns(v["table"], v["column"])}
    ctx = cands if len(cands) == 1 else [m for m in cands if d.metric(m)[0].name in value_tables]
    if len(ctx) == 1:
        new, old = ctx[0], chk.metric
        new_table = d.metric(new)[0].name
        if old != new:
            logger.info("[SchemaAgent] chỉ tiêu mơ hồ %s: theo điều kiện lọc chọn %s (LLM chọn %s)", cands, new, old)
            old_table = d.metric(old)[0].name if old and d.metric(old) else None
            if old_table and old_table != new_table and old_table not in {v["table"] for v in chk.values + chk.rejected}:
                chk.tables = [t for t in chk.tables if t != old_table]
            chk.metric = new
        if new_table not in chk.tables:
            chk.tables.append(new_table)
        return None
    keep = ctx if len(ctx) >= 2 else cands
    opts = [o for m, o in zip(cands, options) if m in keep]
    labels = [(d.metric(m)[1].get("label") or m) for m in keep]
    labels = [lb[0].lower() + lb[1:] for lb in labels]
    text = "Câu hỏi có thể hiểu theo nhiều cách. Bạn muốn xem " + ", ".join(labels[:-1]) + " hay " + labels[-1] + "?"
    logger.info("[SchemaAgent] chỉ tiêu mơ hồ %s — hỏi lại", keep)
    return {"tables": [], "metric": None, "values": [], "invalid_values": [], "rule": None, "rule_mode": None,
            "bridges": [], "reason": "Câu hỏi khớp nhiều chỉ tiêu khác nghĩa.", "warnings": [],
            "clarification": text, "clarification_options": opts[:4]}


def _metric_view(d: Dictionary, metric: str) -> list[str]:
    """
    "View" của chỉ tiêu, kiểu explore của Looker / view của Cube: bảng của chỉ tiêu + mọi bảng nối được từ nó theo
    chiều nhiều → một (một-một hai chiều) qua quan hệ đã duyệt — đúng những bảng nhánh B ghép SQL được. Code tính từ
    quan hệ, không khai tay: SinhVien → Nganh, KhoaNganh, TrinhDoDaoTao, KqhtTichLuy.
    """
    from semantic.compile import _join_tree

    base = d.metric(metric)[0].name
    return [base] + [t for t in d.tables if t != base and _join_tree(d, base, {t}) is not None]


async def _pick_metric_first(d: Dictionary, question: str, original: str,
                             cands: list[str]) -> tuple[str, str] | None:
    """
    Bước chọn chỉ tiêu tách riêng (luồng view). Trả (chỉ tiêu, "code" | "llm"), hoặc None = đi luồng cũ:
      - câu liệt kê, câu mơ hồ giữa nhiều chỉ tiêu (luồng cũ hỏi lại) → None;
      - đúng một ứng viên có cụm khớp nguyên văn dài nhất (≥ 2 từ) → code chọn, không gọi LLM;
      - còn lại → một lượt LLM nhỏ chỉ đọc danh sách ứng viên (tên, mô tả, bảng, điều kiện luôn lọc); LLM để null → None.
    """
    if _is_listing(question):
        logger.info("[SchemaAgent] luồng view: câu liệt kê — quay về luồng cũ")
        return None
    if len(d.metric_ambiguity(question)[0]) >= 2:
        logger.info("[SchemaAgent] luồng view: câu mơ hồ giữa nhiều chỉ tiêu — quay về luồng cũ")
        return None
    texts = [question] + ([original] if original else [])
    # Như Looker: một câu hỏi chỉ trả lời được trong explore chứa mọi trường nó nhắc tới. Bảng có giá trị khớp cách gọi
    # trong câu ("cntt udu" → Nganh, "d23" → KhoaNganh) phải nằm trong view của chỉ tiêu — chỉ tiêu nào không thoả thì loại
    # trước khi chọn (bảng lịch học kỳ bỏ qua: cụm thời gian do code dịch theo bảng của chỉ tiêu).
    cal_table = settings.SEMANTIC_CALENDARS.get(d.domain, {}).get("table")
    need = {t[0] for x in texts for h in d.scan(x) for t in h.targets} - {cal_table}
    fit = [m for m in cands if need <= set(_metric_view(d, m))]
    if need and len(fit) < len(cands):
        logger.info("[SchemaAgent] luồng view: câu nhắc tới %s — loại ứng viên có view không đủ: %s", sorted(need),
                    [m for m in cands if m not in fit])
    if not fit:
        logger.info("[SchemaAgent] luồng view: không ứng viên nào có view chứa đủ %s — quay về luồng cũ", sorted(need))
        return None
    cands = fit
    lens = {m: max(d.metric_match_length(m, t) for t in texts) for m in cands}
    top = max(lens.values()) if lens else 0
    best = [m for m in cands if lens[m] == top]
    if top >= 2 and len(best) == 1:
        logger.info("[SchemaAgent] chọn chỉ tiêu trước (code): %s — khớp nguyên văn %d từ", best[0], top)
        return best[0], "code"
    lines = []
    for n in cands:
        table, m = d.metric(n)
        defaults = ", ".join(m.get("default_filters") or [])
        lines.append(f'- {n} "{m.get("label") or n}" (bảng {table.display_name or table.name}'
                     + (f"; luôn lọc {defaults}" if defaults else "") + f"): {m.get('description') or ''}")
    model = create_model(
        "MetricPick",
        metric=(Optional[Literal[tuple(cands)]], Field(default=None, description="Tên chỉ tiêu, hoặc null.")),
        reason=(str, Field(description="Một câu: vì sao chọn.")),
    )
    llm = _llm.model_copy(update={"max_tokens": 1000}).with_structured_output(model)
    res = await llm.ainvoke([SystemMessage(content=METRIC_PICK_SYSTEM),
                             HumanMessage(content=METRIC_PICK_HUMAN.format(user_query=question, metrics="\n".join(lines)))])
    if not res.metric:
        logger.info("[SchemaAgent] luồng view: AI không chọn chỉ tiêu nào (%s) — quay về luồng cũ", res.reason)
        return None
    logger.info("[SchemaAgent] chọn chỉ tiêu trước (AI): %s — %s", res.metric, res.reason)
    return res.metric, "llm"


async def _select_with_dictionary(user_query: str, cands: list[Candidate], d: Dictionary,
                                  original: str = "", previous: str = "",
                                  previous_plan: dict | None = None,
                                  knowledge: list[dict] | None = None) -> tuple[list[str], dict]:
    """
    Lập phiếu. Bật semantic_view_first: chọn chỉ tiêu trước rồi LLM chỉ làm trong view của chỉ tiêu (kiểu Looker /
    Cube); không được thì luồng cũ — một lượt LLM chọn bảng + chỉ tiêu + giá trị trên cả từ điển.
    """
    if settings.semantic_planner == "view" and d.subjects:
        from agents import view_planner  # import muộn: view_planner dùng lại các hàm kiểm của module này
        # Luồng chủ đề: AI chọn view rồi chọn chỉ tiêu trong view — không cần danh sách chỉ tiêu ứng viên (tìm gần nghĩa).
        out = await view_planner.plan(user_query, d, original, previous, None, previous_plan=previous_plan,
                                      knowledge=knowledge)
        if out is not None:
            return out
        if not settings.semantic_view_fallback:
            # Như Looker / Cube / Cortex: không biểu diễn được bằng mô hình thì nói rõ, không để AI tự viết SQL đoán.
            return view_planner.not_covered(d)
        # Bật SEMANTIC_VIEW_FALLBACK: về luồng cũ, ghi lại để popup nói rõ và đếm đúng lượt LLM.
        metric_cands = await _metric_candidates(d, [user_query] + ([original] if original else []))
        tables, plan = await _plan_with_dictionary(user_query, cands, d, original, previous, metric_cands)
        plan["planner_fallback"] = True
        return tables, plan
    metric_cands = await _metric_candidates(d, [user_query] + ([original] if original else []))
    if settings.semantic_view_first and metric_cands:
        picked = await _pick_metric_first(d, user_query, original, metric_cands)
        if picked:
            metric, how = picked
            same = [m for m in metric_cands if m != metric and d.metric(m)[0].name == d.metric(metric)[0].name]
            out = await _plan_with_dictionary(user_query, cands, d, original, previous, [metric],
                                              view=_metric_view(d, metric), view_pick=how, extra_cands=same)
            if out is not None:
                return out
            # Đã tốn lượt LLM cho luồng view rồi quay về — ghi lại để popup đếm đúng số lượt gọi.
            tables, plan = await _plan_with_dictionary(user_query, cands, d, original, previous, metric_cands)
            plan["view_fallback"] = {"metric": metric, "pick": how}
            return tables, plan
    return await _plan_with_dictionary(user_query, cands, d, original, previous, metric_cands)


def _pick_extra_metrics(d: Dictionary, sel, chk, metric: str | None, metric_set: set[str] | None,
                        user_query: str) -> list[str]:
    """Chỉ tiêu bổ sung cho câu hỏi nhiều con số ("tỉ lệ nam và tỉ lệ nữ"), như một query Cube có nhiều measure.

    Chỉ tiêu chính vẫn qua mọi bước kiểm ở trên; chỉ tiêu bổ sung chỉ được giữ khi: có trong từ điển (và trong danh sách
    ứng viên nếu có), khác chỉ tiêu chính, CÙNG bảng với chỉ tiêu chính (một FROM, một nhóm JOIN), và câu không phải liệt
    kê / hỏi về một đối tượng. Chỉ tiêu tỉ lệ tự chứa điều kiện thì bỏ điều kiện lọc trùng cột, như với chỉ tiêu chính."""
    picked = [x for x in (getattr(sel, "extra_metrics", None) or []) if x]
    if not picked or not metric or chk.rule_mode == "entity" or _is_listing(user_query):
        return []
    base = d.metric(metric)
    out = []
    for x in picked:
        found = d.metric(x)
        if x == metric or x in out or not found or (metric_set is not None and x not in metric_set):
            continue
        if found[0].name != base[0].name:
            logger.info("[SchemaAgent] bỏ chỉ tiêu bổ sung %s: khác bảng với chỉ tiêu chính %s", x, metric)
            continue
        out.append(x)
    for x in out:
        mt, m = d.metric(x)
        if m.get("aggregation") in ("RAW", "DERIVED") and m.get("expr"):
            in_expr = {c.name for c in mt.columns if re.search(rf"\b{re.escape(c.name)}\b", m["expr"])}
            kept = [v for v in chk.values if not (v["table"] == mt.name and v["column"] in in_expr)]
            if len(kept) != len(chk.values):
                logger.info("[SchemaAgent] chỉ tiêu tỉ lệ %s đã tính %s — bỏ điều kiện trùng cột", x, sorted(in_expr))
                chk.values = kept
    if out:
        logger.info("[SchemaAgent] nhiều chỉ tiêu: %s + %s", metric, out)
    return out


async def _plan_with_dictionary(user_query: str, cands: list[Candidate], d: Dictionary, original: str, previous: str,
                                metric_cands: list[str] | None, view: list[str] | None = None,
                                view_pick: str | None = None,
                                extra_cands: list[str] | None = None) -> tuple[list[str], dict] | None:
    """
    Một lượt LLM điền phiếu; code kiểm, sai thì cho LLM chọn lại đúng một lần.
    Có `view`: chỉ in các bảng của view và đúng chỉ tiêu đã chọn; câu cần bảng ngoài view hoặc chỉ tiêu mâu thuẫn với
    câu hỏi → None (người gọi quay về luồng cũ), giống Cube trả "không sinh được query" khi view không đủ.
    """
    metric_set = set(metric_cands) if metric_cands is not None else None
    # Luồng view: chỉ tiêu chính đã chốt, nhưng câu nhiều con số vẫn được thêm chỉ tiêu ứng viên CÙNG bảng (cùng view).
    extra_cands = [m for m in (extra_cands or []) if m not in (metric_set or set())]
    shown_metrics = metric_set | set(extra_cands) if metric_set is not None else None
    rules = "\n".join(f"- {k}: {v}" for k, v in settings.TABLE_RULES.items())
    if view:
        shown, others = view, []
        allowed = set(view)
        human = VIEW_NOTE.format(metric=metric_cands[0]) + SCHEMA_SELECT_DICT_HUMAN.format(
            user_query=user_query, dictionary=d.render(shown, metrics=shown_metrics), joins=d.render_joins(view),
            candidates="Không có.", rules=rules, expert_rules=d.render_rules(allowed))
        logger.info("[SchemaAgent] luồng view: chỉ tiêu %s, view %s (~%d token từ điển)", metric_cands[0], view,
                    estimate_tokens(d.render(shown, metrics=shown_metrics)))
    else:
        shown = _dictionary_tables(d, user_query, cands, metric_set)
        others = [c for c in cands if c.table not in d.tables]
        allowed = (set(shown) | {c.table for c in cands} | {t for c in cands for t in c.fk_tables}
                   | {t for r in d.rules for t in d.rule_tables(r)})
        human = SCHEMA_SELECT_DICT_HUMAN.format(
            user_query=user_query, dictionary=d.render(shown, metrics=metric_set), joins=d.render_joins(),
            candidates=_format_candidates(others) or "Không có.", rules=rules, expert_rules=d.render_rules())
    messages = [SystemMessage(content=SCHEMA_SELECT_DICT_SYSTEM), HumanMessage(content=human)]
    # Kết quả chọn bảng chỉ vài trăm token. Giới hạn riêng để khi LLM viết lan man (liệt kê cả chục mã) thì hỏng sau vài
    # giây chứ không chạy tới 4.096 token (~60 giây, giao diện báo mất kết nối).
    llm = _llm.model_copy(update={"max_tokens": _DICT_SELECT_MAX_TOKENS}).with_structured_output(
        _dict_selection_model(metric_cands if metric_cands is not None else d.metric_names(), d.rule_names(),
                              view=bool(view), extra_names=(metric_cands + extra_cands) if view else None))

    sel, chk = None, None
    for attempt in range(2):
        try:
            sel = await llm.ainvoke(messages)
        except Exception as exc:
            if "length" not in str(exc).lower() or attempt:
                raise
            # LLM sinh lặp / quá dài (kết quả mỗi lần một khác): gọi lại một lần, không rơi về đường chọn bảng cũ.
            logger.warning("[SchemaAgent] kết quả chọn bảng quá dài, gọi lại: %s", exc)
            sel = await llm.ainvoke(messages)
        options = [o.strip() for o in (getattr(sel, "clarification_options", None) or []) if o and o.strip()]
        if (getattr(sel, "clarification", None) or "").strip() and len(options) >= 2:
            # Câu hỏi khớp nhiều chỉ tiêu khác nghĩa: hỏi lại thay vì đoán (đoán sai từng ra điểm đầu vào thay cho GPA).
            logger.info("[SchemaAgent] hỏi lại: %s | lựa chọn: %s", sel.clarification, options)
            return [], {"tables": [], "metric": None, "values": [], "invalid_values": [], "rule": None,
                        "rule_mode": None, "bridges": [], "reason": sel.reason, "warnings": [],
                        "clarification": sel.clarification.strip(), "clarification_options": options[:4]}
        chk = _check_selection(d, sel, allowed, user_query, original, previous)
        if not chk.errors:
            break
        logger.warning("[SchemaAgent] lựa chọn lần %d sai với từ điển: %s", attempt + 1, chk.errors)
        messages += [
            AIMessage(content=sel.model_dump_json()),
            HumanMessage(content="Kết quả trên sai với từ điển:\n" + "\n".join(f"- {e}" for e in chk.errors)
                                 + "\nHãy chọn lại. Nếu câu hỏi thực sự hỏi một giá trị không có trong dữ liệu "
                                   "(ví dụ một khoá chưa có) thì giữ nguyên giá trị đó."),
        ]

    if view:
        outside = sorted({v.table for v in sel.values if v.table not in allowed}
                         | {g.table for g in (getattr(sel, "group_by", None) or []) if g.table not in allowed})
        if outside:
            logger.info("[SchemaAgent] luồng view: câu hỏi cần bảng ngoài view %s — quay về luồng cũ", outside)
            return None
        missing = [p for p in (getattr(sel, "outside_view", None) or []) if p and p.strip()]
        if missing:
            logger.info("[SchemaAgent] luồng view: view của %s không biểu diễn được %s — quay về luồng cũ",
                        metric_cands[0], missing)
            return None
        if chk.conflicts:
            logger.info("[SchemaAgent] luồng view: chỉ tiêu %s mâu thuẫn với câu hỏi — quay về luồng cũ", metric_cands[0])
            return None
        if not chk.metric:
            chk.metric = metric_cands[0]
            if d.metric(chk.metric)[0].name not in chk.tables:
                chk.tables.append(d.metric(chk.metric)[0].name)
    await _drop_redundant_rule(d, chk)
    texts = [user_query] + ([original] if original else [])
    if chk.rule and chk.metric and chk.rule_mode != "entity":
        _drop_rule_inside_metric(d, chk, texts)
    if chk.metric and chk.rule_mode != "entity":
        # Hai chỉ tiêu cùng khớp câu hỏi ("bao nhiêu sinh viên" / "sinh viên đã học môn"): chọn chỉ tiêu có cụm khớp dài hơn.
        lengths = {m: max(d.metric_match_length(m, t) for t in texts) for m in d.metric_names()}
        top = max(lengths.values())
        best = [m for m, n in lengths.items() if n == top]
        if top and len(best) == 1 and best[0] != chk.metric and lengths.get(chk.metric, 0) < top:
            logger.info("[SchemaAgent] đổi chỉ tiêu %s → %s (cụm khớp dài hơn trong câu hỏi)", chk.metric, best[0])
            new_table = d.metric(best[0])[0].name
            chk.metric = best[0]
            if new_table not in chk.tables:
                chk.tables.append(new_table)
    if chk.metric:
        base = _unasked_sibling_base(d, chk.metric, texts)
        if base:
            logger.info("[SchemaAgent] chỉ tiêu %s không có căn cứ trong câu hỏi (không chữ nào khớp, điều kiện luôn lọc "
                        "không được nhắc) — đổi về chỉ tiêu gốc %s", chk.metric, base)
            chk.metric = base
    found_metric = d.metric(chk.metric) if chk.metric else None
    if found_metric and found_metric[1].get("aggregation") in ("RAW", "DERIVED") and found_metric[1].get("expr"):
        # Chỉ tiêu tỉ lệ tự chứa điều kiện ở tử số ("tỉ lệ nợ tín chỉ" = countIf(tongSoTinChiNo > 0) / count()): lọc thêm
        # điều kiện / quy tắc trên cùng cột thì mẫu số chỉ còn các dòng đó → luôn ra 100%. Bỏ điều kiện / quy tắc trùng cột.
        mt, expr = found_metric[0], found_metric[1]["expr"]
        in_expr = {c.name for c in mt.columns if re.search(rf"\b{re.escape(c.name)}\b", expr)}
        kept = [v for v in chk.values if not (v["table"] == mt.name and v["column"] in in_expr)]
        if len(kept) != len(chk.values):
            logger.info("[SchemaAgent] chỉ tiêu tỉ lệ %s đã tính %s — bỏ điều kiện trùng cột", chk.metric, sorted(in_expr))
            chk.values = kept
        r = d.rule(chk.rule) if chk.rule else None
        if r and any(c["table"] == mt.name and c["column"] in in_expr for c in r["conditions"]):
            logger.info("[SchemaAgent] chỉ tiêu tỉ lệ %s đã tính điều kiện của quy tắc %s — bỏ quy tắc", chk.metric, chk.rule)
            chk.rule, chk.rule_mode = None, None
    rule = d.rule(chk.rule) if chk.rule else None
    found_metric = d.metric(chk.metric) if chk.metric else None
    if rule and found_metric and chk.rule_mode != "entity":
        m = found_metric[1]
        if (any(d.phrase_in_question([m.get("label") or ""] + (m.get("synonyms") or []), t) for t in texts)
                and not any(d.phrase_in_question([rule["label"]] + (rule.get("synonyms") or []), t) for t in texts)):
            # "môn nào học lại nhiều nhất": chỉ tiêu so_luot_hoc_lai khớp nguyên văn, quy tắc "trượt học phần" không được
            # nhắc — LLM tự gán học lại = trượt. Giữ quy tắc thì lint bắt lọc điểm F, đếm thành lượt trượt.
            logger.info("[SchemaAgent] bỏ quy tắc %s: câu hỏi không nhắc, chỉ tiêu %s được nhắc nguyên văn", chk.rule, chk.metric)
            chk.rule, chk.rule_mode = None, None
    if chk.rule:
        _drop_unasked_rule(d, chk, texts)
    if chk.metric and _is_listing(user_query):
        # Chỉ tiêu là phép đếm / tính; câu liệt kê mà giữ thì kéo theo điều kiện "luôn lọc" và bảng thừa của nó.
        old_table = d.metric(chk.metric)[0].name if d.metric(chk.metric) else None
        logger.info("[SchemaAgent] câu hỏi liệt kê — bỏ chỉ tiêu %s", chk.metric)
        chk.metric = None
        if old_table and old_table not in {v["table"] for v in chk.values + chk.rejected}:
            chk.tables = [t for t in chk.tables if t != old_table]
    clarify = _resolve_ambiguous_metric(d, user_query, chk)
    if clarify:
        return [], clarify
    tables, metric = chk.tables, chk.metric
    if chk.conflicts:  # vẫn chọn chỉ tiêu mâu thuẫn sau lượt sửa: bỏ chỉ tiêu, giữ các điều kiện lọc
        logger.warning("[SchemaAgent] bỏ chỉ tiêu %s vì mâu thuẫn với câu hỏi", metric)
        metric = None
    if not tables:
        tables = [c.table for c in cands[:FALLBACK_PICK]]
        logger.warning("[SchemaAgent] không có lựa chọn hợp lệ — dùng top-%d: %s", FALLBACK_PICK, tables)
    group_by, order, top_n = _check_shape(d, sel, chk.values, texts)
    if not group_by and (metric or chk.metric):
        group_by, order2 = _shape_from_question(d, texts[0])
        if group_by:
            order = order or order2
            if order and not top_n and re.search(r"(^|\s)nhat(\s|$)", normalize(texts[0])):
                top_n = 1
            logger.info("[SchemaAgent] câu hỏi chia theo %s (LLM không điền) — thêm chia nhóm", group_by[0]["table"])
    if group_by and not metric and not chk.rule:
        metric = _infer_metric(d, chk)
        if metric and d.metric(metric)[0].name not in tables:
            tables.append(d.metric(metric)[0].name)
    extras = _pick_extra_metrics(d, sel, chk, metric, shown_metrics, user_query)
    tables += [g["table"] for g in group_by if g["table"] not in tables]
    tables, group_by, time_note = _apply_timeframe(d, chk, metric, tables, group_by, texts)
    subject, defaults, released = d.subject_defaults(
        {"metric": metric, "tables": tables, "values": chk.values, "invalid_values": chk.rejected,
         "rule": chk.rule, "group_by": group_by}, texts)
    if subject and metric:
        # Câu tính chỉ tiêu: bảng ngoài chủ đề mà kế hoạch không dùng tới (không lọc, không chia nhóm, không phải bảng
        # của chỉ tiêu / quy tắc) là LLM chọn thừa — bỏ, để không kéo JOIN thừa. Câu liệt kê thì giữ: bảng có thể chỉ để
        # lấy thêm cột hiển thị.
        keep = set(subject["base_tables"]) | set(subject["tables"])
        used = {v["table"] for v in chk.values + chk.rejected} | {g["table"] for g in group_by} | {d.metric(metric)[0].name}
        if chk.rule and d.rule(chk.rule):
            used |= set(d.rule_tables(d.rule(chk.rule)))
        extra = [t for t in tables if t in d.tables and t not in keep and t not in used]
        if extra:
            logger.info("[SchemaAgent] bỏ bảng %s: ngoài chủ đề \"%s\" và kế hoạch không dùng tới", extra, subject["label"])
            tables = [t for t in tables if t not in extra]
    for note in released:
        logger.info("[SchemaAgent] bỏ điều kiện mặc định: %s", note)
    if defaults:
        logger.info("[SchemaAgent] thêm điều kiện mặc định của chủ đề \"%s\": %s", subject["label"],
                    ", ".join(f'{v["table"]}.{v["column"]} = {v["value"]!r}' for v in defaults))
        chk.values = chk.values + defaults
        tables += [v["table"] for v in defaults if v["table"] not in tables]
    bridges = d.bridge(tables)
    tables += bridges
    # Giá trị vẫn sai sau lượt sửa thì KHÔNG bỏ âm thầm: bỏ điều kiện lọc là đổi nghĩa câu hỏi
    # (hỏi khoá 2020 thành đếm mọi khoá). Giữ lại kèm lý do để bước sinh SQL / trả lời nói rõ.
    plan = {"tables": tables, "metric": metric, "values": chk.values, "invalid_values": chk.rejected,
            "rule": chk.rule, "rule_mode": chk.rule_mode,
            "group_by": group_by, "order": order, "top_n": top_n, "metric_candidates": metric_cands,
            "subject": subject["label"] if subject else None, "subject_released": released, "time_note": time_note,
            "release_word": d.release_word(subject, texts),
            "view": view, "view_pick": view_pick,
            "bridges": bridges, "reason": sel.reason if sel else "", "warnings": chk.errors + chk.notes}
    if extras:
        plan["metrics"] = [metric] + extras
    if group_by or order or top_n:
        logger.info("[SchemaAgent] chia nhóm: %s | sắp xếp: %s | lấy: %s",
                    [f'{g["table"]}.{g["column"]}' for g in group_by], order, top_n)
    return tables, plan


async def _load_schemas(domain: str, tables: list[str], cands: list[Candidate]) -> list[TableSchema]:
    """schema_json trong payload đã gồm tên TV + FK Excel; bảng ngoài ứng viên thì tra Qdrant, cuối cùng mới hỏi DB."""
    by_name = {c.table: c for c in cands}
    out: list[TableSchema] = []
    for t in tables:
        c = by_name.get(t)
        if c and c.schema_json:
            out.append(json.loads(c.schema_json))
            continue
        pts, _ = await _qdrant().scroll(
            f"schema_collection_{domain}", limit=1, with_payload=True, with_vectors=False,
            scroll_filter=Filter(must=[FieldCondition(key="table_name", match=MatchValue(value=t))]),
        )
        if pts and pts[0].payload.get("schema_json"):
            out.append(json.loads(pts[0].payload["schema_json"]))
        else:
            try:
                out.append(await fetch_table_schema(domain, t))
            except Exception as exc:
                logger.error("[SchemaAgent] không lấy được schema %s: %s", t, exc)
    return out


async def schema_agent(state: AgentState) -> dict:
    """
    Đọc : user_query, domain, selected_tables
    Ghi  : relevant_tables, schema_context, semantic_plan (khi bật từ điển nghiệp vụ)
    """
    domain = state.get("domain", "qldt")
    user_query = effective_query(state)

    selected = state.get("selected_tables")
    if selected:
        logger.info("[SchemaAgent] giới hạn theo bảng người dùng chọn: %s", selected)
        schemas = await _load_schemas(domain, selected, [])
        return {"relevant_tables": [s["table_name"] for s in schemas], "schema_context": schemas}

    # Luồng chủ đề (kiểu Looker / Cube) không cần tìm bảng gần nghĩa — chủ đề đã khai bảng. Chỉ luồng cũ cần.
    view_mode = settings.semantic_dictionary_enabled and settings.semantic_planner == "view"
    try:
        cands = await _retrieve_candidates(domain, user_query)
    except Exception as exc:
        logger.error("[SchemaAgent] retrieval lỗi (Qdrant chưa index?): %s", exc, exc_info=True)
        if not view_mode:
            return {"relevant_tables": [], "schema_context": []}
        cands = []
    if not cands and not view_mode:
        return {"relevant_tables": [], "schema_context": []}

    if settings.semantic_dictionary_enabled:
        # Lỗi ở nhánh từ điển: luồng chủ đề thì báo lỗi; luồng cũ thì rơi về cách chọn bảng cũ, không chặn câu hỏi.
        d = None
        try:
            d = await load_dictionary(domain)
            if d:
                original = state.get("user_query", "")
                previous = ""
                if user_query != original:  # câu nối tiếp đã được làm rõ: lấy câu hỏi trước của người dùng làm đối chiếu
                    previous = next((m.get("content", "") for m in reversed(state.get("history") or [])
                                     if m.get("role") == "user" and m.get("content", "").strip() != original.strip()), "")
                # Câu nối tiếp (router đã viết lại câu theo ngữ cảnh): phiếu của câu trả lời trước — luồng view sửa trên đó
                previous_plan = None
                if previous:
                    previous_plan = next((m.get("plan_ref") for m in reversed(state.get("history") or [])
                                          if m.get("role") == "assistant" and m.get("plan_ref")), None)
                # Quy định nghiệp vụ node knowledge vừa tìm (chạy trước node này) — đưa vào lúc lập phiếu như Looker.
                tables, plan = await _select_with_dictionary(user_query, cands, d, original, previous, previous_plan,
                                                             knowledge=state.get("business_context") or [])
                if plan.get("unanswerable"):
                    return {"relevant_tables": [], "schema_context": [], "semantic_plan": plan,
                            "intent": "unanswerable", "answer": plan["unanswerable"], "answer_format": "text",
                            "recommend_questions": []}
                if plan.get("clarification"):
                    return {"relevant_tables": [], "schema_context": [], "semantic_plan": plan,
                            "intent": "ambiguous", "clarification_question": plan["clarification"],
                            "answer": plan["clarification"], "answer_format": "text",
                            "recommend_questions": plan["clarification_options"]}
                schemas = await _load_schemas(domain, tables, cands)
                logger.info("[SchemaAgent] chọn (từ điển): %s | chỉ tiêu: %s | quy tắc: %s (%s) | giá trị: %s | cầu nối: %s",
                            tables, plan["metric"], plan["rule"], plan["rule_mode"], plan["values"], plan["bridges"])
                return {"relevant_tables": tables, "schema_context": schemas, "semantic_plan": plan}
        except Exception as exc:
            if view_mode and not settings.semantic_view_fallback and d is not None and d.subjects:
                # Luồng chủ đề lỗi: báo rõ, không lặng lẽ để LLM chọn bảng / viết SQL (như Looker / Cube).
                logger.error("[SchemaAgent] luồng chủ đề lỗi — báo lỗi, không rơi về luồng cũ: %s", exc, exc_info=True)
                msg = "Hệ thống gặp lỗi khi lập phiếu truy vấn cho câu hỏi này. Bạn thử hỏi lại sau ít phút."
                return {"relevant_tables": [], "schema_context": [], "intent": "unanswerable", "answer": msg,
                        "answer_format": "text", "recommend_questions": [],
                        "semantic_plan": {"planner": "view", "unanswerable": msg, "error": str(exc)[:300]}}
            logger.error("[SchemaAgent] nhánh từ điển lỗi, chọn bảng như cũ: %s", exc, exc_info=True)

    if not cands:
        return {"relevant_tables": [], "schema_context": []}
    tables = await _select_tables(user_query, cands)
    schemas = await _load_schemas(domain, tables, cands)
    logger.info("[SchemaAgent] chọn: %s", tables)
    return {"relevant_tables": tables, "schema_context": schemas}
