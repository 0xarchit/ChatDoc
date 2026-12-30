"""Milvus / Zilliz vector store: v2 schema with native BM25 sparse + dense vectors."""
from __future__ import annotations

import re
import threading
from typing import Any

from pymilvus import (
    AnnSearchRequest,
    DataType,
    Function,
    FunctionType,
    MilvusClient,
    RRFRanker,
    WeightedRanker,
)

UPLOAD_ID_RE = re.compile(r"^[A-Za-z0-9_-]{1,64}$")
SCHEMA_VERSION = "v2"

V2_REQUIRED_FIELDS = {
    "id",
    "text",
    "sparse_vector",
    "dense_vector",
    "upload_id",
    "source",
    "page",
    "chunk_index",
    "chunk_id",
    "upload_time",
}

OUTPUT_FIELDS = [
    "chunk_id",
    "upload_id",
    "source",
    "page",
    "chunk_index",
    "text",
    "upload_time",
]


class VectorStoreError(RuntimeError):
    pass


def validate_upload_id(upload_id: str) -> str:
    if not upload_id or not UPLOAD_ID_RE.match(upload_id):
        raise ValueError("Invalid upload_id format")
    return upload_id


def build_upload_filter(upload_ids: list[str]) -> str:
    """Build a safe Milvus filter expression for one or more upload ids."""
    if not upload_ids:
        raise ValueError("At least one upload_id is required")
    ids = [validate_upload_id(uid) for uid in upload_ids]
    quoted = ", ".join(f'"{uid}"' for uid in ids)
    return f"upload_id in [{quoted}]"


