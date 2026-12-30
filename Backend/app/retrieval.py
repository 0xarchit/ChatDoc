"""Hybrid retrieval (dense BGE-M3 + sparse BM25) with per-stage explainability."""
from __future__ import annotations

import re
import time
from typing import Any, Optional

from .schemas import RetrievalOptions

_TOKEN_RE = re.compile(r"\w+", re.UNICODE)

STOPWORDS = frozenset(
    {
        "a", "an", "and", "are", "as", "at", "be", "but", "by", "for", "from",
        "has", "have", "if", "in", "into", "is", "it", "its", "of", "on", "or",
        "that", "the", "their", "there", "these", "this", "to", "was", "were",
        "will", "with", "what", "which", "who", "how", "when", "where", "why",
        "do", "does", "did", "can", "could", "should", "would", "i", "you",
        "we", "they", "he", "she", "me", "my", "your", "our", "about", "any",
        "please", "tell",
    }
)


def tokenize(text: str) -> list[str]:
    return [t.lower() for t in _TOKEN_RE.findall(text or "")]


def matched_terms(question: str, text: str, limit: int = 12) -> list[str]:
    q = [t for t in tokenize(question) if t not in STOPWORDS and len(t) > 1]
    d = set(tokenize(text))
    seen: list[str] = []
    for term in q:
        if term in d and term not in seen:
            seen.append(term)
        if len(seen) >= limit:
            break
    return seen


def rrf_fuse(
    dense_ids: list[str], sparse_ids: list[str], rrf_k: int = 60
) -> list[tuple[str, float]]:
    """Client-side reciprocal rank fusion; used as a fallback / reference."""
    scores: dict[str, float] = {}
    for ids in (dense_ids, sparse_ids):
        for rank, key in enumerate(ids, start=1):
            scores[key] = scores.get(key, 0.0) + 1.0 / (rrf_k + rank)
    return sorted(scores.items(), key=lambda item: (-item[1], item[0]))


def _hit_entity(hit: dict[str, Any]) -> dict[str, Any]:
    entity = hit.get("entity")
    return entity if isinstance(entity, dict) else {}


def _hit_key(hit: dict[str, Any]) -> str:
    entity = _hit_entity(hit)
    cid = entity.get("chunk_id")
    if cid:
        return str(cid)
    return str(hit.get("id", ""))


def _hit_score(hit: dict[str, Any]) -> Optional[float]:
    val = hit.get("distance")
    if val is None:
        val = hit.get("score")
    try:
        return float(val) if val is not None else None
    except (TypeError, ValueError):
        return None


def resolve_retrieval_params(settings, opts: RetrievalOptions) -> dict[str, Any]:
    fusion = opts.fusion or settings.fusion
    dense_w = opts.dense_weight if opts.dense_weight is not None else settings.dense_weight
    sparse_w = opts.sparse_weight if opts.sparse_weight is not None else settings.sparse_weight
    return {
        "mode": opts.mode,
        "fusion": fusion,
        "dense_k": opts.dense_k or settings.dense_top_k,
        "sparse_k": opts.sparse_k or settings.sparse_top_k,
        "top_k": opts.top_k or settings.final_top_k,
        "rrf_k": opts.rrf_k or settings.rrf_k,
        "dense_weight": dense_w,
        "sparse_weight": sparse_w,
    }


