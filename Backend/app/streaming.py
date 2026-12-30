"""SSE framing and a bounded bridge from synchronous document work."""
from __future__ import annotations

import asyncio
import json
from collections.abc import Callable, Generator
from typing import Any, TypeVar

import anyio
from fastapi.responses import StreamingResponse
from pydantic import BaseModel

Pipeline = Generator[tuple[str, dict[str, Any]], None, BaseModel]
T = TypeVar("T")


def finish(pipeline: Generator[tuple[str, dict[str, Any]], None, T]) -> T:
    try:
        while True:
            next(pipeline)
    except StopIteration as result:
        return result.value


def status(stage: str, **details: Any) -> tuple[str, dict[str, Any]]:
    return "status", {"stage": stage, **details}


def _frame(event: str, data: dict) -> str:
    return f"event: {event}\ndata: {json.dumps(data, ensure_ascii=False)}\n\n"


class PipelineResponse(StreamingResponse):
    def __init__(self, pipeline: Pipeline, error_detail: Callable, cleanup: Callable | None = None):
        self.pipeline = pipeline
        self.cleanup = cleanup

        def advance():
            try:
                return next(pipeline)
            except StopIteration as result:
                return "result", result.value.model_dump(mode="json")
            except Exception as exc:
                return "error", {"detail": error_detail(exc)}

        self.pending = None

        async def frames():
            while True:
                self.pending = asyncio.create_task(asyncio.to_thread(advance))
                while not (await asyncio.wait({self.pending}, timeout=10))[0]:
                    yield ": keepalive\n\n"
                event, payload = self.pending.result()
                self.pending = None
                yield _frame(event, payload)
                if event in {"result", "error"}:
                    break

        super().__init__(frames(), media_type="text/event-stream", headers={
            "Cache-Control": "no-cache, no-transform", "X-Accel-Buffering": "no",
        })

    async def __call__(self, scope, receive, send):
        try:
            await super().__call__(scope, receive, send)
        finally:
            with anyio.CancelScope(shield=True):
                try:
                    await self.body_iterator.aclose()
                    if self.pending:
                        await self.pending
                    await anyio.to_thread.run_sync(self.pipeline.close)
                finally:
                    if self.cleanup:
                        self.cleanup()
