"""Bounded in-memory trace store for explainability lookups."""
from __future__ import annotations

import threading
from collections import OrderedDict
from typing import Any, Optional


class TraceStore:
    def __init__(self, max_items: int = 200):
        self._max = max(1, max_items)
        self._items: "OrderedDict[str, dict[str, Any]]" = OrderedDict()
        self._lock = threading.Lock()

    def put(self, trace_id: str, payload: dict[str, Any]) -> None:
        with self._lock:
            self._items[trace_id] = payload
            self._items.move_to_end(trace_id)
            while len(self._items) > self._max:
                self._items.popitem(last=False)

    def get(self, trace_id: str) -> Optional[dict[str, Any]]:
        with self._lock:
            return self._items.get(trace_id)
