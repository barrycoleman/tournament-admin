"""Which scoring tablets have a match open, held in memory only.

A tablet re-announces itself while it shows a match; an entry that is not
refreshed within VIEWER_TTL_SECONDS is dropped when next read, so no
background task is needed and a crashed tablet frees the match by itself.
"""
from __future__ import annotations

import threading

VIEWER_TTL_SECONDS = 75
# Who hears match_viewers_changed.
VIEWERS_CHANGED_ROLES = ("admin", "scorer", "referee")


class MatchViewers:
    def __init__(self) -> None:
        self._lock = threading.Lock()
        # match id -> device id -> time of last announcement.
        self._seen: dict[int, dict[int, float]] = {}

    def _live(self, match_id: int, now: float) -> dict[int, float]:
        entries = self._seen.get(match_id, {})
        for device_id in [d for d, at in entries.items() if now - at >= VIEWER_TTL_SECONDS]:
            del entries[device_id]
        if not entries:
            self._seen.pop(match_id, None)
        return entries

    def touch(self, match_id: int, device_id: int, now: float) -> bool:
        """Records the device as viewing; True if it was not already a live viewer."""
        with self._lock:
            entries = self._live(match_id, now)
            changed = device_id not in entries
            self._seen.setdefault(match_id, entries)[device_id] = now
            return changed

    def leave(self, match_id: int, device_id: int) -> bool:
        with self._lock:
            entries = self._seen.get(match_id)
            if not entries or device_id not in entries:
                return False
            del entries[device_id]
            if not entries:
                del self._seen[match_id]
            return True

    def clear(self, match_id: int) -> bool:
        """Drops every viewer of the match; True if there were any (even expired ones)."""
        with self._lock:
            return self._seen.pop(match_id, None) is not None

    def viewers(self, match_id: int, now: float) -> list[int]:
        with self._lock:
            return sorted(self._live(match_id, now))
