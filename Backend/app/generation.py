"""Grounded prompt construction with numbered citations."""
from __future__ import annotations

from typing import Any

from .schemas import ChatTurn

NO_ANSWER = (
    "I couldn't find relevant content in the uploaded document to answer this question."
)

SYSTEM_PROMPT = (
    "You are a precise policy document assistant. Answer ONLY using the provided "
    "numbered sources. Cite every claim with its source number in square brackets, "
    "for example [1] or [2][3]. If the sources do not contain the answer, say that "
    "the uploaded document does not contain that information. Do not use outside "
    "knowledge. Keep the answer concise and faithful to the document.\n\n"
    "Sources:\n{context}"
)


def build_context(
    selected: list[dict[str, Any]], max_chars: int
) -> tuple[str, list[dict[str, Any]]]:
    """Build numbered source context within a character budget.

    Returns (context_text, included_chunks) where numbering is sequential over
    included chunks (1-based) and matches the returned order.
    """
    blocks: list[str] = []
    included: list[dict[str, Any]] = []
    used = 0
    for chunk in selected:
        idx = len(included) + 1
        header = f"[{idx}] source={chunk.get('source', '')} page={chunk.get('page', 0)}\n"
        body = str(chunk.get("text", "")).strip()
        remaining = max_chars - used
        if remaining <= len(header) + 20:
            break
        allowance = remaining - len(header)
        if len(body) > allowance:
            body = body[: max(0, allowance - 1)].rstrip() + "…"
        block = header + body
        blocks.append(block)
        included.append(chunk)
        used += len(block) + 2
        if len(body) < len(str(chunk.get("text", "")).strip()):
            # Budget exhausted mid-chunk; stop adding more.
            break
    return "\n\n".join(blocks), included


def build_messages(
    question: str,
    context_text: str,
    history: list[ChatTurn] | None = None,
    history_turns: int = 4,
) -> list[dict[str, str]]:
    messages: list[dict[str, str]] = [
        {"role": "system", "content": SYSTEM_PROMPT.replace("{context}", context_text)}
    ]
    if history and history_turns > 0:
        recent = history[-(history_turns * 2) :]
        for turn in recent:
            messages.append({"role": turn.role, "content": turn.content})
    messages.append({"role": "user", "content": question})
    return messages


def build_citations(included: list[dict[str, Any]], quote_chars: int = 280) -> list[dict[str, Any]]:
    citations: list[dict[str, Any]] = []
    for i, chunk in enumerate(included, start=1):
        text = str(chunk.get("text", "")).strip()
        quote = text if len(text) <= quote_chars else text[:quote_chars].rstrip() + "…"
        citations.append(
            {
                "index": i,
                "chunk_id": str(chunk.get("chunk_id", "")),
                "source": str(chunk.get("source", "")),
                "page": int(chunk.get("page", 0) or 0),
                "quote": quote,
            }
        )
    return citations
