"""
Đồng bộ một bảng Postgres (FAQ, QuyDinhNghiepVu) sang collection Qdrant mà agent tìm kiếm.

Trang quản lý chỉ ghi Qdrant lúc bấm Lưu từng mục, nên khi collection bị tạo lại thì Postgres còn
dữ liệu mà Qdrant rỗng — node faq / knowledge không thấy gì. reindex() dựng lại từ Postgres.

Chỉ đụng các điểm "của bảng" (owns(payload) đúng): knowledge_collection còn có điểm nạp từ Google
Sheet (scripts/index_knowledge.py, payload title/content) — những điểm đó giữ nguyên.
"""
from __future__ import annotations

import logging
from typing import Callable

from langchain_openai import OpenAIEmbeddings
from qdrant_client import QdrantClient
from qdrant_client.http.models import Distance, PointIdsList, PointStruct, VectorParams

logger = logging.getLogger(__name__)


def _owned_ids(qdrant: QdrantClient, collection: str, owns: Callable[[dict], bool]) -> set[str]:
    ids, offset = set(), None
    while True:
        points, offset = qdrant.scroll(collection, limit=256, offset=offset, with_payload=True, with_vectors=False)
        ids |= {str(p.id) for p in points if owns(p.payload or {})}
        if offset is None:
            return ids


def index_status(qdrant: QdrantClient, collection: str, owns: Callable[[dict], bool], db_ids: set[str]) -> dict:
    """Số mục trong Postgres, số đã nạp vào Qdrant, và số mục Postgres chưa có trong Qdrant."""
    indexed = _owned_ids(qdrant, collection, owns) if qdrant.collection_exists(collection) else set()
    return {"db": len(db_ids), "indexed": len(indexed & db_ids), "missing": len(db_ids - indexed),
            "stale": len(indexed - db_ids)}


def reindex(qdrant: QdrantClient, embeddings: OpenAIEmbeddings, collection: str, dimensions: int,
            items: list[tuple[str, str, dict]], owns: Callable[[dict], bool]) -> dict:
    """items: (id, chữ để embed, payload). Upsert hết; xoá điểm của bảng không còn trong Postgres."""
    if not qdrant.collection_exists(collection):
        qdrant.create_collection(collection, vectors_config=VectorParams(size=dimensions, distance=Distance.COSINE))
    vectors = embeddings.embed_documents([text for _, text, _ in items]) if items else []
    if items:
        qdrant.upsert(collection, points=[PointStruct(id=i, vector=v, payload=p)
                                          for (i, _, p), v in zip(items, vectors)])
    stale = _owned_ids(qdrant, collection, owns) - {i for i, _, _ in items}
    if stale:
        qdrant.delete(collection, points_selector=PointIdsList(points=list(stale)))
    logger.info("[VectorSync] %s: nạp %d, xoá %d điểm thừa", collection, len(items), len(stale))
    return {"indexed": len(items), "removed": len(stale)}
