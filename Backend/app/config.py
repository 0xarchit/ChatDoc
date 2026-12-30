"""Environment-driven configuration.

Every endpoint, key, model id, dimension and tuning value comes from the
environment (loaded from ``Backend/.env`` if present). Nothing is hardcoded.
"""
from __future__ import annotations

import os
from dataclasses import dataclass, fields
from pathlib import Path
from typing import Optional

from dotenv import load_dotenv

ENV_PATH = Path(__file__).resolve().parent.parent / ".env"
load_dotenv(dotenv_path=ENV_PATH, override=False)


class ConfigError(RuntimeError):
    """Raised when required environment variables are missing."""

    def __init__(self, missing: list[str], feature: str):
        self.missing = missing
        self.feature = feature
        super().__init__(
            f"{feature} not configured: set {', '.join(missing)} in Backend/.env"
        )


def _env(name: str, default: str = "") -> str:
    return (os.getenv(name) or default).strip()


def _env_int(name: str, default: int) -> int:
    raw = _env(name)
    if not raw:
        return default
    try:
        return int(raw)
    except ValueError as exc:
        raise ConfigError([name], f"Invalid integer in {name}") from exc


def _env_float(name: str, default: float) -> float:
    raw = _env(name)
    if not raw:
        return default
    try:
        return float(raw)
    except ValueError as exc:
        raise ConfigError([name], f"Invalid number in {name}") from exc


def _env_optional_int(name: str) -> Optional[int]:
    raw = _env(name)
    if not raw:
        return None
    try:
        return int(raw)
    except ValueError as exc:
        raise ConfigError([name], f"Invalid integer in {name}") from exc


@dataclass(frozen=True)
class Settings:
    # ---- Answer LLM (OpenAI-compatible chat completions) ----
    llm_base_url: str = ""
    llm_api_key: str = ""
    llm_model: str = ""
    llm_temperature: float = 0.0
    llm_max_tokens: int = 1024
    llm_timeout_seconds: float = 60.0
    llm_max_retries: int = 1

    # ---- Dense embeddings (OpenAI-compatible /embeddings, e.g. cloud BGE-M3) ----
    embedding_base_url: str = ""
    embedding_api_key: str = ""
    embedding_model: str = ""
    embedding_dim: Optional[int] = None
    embedding_batch_size: int = 64
    embedding_timeout_seconds: float = 60.0
    embedding_max_retries: int = 1

    # ---- Vector DB (Milvus / Zilliz Cloud, 2.5+) ----
    zilliz_uri: str = ""
    zilliz_token: str = ""
    collection_name: str = "policy_docs_v2"

    # ---- Retrieval ----
    dense_top_k: int = 20
    sparse_top_k: int = 20
    final_top_k: int = 6
    fusion: str = "rrf"  # rrf | weighted
    rrf_k: int = 60
    dense_weight: float = 0.6
    sparse_weight: float = 0.4
    bm25_k1: float = 1.2
    bm25_b: float = 0.75
    analyzer_type: str = "standard"

    # ---- Ingest ----
    chunk_size_tokens: int = 500
    chunk_overlap_tokens: int = 75
    max_file_size_mb: int = 20
    max_chunks_per_file: int = 5000
    max_files_per_chat: int = 3

    # ---- Generation ----
    max_context_chars: int = 12000
    history_turns: int = 4

    # ---- Security / ops ----
    cors_origins: str = "http://localhost:5173"
    admin_token: str = ""

    @classmethod
    def from_env(cls) -> "Settings":
        return cls(
            llm_base_url=_env("LLM_BASE_URL"),
            llm_api_key=_env("LLM_API_KEY"),
            llm_model=_env("LLM_MODEL"),
            llm_temperature=_env_float("LLM_TEMPERATURE", 0.0),
            llm_max_tokens=_env_int("LLM_MAX_TOKENS", 1024),
            llm_timeout_seconds=_env_float("LLM_TIMEOUT_SECONDS", 60.0),
            llm_max_retries=_env_int("LLM_MAX_RETRIES", 1),
            embedding_base_url=_env("EMBEDDING_BASE_URL"),
            embedding_api_key=_env("EMBEDDING_API_KEY"),
            embedding_model=_env("EMBEDDING_MODEL"),
            embedding_dim=_env_optional_int("EMBEDDING_DIM"),
            embedding_batch_size=_env_int("EMBEDDING_BATCH_SIZE", 64),
            embedding_timeout_seconds=_env_float("EMBEDDING_TIMEOUT_SECONDS", 60.0),
            embedding_max_retries=_env_int("EMBEDDING_MAX_RETRIES", 1),
            zilliz_uri=_env("ZILLIZ_URI"),
            zilliz_token=_env("ZILLIZ_TOKEN"),
            collection_name=_env("COLLECTION_NAME", "policy_docs_v2"),
            dense_top_k=_env_int("DENSE_TOP_K", 20),
            sparse_top_k=_env_int("SPARSE_TOP_K", 20),
            final_top_k=_env_int("FINAL_TOP_K", 6),
            fusion=_env("FUSION", "rrf").lower(),
            rrf_k=_env_int("RRF_K", 60),
            dense_weight=_env_float("DENSE_WEIGHT", 0.6),
            sparse_weight=_env_float("SPARSE_WEIGHT", 0.4),
            bm25_k1=_env_float("BM25_K1", 1.2),
            bm25_b=_env_float("BM25_B", 0.75),
            analyzer_type=_env("ANALYZER_TYPE", "standard"),
            chunk_size_tokens=_env_int("CHUNK_SIZE_TOKENS", 500),
            chunk_overlap_tokens=_env_int("CHUNK_OVERLAP_TOKENS", 75),
            max_file_size_mb=_env_int("MAX_FILE_SIZE_MB", 20),
            max_chunks_per_file=_env_int("MAX_CHUNKS_PER_FILE", 5000),
            max_files_per_chat=_env_int("MAX_FILES_PER_CHAT", 3),
            max_context_chars=_env_int("MAX_CONTEXT_CHARS", 12000),
            history_turns=_env_int("HISTORY_TURNS", 4),
            cors_origins=_env("CORS_ORIGINS", "http://localhost:5173"),
            admin_token=_env("ADMIN_TOKEN"),
        )

    def cors_origin_list(self) -> list[str]:
        return [o.strip() for o in self.cors_origins.split(",") if o.strip()]

    def public_dict(self) -> dict:
        """Non-secret runtime configuration for the UI (GET /config)."""
        return {
            "llm_model": self.llm_model or None,
            "embedding_model": self.embedding_model or None,
            "embedding_dim": self.embedding_dim,
            "collection_name": self.collection_name,
            "retrieval_defaults": {
                "mode": "hybrid",
                "fusion": self.fusion,
                "dense_k": self.dense_top_k,
                "sparse_k": self.sparse_top_k,
                "top_k": self.final_top_k,
                "rrf_k": self.rrf_k,
                "dense_weight": self.dense_weight,
                "sparse_weight": self.sparse_weight,
            },
            "chunking": {
                "chunk_size_tokens": self.chunk_size_tokens,
                "chunk_overlap_tokens": self.chunk_overlap_tokens,
            },
            "limits": {
                "max_files_per_chat": self.max_files_per_chat,
                "max_file_size_mb": self.max_file_size_mb,
            },
            "schema_version": "v2",
        }


