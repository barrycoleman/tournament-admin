"""Pure rules for referee violations: counting minors and edit windows."""

from __future__ import annotations

import datetime as dt
from typing import NamedTuple

EDIT_WINDOW = dt.timedelta(minutes=10)


class Entry(NamedTuple):
    level: str
    type_id: int | None
    recorded_at: dt.datetime
    id: int


def count_since_major(entries: list[Entry], type_id: int) -> int:
    """Minors of `type_id` recorded after the team's latest major of that type.

    `entries` are one team's violations; ties on `recorded_at` go by `id`."""
    count = 0
    for entry in sorted(entries, key=lambda e: (e.recorded_at, e.id)):
        if entry.type_id != type_id:
            continue
        if entry.level == "major":
            count = 0
        elif entry.level == "minor":
            count += 1
    return count


def escalation_due(count: int, threshold: int) -> bool:
    return count >= threshold


def can_edit(
    *,
    is_admin: bool,
    caller_device_id: int | None,
    recorded_by_device_id: int | None,
    recorded_at: dt.datetime,
    now: dt.datetime,
) -> bool:
    """Admins edit anything; a device edits only its own entry, for ten minutes."""
    if is_admin:
        return True
    if caller_device_id is None or recorded_by_device_id is None:
        return False
    if caller_device_id != recorded_by_device_id:
        return False
    return now - recorded_at <= EDIT_WINDOW
