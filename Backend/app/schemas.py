"""Pydantic request/response models."""
from __future__ import annotations

from typing import Any, Literal, Optional

from pydantic import AliasChoices, BaseModel, ConfigDict, Field


class ChatTurn(BaseModel):
    model_config = ConfigDict(extra="ignore")

    role: Literal["user", "assistant"]
    content: str = Field(validation_alias=AliasChoices("content", "text"))


class RetrievalOptions(BaseModel):
    model_config = ConfigDict(extra="ignore")

    mode: Literal["hybrid", "dense", "sparse"] = "hybrid"
    fusion: Optional[Literal["rrf", "weighted"]] = None
    dense_k: Optional[int] = Field(default=None, ge=1, le=200)
    sparse_k: Optional[int] = Field(default=None, ge=1, le=200)
    top_k: Optional[int] = Field(default=None, ge=1, le=50)
    rrf_k: Optional[int] = Field(default=None, ge=1, le=1000)
    dense_weight: Optional[float] = Field(default=None, ge=0.0, le=1.0)
    sparse_weight: Optional[float] = Field(default=None, ge=0.0, le=1.0)


class QueryRequest(BaseModel):
    """Query body. Provider fields are optional per-request BYOK overrides."""

    model_config = ConfigDict(extra="ignore")

    question: str = Field(min_length=1, max_length=4000)
    upload_ids: list[str] = Field(min_length=1, max_length=50)
    history: list[ChatTurn] = Field(default_factory=list)
    retrieval: RetrievalOptions = Field(default_factory=RetrievalOptions)
    explain: bool = True

    # Per-request overrides (body only; never query params)
    embedding_base_url: Optional[str] = None
    embedding_api_key: Optional[str] = None
    embedding_model: Optional[str] = None
    llm_base_url: Optional[str] = None
    llm_api_key: Optional[str] = None
    llm_model: Optional[str] = None
    zilliz_uri: Optional[str] = None
    zilliz_token: Optional[str] = None
    collection_name: Optional[str] = None


class DeleteOverrides(BaseModel):
    model_config = ConfigDict(extra="ignore")

    zilliz_uri: Optional[str] = None
    zilliz_token: Optional[str] = None
    collection_name: Optional[str] = None


class Citation(BaseModel):
    index: int
    chunk_id: str
    source: str
    page: int
    quote: str


class ChunkTrace(BaseModel):
    chunk_id: str
    source: str = ""
    page: int = 0
    chunk_index: int = 0
    text: str = ""
    dense_score: Optional[float] = None
    dense_rank: Optional[int] = None
    sparse_score: Optional[float] = None
    sparse_rank: Optional[int] = None
    fused_score: Optional[float] = None
    fused_rank: Optional[int] = None
    rerank_score: Optional[float] = None
    matched_terms: list[str] = Field(default_factory=list)
    selected_for_prompt: bool = False
    citation_index: Optional[int] = None


class RetrievalTrace(BaseModel):
    mode: str
    fusion: Optional[str] = None
    rrf_k: Optional[int] = None
    params: dict[str, Any] = Field(default_factory=dict)
    candidates: list[ChunkTrace] = Field(default_factory=list)


class QueryResponse(BaseModel):
    answer: str
    citations: list[Citation] = Field(default_factory=list)
    retrieval: Optional[RetrievalTrace] = None
    timings_ms: dict[str, float] = Field(default_factory=dict)
    question_used: str
    trace_id: str
    usage: Optional[dict[str, Any]] = None


class UploadResponse(BaseModel):
    upload_id: str
    filename: str
    pages: int
    chunks: int
    embedding_model: str
    embedding_dim: int
    collection_name: str
    ocr_pages: int = 0
    ocr_skipped_pages: int = 0
    ocr_unreadable_pages: int = 0
    ocr_unavailable: bool = False
