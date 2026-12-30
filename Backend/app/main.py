"""FastAPI application for ChatDoc v2 (hybrid RAG with explainability)."""
from __future__ import annotations

import hmac
import logging
import os
import threading
import time
import uuid
from contextlib import closing
from typing import Any, Optional

from fastapi import FastAPI, File, Form, Header, HTTPException, Request, UploadFile
from fastapi.middleware.cors import CORSMiddleware
from fastapi.responses import JSONResponse
from starlette.concurrency import run_in_threadpool

from .config import (
    ConfigError,
    ProviderSettings,
    get_settings,
    resolve_embedding,
    resolve_llm,
    resolve_vector,
)
from .embeddings import OpenAICompatibleEmbeddings, ProviderError
from .generation import NO_ANSWER, build_citations, build_context, build_messages
from .ingest import (
    SUPPORTED_EXTENSIONS,
    chunk_pages,
    extraction_events,
)
from .llm import OpenAICompatibleLLM
from .ocr import OCR_PAGE_LIMIT, OCRStats
from .streaming import PipelineResponse, finish, status
from .retrieval import resolve_retrieval_params, retrieve
from .schemas import (
    ChunkTrace,
    Citation,
    DeleteOverrides,
    QueryRequest,
    QueryResponse,
    RetrievalTrace,
    UploadResponse,
)
from .trace import TraceStore
from .vectorstore import (
    VectorStore,
    VectorStoreError,
    get_milvus_client,
    validate_upload_id,
)

logger = logging.getLogger("chatdoc")

_settings = get_settings()
_origins = _settings.cors_origin_list()

app = FastAPI(title="ChatDoc API", version="2.0.0")

app.add_middleware(
    CORSMiddleware,
    allow_origins=_origins or ["http://localhost:5173"],
    allow_credentials="*" not in _origins,
    allow_methods=["GET", "POST", "DELETE", "OPTIONS"],
    allow_headers=["*"],
)

_TRACES = TraceStore(max_items=32)
_UPLOAD_SLOT = threading.BoundedSemaphore(1)


# ---- error handlers ---------------------------------------------------------
@app.exception_handler(ConfigError)
async def _config_error_handler(_request: Request, exc: ConfigError) -> JSONResponse:
    return JSONResponse(
        status_code=503,
        content={"detail": str(exc), "missing": exc.missing},
    )


@app.exception_handler(ProviderError)
async def _provider_error_handler(_request: Request, exc: ProviderError) -> JSONResponse:
    logger.warning("Provider error (%s)", exc.status_code)
    return JSONResponse(status_code=502, content={"detail": str(exc)})


@app.exception_handler(VectorStoreError)
async def _vector_error_handler(_request: Request, exc: VectorStoreError) -> JSONResponse:
    logger.warning("Vector store error: %s", exc)
    return JSONResponse(status_code=503, content={"detail": str(exc)})


# ---- helpers ----------------------------------------------------------------
def _overrides_from(
    *,
    embedding_base_url: Optional[str] = None,
    embedding_api_key: Optional[str] = None,
    embedding_model: Optional[str] = None,
    llm_base_url: Optional[str] = None,
    llm_api_key: Optional[str] = None,
    llm_model: Optional[str] = None,
    zilliz_uri: Optional[str] = None,
    zilliz_token: Optional[str] = None,
    collection_name: Optional[str] = None,
) -> ProviderSettings:
    return ProviderSettings(
        embedding_base_url=embedding_base_url or None,
        embedding_api_key=embedding_api_key or None,
        embedding_model=embedding_model or None,
        llm_base_url=llm_base_url or None,
        llm_api_key=llm_api_key or None,
        llm_model=llm_model or None,
        zilliz_uri=zilliz_uri or None,
        zilliz_token=zilliz_token or None,
        collection_name=collection_name or None,
    )