class VectorStore:
    def __init__(
        self,
        client: MilvusClient,
        collection_name: str,
        *,
        bm25_k1: float = 1.2,
        bm25_b: float = 0.75,
        analyzer_type: str = "standard",
    ):
        self.client = client
        self.collection_name = collection_name
        self.bm25_k1 = bm25_k1
        self.bm25_b = bm25_b
        self.analyzer_type = analyzer_type

    # ---- schema management -------------------------------------------------
    def collection_exists(self) -> bool:
        try:
            return bool(self.client.has_collection(self.collection_name))
        except Exception as exc:  # pragma: no cover - driver/network
            raise VectorStoreError(f"Vector store unavailable: {exc}") from exc

    def _describe_field_names(self) -> set[str]:
        info = self.client.describe_collection(self.collection_name)
        fields = info.get("fields", []) if isinstance(info, dict) else []
        return {f.get("name") for f in fields if isinstance(f, dict)}

    def ensure_collection(self, dim: int) -> None:
        """Create the v2 collection if absent; validate an existing one."""
        if self.collection_exists():
            existing = self._describe_field_names()
            if not V2_REQUIRED_FIELDS.issubset(existing):
                raise VectorStoreError(
                    f"Collection '{self.collection_name}' uses the legacy schema (dense-only, "
                    f"no BM25). Set COLLECTION_NAME to a new name or re-upload documents."
                )
            return

        schema = self.client.create_schema(auto_id=True, enable_dynamic_field=False)
        schema.add_field("id", DataType.INT64, is_primary=True, auto_id=True)
        schema.add_field(
            "text",
            DataType.VARCHAR,
            max_length=20000,
            enable_analyzer=True,
            analyzer_params={"type": self.analyzer_type},
        )
        schema.add_field("sparse_vector", DataType.SPARSE_FLOAT_VECTOR)
        schema.add_field("dense_vector", DataType.FLOAT_VECTOR, dim=dim)
        schema.add_field("upload_id", DataType.VARCHAR, max_length=64)
        schema.add_field("source", DataType.VARCHAR, max_length=512)
        schema.add_field("page", DataType.INT64)
        schema.add_field("chunk_index", DataType.INT64)
        schema.add_field("chunk_id", DataType.VARCHAR, max_length=96)
        schema.add_field("upload_time", DataType.DOUBLE)

        schema.add_function(
            Function(
                name="text_bm25",
                input_field_names=["text"],
                output_field_names=["sparse_vector"],
                function_type=FunctionType.BM25,
            )
        )

        index_params = self.client.prepare_index_params()
        index_params.add_index(
            field_name="dense_vector",
            index_name="dense_index",
            index_type="AUTOINDEX",
            metric_type="COSINE",
        )
        index_params.add_index(
            field_name="sparse_vector",
            index_name="sparse_inverted_index",
            index_type="SPARSE_INVERTED_INDEX",
            metric_type="BM25",
            params={"bm25_k1": self.bm25_k1, "bm25_b": self.bm25_b},
        )

        self.client.create_collection(
            collection_name=self.collection_name,
            schema=schema,
            index_params=index_params,
            consistency_level="Strong",
        )

    # ---- writes ------------------------------------------------------------
    def insert_chunks(self, rows: list[dict[str, Any]], batch_size: int = 100) -> int:
        inserted = 0
        for start in range(0, len(rows), batch_size):
            batch = rows[start : start + batch_size]
            res = self.client.insert(collection_name=self.collection_name, data=batch)
            inserted += int(res.get("insert_count", len(batch))) if isinstance(res, dict) else len(batch)
        return inserted

    def delete_by_upload(self, upload_id: str) -> None:
        uid = validate_upload_id(upload_id)
        self.client.delete(
            collection_name=self.collection_name,
            filter=f'upload_id == "{uid}"',
        )

    def delete_all(self) -> None:
        self.client.delete(
            collection_name=self.collection_name,
            filter='upload_id != ""',
        )

    # ---- reads -------------------------------------------------------------
    def search_dense(
        self, query_vector: list[float], upload_ids: list[str], limit: int
    ) -> list[dict[str, Any]]:
        expr = build_upload_filter(upload_ids)
        res = self.client.search(
            collection_name=self.collection_name,
            data=[query_vector],
            anns_field="dense_vector",
            limit=limit,
            filter=expr,
            output_fields=OUTPUT_FIELDS,
            search_params={"metric_type": "COSINE"},
        )
        return list(res[0]) if res else []

    def search_sparse(
        self, query_text: str, upload_ids: list[str], limit: int
    ) -> list[dict[str, Any]]:
        expr = build_upload_filter(upload_ids)
        res = self.client.search(
            collection_name=self.collection_name,
            data=[query_text],
            anns_field="sparse_vector",
            limit=limit,
            filter=expr,
            output_fields=OUTPUT_FIELDS,
            search_params={"metric_type": "BM25"},
        )
        return list(res[0]) if res else []

    def hybrid_search(
        self,
        query_vector: list[float],
        query_text: str,
        upload_ids: list[str],
        *,
        dense_k: int,
        sparse_k: int,
        limit: int,
        fusion: str = "rrf",
        rrf_k: int = 60,
        dense_weight: float = 0.6,
        sparse_weight: float = 0.4,
    ) -> list[dict[str, Any]]:
        expr = build_upload_filter(upload_ids)
        dense_req = AnnSearchRequest(
            data=[query_vector],
            anns_field="dense_vector",
            param={"metric_type": "COSINE"},
            limit=dense_k,
            expr=expr,
        )
        sparse_req = AnnSearchRequest(
            data=[query_text],
            anns_field="sparse_vector",
            param={"metric_type": "BM25"},
            limit=sparse_k,
            expr=expr,
        )
        ranker = (
            RRFRanker(k=rrf_k)
            if fusion == "rrf"
            else WeightedRanker(dense_weight, sparse_weight)
        )
        res = self.client.hybrid_search(
            collection_name=self.collection_name,
            reqs=[dense_req, sparse_req],
            ranker=ranker,
            limit=limit,
            output_fields=OUTPUT_FIELDS,
        )
        return list(res[0]) if res else []


_CLIENT_LOCK = threading.Lock()
_CLIENTS: dict[tuple[str, str], MilvusClient] = {}


def get_milvus_client(uri: str, token: str) -> MilvusClient:
    key = (uri, token)
    with _CLIENT_LOCK:
        client = _CLIENTS.get(key)
        if client is not None:
            return client
        kwargs: dict[str, Any] = {"uri": uri}
        if token:
            kwargs["token"] = token
        client = MilvusClient(**kwargs)
        _CLIENTS[key] = client
        return client