def get_settings() -> Settings:
    return Settings.from_env()


@dataclass(frozen=True)
class ProviderSettings:
    """Per-request (BYOK) override container used by resolution helpers."""

    embedding_base_url: Optional[str] = None
    embedding_api_key: Optional[str] = None
    embedding_model: Optional[str] = None
    llm_base_url: Optional[str] = None
    llm_api_key: Optional[str] = None
    llm_model: Optional[str] = None
    zilliz_uri: Optional[str] = None
    zilliz_token: Optional[str] = None
    collection_name: Optional[str] = None


EMBEDDING_VARS = ("EMBEDDING_BASE_URL", "EMBEDDING_API_KEY", "EMBEDDING_MODEL")
LLM_VARS = ("LLM_BASE_URL", "LLM_API_KEY", "LLM_MODEL")
VECTOR_VARS = ("ZILLIZ_URI", "COLLECTION_NAME")


def _pick(override: Optional[str], default: str) -> str:
    return (override or "").strip() or default


def resolve_embedding(
    settings: Settings, overrides: Optional[ProviderSettings] = None
) -> tuple[str, str, str]:
    """Return (base_url, api_key, model). Raises ConfigError listing missing vars."""
    o = overrides or ProviderSettings()
    values = {
        "EMBEDDING_BASE_URL": _pick(o.embedding_base_url, settings.embedding_base_url),
        "EMBEDDING_API_KEY": _pick(o.embedding_api_key, settings.embedding_api_key),
        "EMBEDDING_MODEL": _pick(o.embedding_model, settings.embedding_model),
    }
    missing = [name for name in EMBEDDING_VARS if not values[name]]
    if missing:
        raise ConfigError(missing, "Embedding provider")
    return (
        values["EMBEDDING_BASE_URL"],
        values["EMBEDDING_API_KEY"],
        values["EMBEDDING_MODEL"],
    )


def resolve_llm(
    settings: Settings, overrides: Optional[ProviderSettings] = None
) -> tuple[str, str, str]:
    """Return (base_url, api_key, model). Raises ConfigError listing missing vars."""
    o = overrides or ProviderSettings()
    values = {
        "LLM_BASE_URL": _pick(o.llm_base_url, settings.llm_base_url),
        "LLM_API_KEY": _pick(o.llm_api_key, settings.llm_api_key),
        "LLM_MODEL": _pick(o.llm_model, settings.llm_model),
    }
    missing = [name for name in LLM_VARS if not values[name]]
    if missing:
        raise ConfigError(missing, "LLM provider")
    return values["LLM_BASE_URL"], values["LLM_API_KEY"], values["LLM_MODEL"]


def resolve_vector(
    settings: Settings, overrides: Optional[ProviderSettings] = None
) -> tuple[str, str, str]:
    """Return (uri, token, collection_name). Token may be empty for local Milvus."""
    o = overrides or ProviderSettings()
    uri = _pick(o.zilliz_uri, settings.zilliz_uri)
    token = _pick(o.zilliz_token, settings.zilliz_token)
    collection = _pick(o.collection_name, settings.collection_name)
    missing = []
    if not uri:
        missing.append("ZILLIZ_URI")
    if not collection:
        missing.append("COLLECTION_NAME")
    if missing:
        raise ConfigError(missing, "Vector store")
    return uri, token, collection


def field_names() -> list[str]:
    return [f.name for f in fields(Settings)]