def _make_store(settings, overrides: ProviderSettings) -> VectorStore:
    uri, token, collection = resolve_vector(settings, overrides)
    client = get_milvus_client(uri, token)
    return VectorStore(
        client,
        collection,
        bm25_k1=settings.bm25_k1,
        bm25_b=settings.bm25_b,
        analyzer_type=settings.analyzer_type,
    )


def _make_embedder(settings, overrides: ProviderSettings) -> tuple[OpenAICompatibleEmbeddings, str]:
    base_url, api_key, model = resolve_embedding(settings, overrides)
    embedder = OpenAICompatibleEmbeddings(
        base_url,
        api_key,
        model,
        batch_size=settings.embedding_batch_size,
        timeout=settings.embedding_timeout_seconds,
        max_retries=settings.embedding_max_retries,
    )
    return embedder, model


def _check_dim(settings, dim: int) -> None:
    if dim <= 0:
        raise ProviderError(502, "Embedding provider returned an invalid vector dimension")
    if settings.embedding_dim and settings.embedding_dim != dim:
        raise HTTPException(
            status_code=400,
            detail=(
                f"EMBEDDING_DIM={settings.embedding_dim} does not match the embedding model "
                f"dimension ({dim})."
            ),
        )


def _stream_error(exc: Exception) -> str:
    if isinstance(exc, (HTTPException, ProviderError, ConfigError, VectorStoreError)):
        return str(exc.detail if isinstance(exc, HTTPException) else exc)
    logger.error("Pipeline failed (%s)", type(exc).__name__)
    return "Processing failed. Please try again."


# ---- routes -----------------------------------------------------------------
@app.post("/upload", response_model=UploadResponse)
async def upload_file(
    request: Request,
    file: UploadFile = File(...),
    embedding_base_url: Optional[str] = Form(default=None),
    embedding_api_key: Optional[str] = Form(default=None),
    embedding_model: Optional[str] = Form(default=None),
    llm_base_url: Optional[str] = Form(default=None),
    llm_api_key: Optional[str] = Form(default=None),
    llm_model: Optional[str] = Form(default=None),
    zilliz_uri: Optional[str] = Form(default=None),
    zilliz_token: Optional[str] = Form(default=None),
    collection_name: Optional[str] = Form(default=None),
):
    settings = get_settings()
    if not file or not file.filename:
        raise HTTPException(status_code=400, detail="No file uploaded")
    ext = os.path.splitext(file.filename)[1].lower()
    if ext not in SUPPORTED_EXTENSIONS:
        raise HTTPException(
            status_code=400,
            detail=f"Unsupported file type '{ext or '(none)'}'. Supported: PDF, PNG, JPG, TXT, CSV, XLSX, PPTX, DOCX.",
        )

    overrides = _overrides_from(
        embedding_base_url=embedding_base_url,
        embedding_api_key=embedding_api_key,
        embedding_model=embedding_model,
        llm_base_url=llm_base_url,
        llm_api_key=llm_api_key,
        llm_model=llm_model,
        zilliz_uri=zilliz_uri,
        zilliz_token=zilliz_token,
        collection_name=collection_name,
    )
    if not _UPLOAD_SLOT.acquire(blocking=False):
        raise HTTPException(status_code=429, detail="Another document is processing. Please retry in a moment.")
    streaming = False
    try:
        max_bytes = settings.max_file_size_mb * 1024 * 1024
        content = await file.read(max_bytes + 1)
        if len(content) > max_bytes:
            raise HTTPException(
                status_code=413,
                detail=f"File too large. Max size is {settings.max_file_size_mb}MB.",
            )
        pipeline = _index_upload(content, file.filename, settings, overrides)
        if "text/event-stream" in request.headers.get("accept", ""):
            response = PipelineResponse(pipeline, _stream_error, _UPLOAD_SLOT.release)
            streaming = True
            return response
        return await run_in_threadpool(finish, pipeline)
    finally:
        if not streaming:
            _UPLOAD_SLOT.release()


