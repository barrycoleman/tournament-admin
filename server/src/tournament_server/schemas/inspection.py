from __future__ import annotations

from typing import Literal

from pydantic import BaseModel, ConfigDict


class InspectionItem(BaseModel):
    key: str
    text: str


class InspectionItemIn(BaseModel):
    key: str | None = None
    text: str


class InspectionSettingsRead(BaseModel):
    mode: Literal["game", "custom", "off"]
    # The game's own list, or None when the game has none (or none is chosen).
    game_items: list[InspectionItem] | None
    # The list in force: empty when off.
    items: list[InspectionItem]


class InspectionSettingsUpdate(BaseModel):
    model_config = ConfigDict(extra="forbid")

    mode: Literal["game", "custom", "off"]
    items: list[InspectionItemIn] | None = None
    reset: bool = False
