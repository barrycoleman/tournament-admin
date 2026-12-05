"""Robot inspections: the event's checklist settings (game list, customised
copy, or off)."""
from __future__ import annotations

import secrets
from typing import Literal

from sqlalchemy.orm import Session

from tournament_server.models.event import Event
from tournament_server.plugin_registry.loader import LoadedPlugin
from tournament_server.services.inspection_checklist import KEY_RE, MAX_TEXT_LENGTH, game_checklist

MAX_ITEMS = 100

Mode = Literal["game", "custom", "off"]


class InspectionRefused(Exception):
    def __init__(self, status: int, detail: str) -> None:
        super().__init__(detail)
        self.status = status
        self.detail = detail


def effective_mode(event: Event, plugin: LoadedPlugin | None) -> Mode:
    has_game_list = game_checklist(plugin) is not None
    stored = event.inspection_mode
    if stored is None:
        return "game" if has_game_list else "off"
    if stored == "game" and not has_game_list:
        return "off"
    return stored  # type: ignore[return-value]


def effective_items(event: Event, plugin: LoadedPlugin | None) -> list[dict[str, str]]:
    mode = effective_mode(event, plugin)
    if mode == "game":
        return game_checklist(plugin) or []
    if mode == "custom":
        return [{"key": item["key"], "text": item["text"]} for item in event.inspection_items or []]
    return []


def is_enabled(event: Event, plugin: LoadedPlugin | None) -> bool:
    return effective_mode(event, plugin) != "off"


def _new_key(taken: set[str]) -> str:
    while True:
        key = secrets.token_hex(4)
        if key not in taken:
            return key


def _clean_items(items: list[dict]) -> list[dict[str, str]]:
    if not items:
        raise InspectionRefused(422, "Add at least one item.")
    if len(items) > MAX_ITEMS:
        raise InspectionRefused(422, f"A checklist can have at most {MAX_ITEMS} items.")
    taken: set[str] = set()
    for item in items:
        key = item.get("key")
        if key is not None:
            if not KEY_RE.match(key):
                raise InspectionRefused(422, f"Item key {key!r} may only use letters, digits, '-' and '_'.")
            if key in taken:
                raise InspectionRefused(422, f"Duplicate item key {key!r}.")
            taken.add(key)
    cleaned = []
    for item in items:
        text = item["text"].strip()
        if not text or len(text) > MAX_TEXT_LENGTH:
            raise InspectionRefused(422, f"Each item needs text of 1 to {MAX_TEXT_LENGTH} characters.")
        key = item.get("key")
        if key is None:
            key = _new_key(taken)
            taken.add(key)
        cleaned.append({"key": key, "text": text})
    return cleaned


def update_settings(
    db: Session,
    event: Event,
    plugin: LoadedPlugin | None,
    mode: Mode,
    items: list[dict] | None,
    reset: bool,
) -> None:
    """Applies a settings change; the caller commits."""
    game_list = game_checklist(plugin)
    if mode == "game" and game_list is None:
        raise InspectionRefused(422, "This game has no inspection checklist.")
    if mode == "custom":
        if items is not None:
            stored = _clean_items(items)
        elif (reset or not event.inspection_items) and game_list is not None:
            stored = [dict(item) for item in game_list]
        else:
            stored = _clean_items(list(event.inspection_items or []))
        event.inspection_items = stored
    event.inspection_mode = mode