def _index_upload(content: bytes, filename: str, settings, overrides: ProviderSettings):
    ocr = OCRStats()
    try:
        pages = yield from extraction_events(content, filename, ocr)
    except (OSError, ValueError) as exc:
        raise HTTPException(status_code=400, detail=f"Error extracting text: {exc}") from exc
    except Exception as exc:
        raise HTTPException(status_code=400, detail="Could not read this document. Check that it opens and is unlocked.") from exc
    del content
    if not pages:
        detail = "No readable text was found. Try a clearer scan or a file with selectable text."
        if ocr.unavailable:
            detail = "OCR is unavailable on the server. Upload a searchable document or enable Tesseract."
        raise HTTPException(status_code=400, detail=detail)

    yield status("chunking", pages=len(pages))
    chunks = chunk_pages(pages, settings.chunk_size_tokens, settings.chunk_overlap_tokens)
    if not chunks:
        raise HTTPException(status_code=400, detail="Text extraction failed (no chunks)")
    if len(chunks) > settings.max_chunks_per_file:
        raise HTTPException(
            status_code=413,
            detail=f"Document produced too many chunks ({len(chunks)} > {settings.max_chunks_per_file}).",
        )

    embedder, embed_model = _make_embedder(settings, overrides)
    batch_size = min(embedder.batch_size, 64)
    upload_id = str(uuid.uuid4())
    now = time.time()
    source = filename[:512]
    dim = 0
    store = None
    committed = False
    try:
        for start in range(0, len(chunks), batch_size):
            yield status("embedding", completed=start, total=len(chunks))
            batch = chunks[start:start + batch_size]
            vectors = embedder.embed_documents([chunk.text for chunk in batch])
            if len(vectors) != len(batch) or not vectors:
                raise ProviderError(502, "Embedding provider returned an unexpected vector count")
            if start == 0:
                dim = len(vectors[0])
                _check_dim(settings, dim)
            if any(len(vector) != dim for vector in vectors):
                raise ProviderError(502, "Embedding provider returned inconsistent vector dimensions")

            yield status("indexing", completed=start, total=len(chunks))
            if store is None:
                store = _make_store(settings, overrides)
                store.ensure_collection(dim)
            rows = [
                {
                    "text": chunk.text,
                    "dense_vector": vector,
                    "upload_id": upload_id,
                    "source": source,
                    "page": int(chunk.page),
                    "chunk_index": int(chunk.chunk_index),
                    "chunk_id": f"{upload_id}:{chunk.chunk_index}",
                    "upload_time": now,
                }
                for chunk, vector in zip(batch, vectors)
            ]
            if store.insert_chunks(rows) != len(rows):
                raise VectorStoreError("The vector store did not index every chunk. Please retry.")
        committed = True
    finally:
        if not committed and store is not None:
            try:
                store.delete_by_upload(upload_id)
            except Exception:
                logger.warning("Could not clean up incomplete upload %s", upload_id)

    return UploadResponse(
        upload_id=upload_id,
        filename=source,
        pages=len(pages),
        chunks=len(chunks),
        embedding_model=embed_model,
        embedding_dim=dim,
        collection_name=store.collection_name,
        ocr_pages=ocr.recovered,
        ocr_skipped_pages=ocr.skipped,
        ocr_unreadable_pages=ocr.unreadable,
        ocr_unavailable=ocr.unavailable,
    )


@app.post("/query", response_model=QueryResponse)
def query_rag(request: QueryRequest, http_request: Request):
    streaming = "text/event-stream" in http_request.headers.get("accept", "")
    pipeline = _query(request, streaming)
    if streaming:
        return PipelineResponse(pipeline, _stream_error)
    return finish(pipeline)


