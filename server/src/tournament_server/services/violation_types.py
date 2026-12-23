"""Violation types: the optional game-plugin hook and the shared helpers.

`violation_types()` is optional on a game plugin. It returns
`[{"key", "label"}]` entries, each with an optional `threshold` (1 to 20,
default 3). A missing function, an empty list or a malformed list all mean
"no game types".
"""

from __future__ import annotations

import logging
import re
from typing import Any

from sqlalchemy import select
from sqlalchemy.orm import Session

from tournament_server.models.violation import ViolationType
from tournament_server.plugin_registry.loader import LoadedPlugin

logger = logging.getLogger(__name__)

KEY_RE = re.compile(r"^[a-z0-9_]+$")
MAX_LABEL_LENGTH = 60
MIN_THRESHOLD = 1
MAX_THRESHOLD = 20
DEFAULT_THRESHOLD = 3
GAME_CREATOR = "Game"
_REQUIRED_KEYS = {"key", "label"}
_ALLOWED_KEYS = _REQUIRED_KEYS | {"threshold"}


def normalize_label(label: str) -> str:
    return label.strip().casefold()


def types_problem(value: Any) -> str | None:
    """Why `value` is not a valid type list, or None when it is valid (an
    empty list is valid)."""
    if not isinstance(value, list):
        return "must return a list"
    keys: set[str] = set()
    labels: set[str] = set()
    for item in value:
        if not isinstance(item, dict) or not _REQUIRED_KEYS <= set(item) or set(item) - _ALLOWED_KEYS:
            return "each entry must be a dict with 'key', 'label' and an optional 'threshold'"
        key, label = item["key"], item["label"]
        if not isinstance(key, str) or not KEY_RE.match(key):
            return f"type key {key!r} must match ^[a-z0-9_]+$"
        if key in keys:
            return f"duplicate type key {key!r}"
        keys.add(key)
        if not isinstance(label, str) or not label.strip() or len(label.strip()) > MAX_LABEL_LENGTH:
            return f"type {key!r} needs a label of 1 to {MAX_LABEL_LENGTH} characters"
        if normalize_label(label) in labels:
            return f"duplicate type label {label!r}"
        labels.add(normalize_label(label))
        threshold = item.get("threshold", DEFAULT_THRESHOLD)
        if (
            isinstance(threshold, bool)
            or not isinstance(threshold, int)
            or not MIN_THRESHOLD <= threshold <= MAX_THRESHOLD
        ):
            return f"type {key!r} threshold must be an integer from {MIN_THRESHOLD} to {MAX_THRESHOLD}"
    return None


def game_types(plugin: LoadedPlugin | None) -> list[dict[str, Any]] | None:
    """The game's types as `[{"key", "label", "threshold"}]` (threshold
    filled in), or None when there is no plugin, no function or a malformed
    list (logged)."""
    if plugin is None:
        return None
    function = getattr(plugin.module, "violation_types", None)
    if not callable(function):
        return None
    try:
        items = function()
    except Exception:
        logger.warning("plugin %s: violation_types() raised; ignoring it", plugin.name, exc_info=True)
        return None
    problem = types_problem(items)
    if problem is not None:
        logger.warning("plugin %s: violation_types() ignored: %s", plugin.name, problem)
        return None
    return [
        {
            "key": item["key"],
            "label": item["label"].strip(),
            "threshold": item.get("threshold", DEFAULT_THRESHOLD),
        }
        for item in items
    ]


def ensure_game_types(db: Session, plugin: LoadedPlugin | None) -> None:
    """Adds the game's types that are missing (matched by game key). A game
    type whose label matches an active type with no game key adopts that row
    (its id, label and threshold stay); one whose label matches an active
    type of another game key is skipped with a warning. The caller commits."""
    types = game_types(plugin)
    if not types:
        return
    have = set(db.execute(select(ViolationType.game_key).where(ViolationType.game_key.is_not(None))).scalars())
    for item in types:
        if item["key"] in have:
            continue
        match = find_active_by_label(db, item["label"])
        if match is not None and match.game_key is None:
            match.game_key = item["key"]
            match.source = "game"
            continue
        if match is not None:
            logger.warning(
                "plugin %s: violation type %r skipped: its label is already used by game type %r",
                plugin.name,
                item["key"],
                match.game_key,
            )
            continue
        db.add(
            ViolationType(
                label=item["label"],
                threshold=item["threshold"],
                source="game",
                game_key=item["key"],
                created_by=GAME_CREATOR,
            )
        )
        db.flush()
    db.flush()


def find_active_by_label(db: Session, label: str) -> ViolationType | None:
    """The un-archived type whose label matches (ignoring case and edge
    spaces), or None."""
    wanted = normalize_label(label)
    rows = db.execute(select(ViolationType).where(ViolationType.archived_at.is_(None))).scalars()
    return next((row for row in rows if normalize_label(row.label) == wanted), None)
