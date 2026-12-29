"""OpenAI-compatible embeddings client (e.g. cloud BGE-M3).

Uses ``POST {base_url}/embeddings`` with a bearer key and model id from config.
"""
from __future__ import annotations

import time
from typing import Any

import httpx


class ProviderError(RuntimeError):
    """Upstream provider (embeddings / LLM) failed."""

    def __init__(self, status_code: int, message: str):
        self.status_code = status_code
        super().__init__(message)


def _endpoint(base_url: str, suffix: str) -> str:
    base = base_url.rstrip("/")
    suffix = suffix.lstrip("/")
    # Tolerate a pasted full endpoint URL (e.g. .../v1/embeddings) instead of a base URL.
    if base.endswith(f"/{suffix}"):
        return base
    return f"{base}/{suffix}"


def _safe_error(resp: httpx.Response) -> str:
    try:
        body = resp.json()
        if isinstance(body, dict):
            err = body.get("error", body)
            if isinstance(err, dict):
                msg = err.get("message") or err.get("code") or str(err)
            else:
                msg = str(err)
        else:
            msg = str(body)
    except Exception:
        msg = resp.text
    return str(msg)[:300]


def _post_json(
    url: str,
    api_key: str,
    payload: dict[str, Any],
    timeout: float,
    max_retries: int,
) -> dict[str, Any]:
    headers = {
        "Authorization": f"Bearer {api_key}",
        "Content-Type": "application/json",
    }
    last_exc: Exception | None = None
    for attempt in range(max_retries + 1):
        try:
            with httpx.Client(timeout=timeout) as client:
                resp = client.post(url, headers=headers, json=payload)
            if resp.status_code == 429 or resp.status_code >= 500:
                last_exc = ProviderError(
                    resp.status_code, f"Upstream error {resp.status_code}: {_safe_error(resp)}"
                )
                if attempt < max_retries:
                    time.sleep(min(2.0, 0.4 * (attempt + 1)))
                    continue
                raise last_exc
            if resp.status_code >= 400:
                raise ProviderError(
                    resp.status_code, f"Upstream error {resp.status_code}: {_safe_error(resp)}"
                )
            return resp.json()
        except ProviderError:
            raise
        except httpx.HTTPError as exc:
            last_exc = ProviderError(502, f"Could not reach provider: {type(exc).__name__}")
            if attempt < max_retries:
                time.sleep(min(2.0, 0.4 * (attempt + 1)))
                continue
            raise last_exc from exc
    raise last_exc or ProviderError(502, "Provider request failed")


class OpenAICompatibleEmbeddings:
    def __init__(
        self,
        base_url: str,
        api_key: str,
        model: str,
        *,
        batch_size: int = 64,
        timeout: float = 60.0,
        max_retries: int = 1,
    ):
        self.url = _endpoint(base_url, "embeddings")
        self.api_key = api_key
        self.model = model
        self.batch_size = max(1, batch_size)
        self.timeout = timeout
        self.max_retries = max_retries

    def _embed_batch(self, batch: list[str]) -> list[list[float]]:
        payload = {"model": self.model, "input": batch}
        data = _post_json(self.url, self.api_key, payload, self.timeout, self.max_retries)
        items = data.get("data")
        if not isinstance(items, list) or len(items) != len(batch):
            raise ProviderError(502, "Embedding provider returned an unexpected response")
        items = sorted(items, key=lambda item: item.get("index", 0))
        vectors: list[list[float]] = []
        for item in items:
            vec = item.get("embedding")
            if not isinstance(vec, list) or not vec:
                raise ProviderError(502, "Embedding provider returned an empty vector")
            vectors.append([float(x) for x in vec])
        return vectors

    def embed_documents(self, texts: list[str]) -> list[list[float]]:
        if not texts:
            return []
        vectors: list[list[float]] = []
        for start in range(0, len(texts), self.batch_size):
            vectors.extend(self._embed_batch(texts[start : start + self.batch_size]))
        return vectors

    def embed_query(self, text: str) -> list[float]:
        return self.embed_documents([text])[0]