def _query(request: QueryRequest, streaming: bool):
    yield status("preparing")
    settings = get_settings()
    if len(request.upload_ids) > settings.max_files_per_chat:
        raise HTTPException(
            status_code=400,
            detail=(
                f"Too many documents in this chat: {len(request.upload_ids)} "
                f"(max {settings.max_files_per_chat})."
            ),
        )
    try:
        upload_ids = [validate_upload_id(uid) for uid in request.upload_ids]
    except ValueError as exc:
        raise HTTPException(status_code=400, detail=str(exc))

    question = request.question.strip()
    if not question:
        raise HTTPException(status_code=400, detail="Question is empty")

    overrides = _overrides_from(
        embedding_base_url=request.embedding_base_url,
        embedding_api_key=request.embedding_api_key,
        embedding_model=request.embedding_model,
        llm_base_url=request.llm_base_url,
        llm_api_key=request.llm_api_key,
        llm_model=request.llm_model,
        zilliz_uri=request.zilliz_uri,
        zilliz_token=request.zilliz_token,
        collection_name=request.collection_name,
    )

    # Report every missing configuration var for the query pipeline up front.
    missing: list[str] = []
    for resolver in (resolve_embedding, resolve_llm, resolve_vector):
        try:
            resolver(settings, overrides)
        except ConfigError as exc:
            missing.extend(exc.missing)
    if missing:
        raise ConfigError(missing, "Query pipeline")

    embedder, embed_model = _make_embedder(settings, overrides)
    llm_base_url, llm_api_key, llm_model = resolve_llm(settings, overrides)
    store = _make_store(settings, overrides)

    timings: dict[str, float] = {}
    total_start = time.perf_counter()

    yield status("embedding_query")
    t0 = time.perf_counter()
    query_vector = embedder.embed_query(question)
    dim = len(query_vector)
    _check_dim(settings, dim)
    timings["embed"] = round((time.perf_counter() - t0) * 1000, 1)

    params = resolve_retrieval_params(settings, request.retrieval)

    yield status("retrieving")
    selected, candidates, retrieval_timings = retrieve(
        store, query_vector, question, upload_ids, params
    )
    timings.update(retrieval_timings)

    yield status("reading", passages=len(selected))
    # Build numbered context within budget and mark what actually reached the prompt.
    context_text, included = build_context(selected, settings.max_context_chars)
    included_ids = {c["chunk_id"] for c in included}
    indexed_by_id = {c["chunk_id"]: i for i, c in enumerate(included, start=1)}
    for cand in candidates:
        cand["selected_for_prompt"] = cand["chunk_id"] in included_ids
        cand["citation_index"] = indexed_by_id.get(cand["chunk_id"])

    usage: dict[str, Any] | None = None
    if not included:
        answer = NO_ANSWER
        citations: list[dict[str, Any]] = []
    else:
        messages = build_messages(
            question,
            context_text,
            history=request.history,
            history_turns=settings.history_turns,
        )
        llm = OpenAICompatibleLLM(
            llm_base_url,
            llm_api_key,
            llm_model,
            temperature=settings.llm_temperature,
            max_tokens=settings.llm_max_tokens,
            timeout=settings.llm_timeout_seconds,
            max_retries=settings.llm_max_retries,
        )
        yield status("generating", passages=len(included))
        t0 = time.perf_counter()
        if streaming:
            result = yield from _answer_events(llm, messages)
        else:
            result = llm.chat(messages)
        timings["llm"] = round((time.perf_counter() - t0) * 1000, 1)
        answer = result.content or NO_ANSWER
        usage = result.usage
        citations = build_citations(included)

    yield status("finalizing")
    timings["total"] = round((time.perf_counter() - total_start) * 1000, 1)
    trace_id = uuid.uuid4().hex

    trace_params = {
        "dense_k": params["dense_k"],
        "sparse_k": params["sparse_k"],
        "top_k": params["top_k"],
        "fusion": params["fusion"],
        "rrf_k": params["rrf_k"],
        "dense_weight": params["dense_weight"],
        "sparse_weight": params["sparse_weight"],
        "embedding_model": embed_model,
        "embedding_dim": dim,
        "collection_name": store.collection_name,
        "llm_model": llm_model,
        "llm_provider": "openai-compatible",
        "candidate_count": len(candidates),
        "upload_ids": upload_ids,
    }

    retrieval_trace = None
    if request.explain:
        chunk_traces: list[ChunkTrace] = []
        for cand in candidates:
            chunk_traces.append(
                ChunkTrace(
                    chunk_id=cand["chunk_id"],
                    source=cand.get("source", ""),
                    page=cand.get("page", 0),
                    chunk_index=cand.get("chunk_index", 0),
                    text=cand.get("text", ""),
                    dense_score=cand.get("dense_score"),
                    dense_rank=cand.get("dense_rank"),
                    sparse_score=cand.get("sparse_score"),
                    sparse_rank=cand.get("sparse_rank"),
                    fused_score=cand.get("fused_score"),
                    fused_rank=cand.get("fused_rank"),
                    rerank_score=None,
                    matched_terms=cand.get("matched_terms", []),
                    selected_for_prompt=cand.get("selected_for_prompt", False),
                    citation_index=cand.get("citation_index"),
                )
            )
        retrieval_trace = RetrievalTrace(
            mode=params["mode"],
            fusion=params["fusion"] if params["mode"] == "hybrid" else None,
            rrf_k=params["rrf_k"] if params["mode"] == "hybrid" and params["fusion"] == "rrf" else None,
            params=trace_params,
            candidates=chunk_traces,
        )

    response = QueryResponse(
        answer=answer,
        citations=[Citation(**c) for c in citations],
        retrieval=retrieval_trace,
        timings_ms=timings,
        question_used=question,
        trace_id=trace_id,
        usage=usage,
    )

    _TRACES.put(trace_id, response.model_dump())

    return response


