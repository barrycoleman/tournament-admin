from __future__ import annotations

import datetime as dt
from typing import Literal

from pydantic import BaseModel, ConfigDict, Field, field_validator


# The longest notes an inspector's save may send; field fail keeps within it too.
NOTES_MAX_LENGTH = 2000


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


InspectionStatus = Literal["not_started", "partial", "passed", "field_fail"]


class InspectionSummary(BaseModel):
    team_id: int
    status: InspectionStatus
    # Ticks on items still in the checklist.
    checked_count: int
    updated_at: dt.datetime | None
    updated_by: str | None


class InspectionTotals(BaseModel):
    checked_in: int
    passed: int
    partial: int
    not_started: int
    field_fail: int


class InspectionListRead(BaseModel):
    enabled: bool
    item_count: int
    teams: list[InspectionSummary]
    totals: InspectionTotals


class InspectionChangeRead(BaseModel):
    action: str
    status_after: InspectionStatus
    actor: str
    reason: str | None
    at: dt.datetime


class InspectionDetailRead(BaseModel):
    team_id: int
    status: InspectionStatus
    # Ticks on items still in the checklist, in checklist order.
    checked_keys: list[str]
    notes: str
    updated_at: dt.datetime | None
    updated_by: str | None
    # Newest first.
    history: list[InspectionChangeRead]


class InspectionSave(BaseModel):
    model_config = ConfigDict(extra="forbid")

    action: Literal["partial", "complete", "cancel"]
    checked_keys: list[str]
    notes: str = Field(max_length=NOTES_MAX_LENGTH)


class FieldFailBody(BaseModel):
    model_config = ConfigDict(extra="forbid")

    reason: str = Field(min_length=1, max_length=200)

    @field_validator("reason", mode="before")
    @classmethod
    def _strip(cls, value: object) -> object:
        return value.strip() if isinstance(value, str) else value
