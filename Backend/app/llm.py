"""OpenAI-compatible chat completions client.

Provider, key and model all come from configuration; nothing is hardcoded.
"""
from __future__ import annotations

from dataclasses import dataclass
from typing import Any

from .embeddings import ProviderError, _endpoint, _post_json


@dataclass
class LLMResult:
    content: str
    model: str
    usage: dict[str, Any] | None


class OpenAICompatibleLLM:
    def __init__(
        self,
        base_url: str,
        api_key: str,
        model: str,
        *,
        temperature: float = 0.0,
        max_tokens: int = 1024,
        timeout: float = 60.0,
        max_retries: int = 1,
    ):
        self.url = _endpoint(base_url, "chat/completions")
        self.api_key = api_key
        self.model = model
        self.temperature = temperature
        self.max_tokens = max_tokens
        self.timeout = timeout
        self.max_retries = max_retries

    def chat(self, messages: list[dict[str, str]]) -> LLMResult:
        payload = {
            "model": self.model,
            "messages": messages,
            "temperature": self.temperature,
            "max_tokens": self.max_tokens,
        }
        data = _post_json(self.url, self.api_key, payload, self.timeout, self.max_retries)
        try:
            message = data["choices"][0]["message"]["content"]
        except (KeyError, IndexError, TypeError) as exc:
            raise ProviderError(502, "LLM provider returned an unexpected response") from exc
        if isinstance(message, list):
            # Some providers return content as a list of parts.
            content = "".join(
                str(part.get("text", "")) if isinstance(part, dict) else str(part)
                for part in message
            )
        else:
            content = str(message or "")
        usage = data.get("usage") if isinstance(data.get("usage"), dict) else None
        return LLMResult(content=content.strip(), model=str(data.get("model") or self.model), usage=usage)