def _answer_events(llm: OpenAICompatibleLLM, messages: list[dict[str, str]]):
    with closing(llm.stream(messages)) as stream:
        while True:
            try:
                delta = next(stream)
            except StopIteration as done:
                return done.value
            yield "delta", {"text": delta}


@app.get("/trace/{trace_id}")
def get_trace(trace_id: str):
    payload = _TRACES.get(trace_id)
    if payload is None:
        raise HTTPException(status_code=404, detail="Trace not found")
    return payload


async def _read_delete_overrides(request: Request) -> DeleteOverrides:
    raw = await request.body()
    if not raw:
        return DeleteOverrides()
    try:
        data = await request.json()
    except Exception:
        raise HTTPException(status_code=400, detail="Invalid JSON body")
    if not isinstance(data, dict):
        raise HTTPException(status_code=400, detail="Invalid JSON body")
    return DeleteOverrides.model_validate(data)


async def _delete_document(upload_id: str, request: Request) -> dict[str, str]:
    settings = get_settings()
    try:
        uid = validate_upload_id(upload_id)
    except ValueError as exc:
        raise HTTPException(status_code=400, detail=str(exc))
    body = await _read_delete_overrides(request)
    overrides = _overrides_from(
        zilliz_uri=body.zilliz_uri,
        zilliz_token=body.zilliz_token,
        collection_name=body.collection_name,
    )
    store = _make_store(settings, overrides)
    store.delete_by_upload(uid)
    return {"status": "deleted", "upload_id": uid}


@app.delete("/documents/{upload_id}")
async def delete_document(upload_id: str, request: Request):
    return await _delete_document(upload_id, request)


@app.post("/admin/delete-all")
def delete_all(
    x_admin_token: Optional[str] = Header(default=None, alias="X-Admin-Token"),
):
    settings = get_settings()
    if not settings.admin_token:
        raise ConfigError(["ADMIN_TOKEN"], "Admin access")
    if not x_admin_token or not hmac.compare_digest(x_admin_token, settings.admin_token):
        raise HTTPException(status_code=403, detail="Forbidden")
    store = _make_store(settings, ProviderSettings())
    store.delete_all()
    return {"status": "all_deleted"}


@app.get("/config")
def public_config():
    config = get_settings().public_dict()
    config["limits"]["ocr_page_limit"] = OCR_PAGE_LIMIT
    return config


@app.get("/active")
def active():
    return {"message": "API is Active"}


@app.get("/health")
def health():
    return {"status": "ok"}
