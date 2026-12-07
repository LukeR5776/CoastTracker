"""Tiny async TTL cache with stale-on-error and fallback support."""
from __future__ import annotations

import asyncio
import logging
import time
from dataclasses import dataclass
from typing import Any, Awaitable, Callable

log = logging.getLogger(__name__)


@dataclass
class CacheEntry:
    value: Any
    stored_at: float
    ttl: float

    @property
    def fresh(self) -> bool:
        return (time.monotonic() - self.stored_at) < self.ttl


class TTLCache:
    """Caches the result of async fetchers by key.

    * Fresh entries are served directly.
    * Concurrent misses for one key share a single upstream request (per-key lock).
    * If the fetch fails, the last good value is served (marked ``source="stale"``);
      if there is none, ``fallback()`` is served. Either is retried after ``fallback_ttl``.
    """

    def __init__(self, ttl_seconds: float) -> None:
        self.ttl = ttl_seconds
        self._entries: dict[str, CacheEntry] = {}
        self._locks: dict[str, asyncio.Lock] = {}

    def _lock(self, key: str) -> asyncio.Lock:
        if key not in self._locks:
            self._locks[key] = asyncio.Lock()
        return self._locks[key]

    async def get_or_fetch(
        self,
        key: str,
        fetch: Callable[[], Awaitable[Any]],
        fallback: Callable[[], Any],
        fallback_ttl: float = 60.0,
    ) -> Any:
        entry = self._entries.get(key)
        if entry and entry.fresh:
            return entry.value
        async with self._lock(key):
            entry = self._entries.get(key)
            if entry and entry.fresh:
                return entry.value
            try:
                value = await fetch()
            except Exception as exc:  # network, HTTP, parsing: every failure degrades gracefully
                log.warning("Upstream fetch for %r failed: %s", key, exc)
                if entry is not None and isinstance(entry.value, dict) and entry.value.get("source") != "mock":
                    value = {**entry.value, "source": "stale"}
                else:
                    value = fallback()
                self._entries[key] = CacheEntry(value, time.monotonic(), fallback_ttl)
                return value
            self._entries[key] = CacheEntry(value, time.monotonic(), self.ttl)
            return value

    def clear(self) -> None:
        self._entries.clear()