def retrieve(
    store,
    query_vector: list[float],
    question: str,
    upload_ids: list[str],
    params: dict[str, Any],
) -> tuple[list[dict[str, Any]], list[dict[str, Any]], dict[str, float]]:
    """Run the requested retrieval mode(s) and return (selected, candidates, timings)."""
    timings: dict[str, float] = {}
    mode = params["mode"]

    dense_hits: list[dict[str, Any]] = []
    sparse_hits: list[dict[str, Any]] = []
    hybrid_hits: list[dict[str, Any]] = []

    if mode in ("hybrid", "dense"):
        t0 = time.perf_counter()
        dense_hits = store.search_dense(query_vector, upload_ids, params["dense_k"])
        timings["dense"] = round((time.perf_counter() - t0) * 1000, 1)

    if mode in ("hybrid", "sparse"):
        t0 = time.perf_counter()
        sparse_hits = store.search_sparse(question, upload_ids, params["sparse_k"])
        timings["sparse"] = round((time.perf_counter() - t0) * 1000, 1)

    if mode == "hybrid":
        t0 = time.perf_counter()
        hybrid_hits = store.hybrid_search(
            query_vector,
            question,
            upload_ids,
            dense_k=params["dense_k"],
            sparse_k=params["sparse_k"],
            limit=params["top_k"],
            fusion=params["fusion"],
            rrf_k=params["rrf_k"],
            dense_weight=params["dense_weight"],
            sparse_weight=params["sparse_weight"],
        )
        timings["hybrid"] = round((time.perf_counter() - t0) * 1000, 1)

    dense_rank: dict[str, tuple[int, Optional[float]]] = {}
    for rank, hit in enumerate(dense_hits, start=1):
        dense_rank[_hit_key(hit)] = (rank, _hit_score(hit))

    sparse_rank: dict[str, tuple[int, Optional[float]]] = {}
    for rank, hit in enumerate(sparse_hits, start=1):
        sparse_rank[_hit_key(hit)] = (rank, _hit_score(hit))

    entities: dict[str, dict[str, Any]] = {}
    for hit in dense_hits + sparse_hits + hybrid_hits:
        key = _hit_key(hit)
        if key and key not in entities:
            entities[key] = _hit_entity(hit) or {"chunk_id": key}

    # Ordered fused list: (key, fused_score)
    fused: list[tuple[str, Optional[float]]] = []

    if mode == "dense":
        for rank, hit in enumerate(dense_hits, start=1):
            fused.append((_hit_key(hit), _hit_score(hit)))
        fusion_used = None
    elif mode == "sparse":
        for rank, hit in enumerate(sparse_hits, start=1):
            fused.append((_hit_key(hit), _hit_score(hit)))
        fusion_used = None
    else:
        fusion_used = params["fusion"]
        for hit in hybrid_hits:
            fused.append((_hit_key(hit), _hit_score(hit)))
        if not fused:
            # Fallback: deterministic client-side RRF from the raw modality lists.
            dense_ids = [_hit_key(h) for h in dense_hits]
            sparse_ids = [_hit_key(h) for h in sparse_hits]
            fused = rrf_fuse(dense_ids, sparse_ids, params["rrf_k"])

    top_k = params["top_k"]
    ordered_keys: list[str] = []
    for key, _score in fused:
        if key and key not in ordered_keys:
            ordered_keys.append(key)

    # If the fused list somehow missed raw hits, append them deterministically.
    for key in list(dense_rank.keys()) + list(sparse_rank.keys()):
        if key and key not in ordered_keys:
            ordered_keys.append(key)

    selected_keys = ordered_keys[:top_k]
    selected_set = set(selected_keys)

    def make_candidate(key: str, selected: bool, fused_rank: Optional[int], fused_score: Optional[float]) -> dict[str, Any]:
        entity = entities.get(key, {})
        d_rank, d_score = dense_rank.get(key, (None, None))
        s_rank, s_score = sparse_rank.get(key, (None, None))
        text = str(entity.get("text", ""))
        return {
            "chunk_id": str(entity.get("chunk_id") or key),
            "source": str(entity.get("source", "")),
            "page": int(entity.get("page", 0) or 0),
            "chunk_index": int(entity.get("chunk_index", 0) or 0),
            "text": text,
            "dense_score": d_score,
            "dense_rank": d_rank,
            "sparse_score": s_score,
            "sparse_rank": s_rank,
            "fused_score": fused_score,
            "fused_rank": fused_rank,
            "rerank_score": None,
            "matched_terms": matched_terms(question, text),
            "selected_for_prompt": selected,
        }

    fused_rank_map: dict[str, tuple[int, Optional[float]]] = {}
    for rank, (key, score) in enumerate(fused, start=1):
        if key not in fused_rank_map:
            fused_rank_map[key] = (rank, score)

    selected: list[dict[str, Any]] = []
    for key in selected_keys:
        f_rank, f_score = fused_rank_map.get(key, (None, None))
        selected.append(make_candidate(key, True, f_rank, f_score))

    candidates: list[dict[str, Any]] = list(selected)
    rest = [k for k in ordered_keys if k not in selected_set]
    rest.sort(
        key=lambda k: (
            fused_rank_map.get(k, (10**9, None))[0],
            dense_rank.get(k, (10**9, None))[0],
            sparse_rank.get(k, (10**9, None))[0],
        )
    )
    for key in rest:
        f_rank, f_score = fused_rank_map.get(key, (None, None))
        candidates.append(make_candidate(key, False, f_rank, f_score))

    if fusion_used is not None:
        params = {**params, "fusion": fusion_used}
    return selected, candidates, timings
