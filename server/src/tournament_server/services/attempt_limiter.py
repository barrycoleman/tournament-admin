"""Slows down repeated wrong passwords without ever locking anyone out.

Each key (a client address and what it is trying, see `attempt_key`) gets
FREE_TRIES wrong tries; after that each further miss means a wait,
doubling from FIRST_WAIT_SECONDS up to MAX_WAIT_SECONDS. A correct password
clears the key. Held in memory only, so a server restart clears every
count. See docs/superpowers/specs/2026-12-22-password-attempts-design.md.
"""

from __future__ import annotations

import math
import threading
import time
from collections.abc import Callable
from dataclasses import dataclass

from starlette.requests import Request

FREE_TRIES = 5
FIRST_WAIT_SECONDS = 30
MAX_WAIT_SECONDS = 300
# A key whose last miss is older than this is forgotten, which keeps
# memory bounded; such a key simply starts again from zero.
FORGET_AFTER_SECONDS = 3600


class TooManyAttempts(Exception):
    def __init__(self, retry_after: int) -> None:
        super().__init__(f"Too many tries. Try again in {retry_after} seconds.")
        self.retry_after = retry_after


@dataclass
class _Entry:
    failures: int
    last_failure_at: float


def wait_after(failures: int) -> int:
    """Seconds to wait after the `failures`-th miss."""
    if failures < FREE_TRIES:
        return 0
    return min(FIRST_WAIT_SECONDS * 2 ** (failures - FREE_TRIES), MAX_WAIT_SECONDS)


class AttemptLimiter:
    def __init__(self, clock: Callable[[], float] = time.monotonic) -> None:
        self._clock = clock
        self._entries: dict[str, _Entry] = {}
        self._lock = threading.Lock()

    def wait_seconds(self, key: str) -> int:
        with self._lock:
            entry = self._entries.get(key)
            if entry is None:
                return 0
            remaining = entry.last_failure_at + wait_after(entry.failures) - self._clock()
        return math.ceil(remaining) if remaining > 0 else 0

    def admit(self, key: str) -> "_Entry | None":
        """Lets one try through, or raises TooManyAttempts during a wait.

        The try is counted as a miss right here, under the same lock as the
        wait check, so tries sent all at once can't slip past the limit
        before any of them is recorded. The caller then calls
        record_success (the password was right) or release (the request
        failed before any password was checked); otherwise the miss stands.
        Returns the key's state before this try, which release needs.
        """
        now = self._clock()
        with self._lock:
            self._prune(now)
            entry = self._entries.get(key)
            if entry is not None:
                remaining = entry.last_failure_at + wait_after(entry.failures) - now
                if remaining > 0:
                    raise TooManyAttempts(math.ceil(remaining))
            if entry is None:
                self._entries[key] = _Entry(failures=1, last_failure_at=now)
                return None
            previous = _Entry(failures=entry.failures, last_failure_at=entry.last_failure_at)
            entry.failures += 1
            entry.last_failure_at = now
            return previous

    def release(self, key: str, previous: "_Entry | None") -> None:
        """Gives back a try that never reached a password check, restoring
        the state `admit` returned, so it starts no new wait."""
        with self._lock:
            if previous is None:
                self._entries.pop(key, None)
            else:
                self._entries[key] = _Entry(
                    failures=previous.failures, last_failure_at=previous.last_failure_at
                )

    def record_success(self, key: str) -> None:
        with self._lock:
            self._entries.pop(key, None)

    def _prune(self, now: float) -> None:
        stale = [k for k, e in self._entries.items() if now - e.last_failure_at > FORGET_AFTER_SECONDS]
        for key in stale:
            del self._entries[key]


def attempt_key(request: Request, target: str) -> str:
    host = request.client.host if request.client is not None else "unknown"
    return f"{host}|{target}"
