"""
Tìm chỉ tiêu theo nghĩa (Qdrant) — để node schema chỉ đưa cho LLM vài chỉ tiêu ứng viên thay vì cả danh mục.

Mỗi chỉ tiêu nhúng từ: tên hiển thị, cách gọi, mô tả, tên bảng (không đưa công thức SQL — chữ kỹ thuật không giúp so
nghĩa với câu hỏi tiếng Việt). Collection metric_collection_<domain>. Chỉ tiêu đổi trên trang Semantic Layer thì lần
tìm kế tiếp tự nhúng lại phần đổi (so mã băm từng chỉ tiêu), xoá chỉ tiêu đã bỏ.
"""
from __future__ import annotations

import hashlib
import logging
import uuid

from langchain_openai import OpenAIEmbeddings
from qdrant_client import AsyncQdrantClient
from qdrant_client.http.models import Distance, PointIdsList, PointStruct, VectorParams

from config import get_settings
from semantic.dictionary import Dictionary

logger = logging.getLogger(__name__)
settings = get_settings()

_SYNCED: dict[str, str] = {}   # domain → mã băm toàn danh mục đã đồng bộ (bỏ qua khi không đổi)


def _collection(domain: str) -> str:
    return f"metric_collection_{domain}"


def metric_text(d: Dictionary, name: str) -> str:
    table, m = d.metric(name)
    parts = [m.get("label") or name, "; ".join(m.get("synonyms") or []), m.get("description") or "",
             f"bảng {table.display_name or table.name}"]
    return " | ".join(p for p in parts if p)


def _hash(text: str) -> str:
    return hashlib.sha1(text.encode()).hexdigest()


def _point_id(domain: str, name: str) -> str:
    return str(uuid.uuid5(uuid.NAMESPACE_URL, f"metric:{domain}:{name}"))


def _client() -> AsyncQdrantClient:
    return AsyncQdrantClient(url=settings.qdrant_url, api_key=settings.qdrant_api_key)


def _embeddings() -> OpenAIEmbeddings:
    return OpenAIEmbeddings(model=settings.embedding_model, api_key=settings.openai_api_key)


async def sync(d: Dictionary) -> None:
    """Đồng bộ collection với danh mục chỉ tiêu hiện tại: nhúng chỉ tiêu mới / đổi, xoá chỉ tiêu đã bỏ."""
    texts = {n: metric_text(d, n) for n in d.metric_names()}
    total = _hash("\n".join(f"{n}={_hash(t)}" for n, t in sorted(texts.items())))
    if _SYNCED.get(d.domain) == total:
        return
    client, coll = _client(), _collection(d.domain)
    if not await client.collection_exists(coll):
        await client.create_collection(coll, vectors_config=VectorParams(size=1536, distance=Distance.COSINE))
        logger.info("[MetricIndex] tạo collection %s", coll)
    have: dict[str, tuple[str, str]] = {}   # tên → (id, mã băm)
    offset = None
    while True:
        points, offset = await client.scroll(coll, limit=256, offset=offset, with_payload=True, with_vectors=False)
        for p in points:
            have[p.payload.get("name")] = (str(p.id), p.payload.get("hash"))
        if offset is None:
            break
    changed = [n for n, t in texts.items() if have.get(n, (None, None))[1] != _hash(t)]
    removed = [pid for n, (pid, _) in have.items() if n not in texts]
    if changed:
        vectors = await _embeddings().aembed_documents([texts[n] for n in changed])
        table_of = {n: d.metric(n)[0].name for n in changed}
        await client.upsert(coll, points=[
            PointStruct(id=_point_id(d.domain, n), vector=v,
                        payload={"name": n, "table": table_of[n], "text": texts[n], "hash": _hash(texts[n])})
            for n, v in zip(changed, vectors)])
    if removed:
        await client.delete(coll, points_selector=PointIdsList(points=removed))
    if changed or removed:
        logger.info("[MetricIndex] %s: nhúng %d chỉ tiêu, xoá %d", coll, len(changed), len(removed))
    _SYNCED[d.domain] = total


async def search(d: Dictionary, question: str, limit: int) -> list[tuple[str, float]]:
    """(tên chỉ tiêu, độ gần) theo nghĩa của câu hỏi, gần nhất trước."""
    await sync(d)
    vector = await _embeddings().aembed_query(question)
    res = await _client().query_points(_collection(d.domain), query=vector, limit=limit, with_payload=True)
    names = set(d.metric_names())
    return [(p.payload["name"], p.score) for p in res.points if p.payload.get("name") in names]
