"""OpenAI-compatible chat completions client.

Provider, key and model all come from configuration; nothing is hardcoded.
"""
from __future__ import annotations

import json
import time
from collections.abc import Generator
from dataclasses import dataclass
from typing import Any

import httpx

from .embeddings import ProviderError, _endpoint, _post_json, _safe_error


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
        data = _post_json(self.url, self.api_key, self._payload(messages), self.timeout, self.max_retries)
        return self._completed(data)

    def _payload(self, messages: list[dict[str, str]]) -> dict[str, Any]:
        return {
            "model": self.model,
            "messages": messages,
            "temperature": self.temperature,
            "max_tokens": self.max_tokens,
        }

    def _completed(self, data: dict[str, Any]) -> LLMResult:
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

    def stream(self, messages: list[dict[str, str]]) -> Generator[str, None, LLMResult]:
        headers = {"Authorization": f"Bearer {self.api_key}", "Accept": "text/event-stream"}
        payload = {**self._payload(messages), "stream": True}
        for attempt in range(self.max_retries + 1):
            pieces: list[str] = []
            try:
                with httpx.stream("POST", self.url, headers=headers, json=payload, timeout=self.timeout) as response:
                    if response.is_error:
                        response.read()
                        raise ProviderError(response.status_code, f"Upstream error {response.status_code}: {_safe_error(response)}")
                    if "application/json" in response.headers.get("content-type", ""):
                        response.read()
                        return self._completed(response.json())

                    model, usage, finished = self.model, None, False
                    lines: list[str] = []
                    for line in response.iter_lines():
                        if line.startswith("data:"):
                            lines.append(line[5:].lstrip(" "))
                        elif not line and lines:
                            data = "\n".join(lines)
                            lines.clear()
                            if data == "[DONE]":
                                finished = True
                                break
                            event = json.loads(data)
                            if event.get("error"):
                                raise ProviderError(502, "The LLM provider reported a streaming error")
                            model = event.get("model") or model
                            if isinstance(event.get("usage"), dict):
                                usage = event["usage"]
                            for choice in (event.get("choices") or [])[:1]:
                                finished = finished or bool(choice.get("finish_reason"))
                                delta = (choice.get("delta") or {}).get("content")
                                if isinstance(delta, str) and delta:
                                    pieces.append(delta)
                                    yield delta
                    if not finished:
                        raise ProviderError(502, "The LLM provider closed the stream before finishing")
                    return LLMResult("".join(pieces).strip(), model, usage)
            except (ValueError, AttributeError, TypeError) as exc:
                raise ProviderError(502, "LLM provider returned an unexpected stream") from exc
            except (ProviderError, httpx.HTTPError) as exc:
                transient = not isinstance(exc, ProviderError) or exc.status_code == 429 or exc.status_code >= 500
                if transient and not pieces and attempt < self.max_retries:
                    time.sleep(min(2.0, 0.4 * (attempt + 1)))
                    continue
                if isinstance(exc, ProviderError):
                    raise
                raise ProviderError(502, f"Could not reach LLM provider: {type(exc).__name__}") from exc
        raise ProviderError(502, "LLM provider request failed")
