"""The inspection checklist a game plugin can offer (robot inspections spec).

`inspection_checklist()` is optional on a game plugin. It returns
`[{"key", "text"}]`: the items a robot is checked against. An empty list, a
missing function, or a malformed list all mean "no game list".
"""

from __future__ import annotations

import logging
import re
from typing import Any

from tournament_server.plugin_registry.loader import LoadedPlugin

logger = logging.getLogger(__name__)

KEY_RE = re.compile(r"^[A-Za-z0-9_-]+$")
MAX_TEXT_LENGTH = 200
_ITEM_KEYS = {"key", "text"}


def checklist_problem(items: Any) -> str | None:
    """Why `items` is not a valid checklist, or None when it is valid (an
    empty list is valid)."""
    if not isinstance(items, list):
        return "must return a list"
    seen: set[str] = set()
    for item in items:
        if not isinstance(item, dict) or set(item) != _ITEM_KEYS:
            return "each item must be a dict with exactly 'key' and 'text'"
        key, text = item["key"], item["text"]
        if not isinstance(key, str) or not KEY_RE.match(key):
            return f"item key {key!r} must match ^[A-Za-z0-9_-]+$"
        if key in seen:
            return f"duplicate item key {key!r}"
        seen.add(key)
        if not isinstance(text, str) or not text.strip() or len(text) > MAX_TEXT_LENGTH:
            return f"item {key!r} needs text of 1 to {MAX_TEXT_LENGTH} characters"
    return None


def game_checklist(plugin: LoadedPlugin | None) -> list[dict[str, str]] | None:
    """The game's checklist as `[{"key", "text"}]`, or None when there is no
    plugin, no function, an empty list, or a malformed one (logged)."""
    if plugin is None:
        return None
    function = getattr(plugin.module, "inspection_checklist", None)
    if not callable(function):
        return None
    try:
        items = function()
    except Exception:
        logger.warning("plugin %s: inspection_checklist() raised; ignoring it", plugin.name, exc_info=True)
        return None
    problem = checklist_problem(items)
    if problem is not None:
        logger.warning("plugin %s: inspection_checklist() ignored: %s", plugin.name, problem)
        return None
    if not items:
        return None
    return [{"key": item["key"], "text": item["text"]} for item in items]
