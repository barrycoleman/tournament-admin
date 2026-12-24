from __future__ import annotations

import datetime as dt
from typing import Literal

from pydantic import BaseModel, ConfigDict, Field, field_validator

from tournament_server.services.violation_types import MAX_LABEL_LENGTH, MAX_THRESHOLD, MIN_THRESHOLD


def _clean_label(value: str | None) -> str | None:
    if value is None:
        return None
    value = value.strip()
    if not value or len(value) > MAX_LABEL_LENGTH:
        raise ValueError(f"label must be 1 to {MAX_LABEL_LENGTH} characters")
    return value


class ViolationTypeRead(BaseModel):
    id: int
    label: str
    threshold: int
    source: str
    archived: bool
    use_count: int = 0


class ViolationTypeCreate(BaseModel):
    model_config = ConfigDict(extra="forbid")

    label: str
    threshold: int = Field(default=3, ge=MIN_THRESHOLD, le=MAX_THRESHOLD)

    _label = field_validator("label")(_clean_label)


class ViolationTypeUpdate(BaseModel):
    model_config = ConfigDict(extra="forbid")

    label: str | None = None
    threshold: int | None = Field(default=None, ge=MIN_THRESHOLD, le=MAX_THRESHOLD)
    archived: bool | None = None

    _label = field_validator("label")(_clean_label)


LEVELS = ("minor", "major", "yellow_card")
MAX_VIOLATION_NOTE = 500
MAX_TEAM_NOTE = 1000


def _clean_violation_note(value: str | None) -> str | None:
    if value is None:
        return None
    value = value.strip()
    if len(value) > MAX_VIOLATION_NOTE:
        raise ValueError(f"note must be at most {MAX_VIOLATION_NOTE} characters")
    return value or None


def _clean_team_note(value: str | None) -> str | None:
    if value is None:
        return None
    value = value.strip()
    if not value or len(value) > MAX_TEAM_NOTE:
        raise ValueError(f"text must be 1 to {MAX_TEAM_NOTE} characters")
    return value


class ViolationRead(BaseModel):
    id: int
    team_id: int
    level: str
    type_id: int | None
    type_label: str | None
    match_id: int | None
    session_id: int | None
    note: str | None
    recorded_by: str
    recorded_at: dt.datetime
    can_edit: bool


class EscalationRead(BaseModel):
    type_id: int
    type_label: str
    count: int
    threshold: int


class ViolationRecorded(BaseModel):
    violation: ViolationRead
    escalation: EscalationRead | None


class ViolationCreate(BaseModel):
    model_config = ConfigDict(extra="forbid")

    team_id: int
    level: Literal["minor", "major", "yellow_card"]
    type_id: int | None = None
    match_id: int | None = None
    note: str | None = None
    escalated_from_count: int | None = Field(default=None, ge=1)

    _note = field_validator("note")(_clean_violation_note)


class ViolationUpdate(BaseModel):
    model_config = ConfigDict(extra="forbid")

    level: Literal["minor", "major", "yellow_card"] | None = None
    type_id: int | None = None
    note: str | None = None

    _note = field_validator("note")(_clean_violation_note)


class TeamNoteRead(BaseModel):
    id: int
    team_id: int
    match_id: int | None
    text: str
    recorded_by: str
    recorded_at: dt.datetime
    updated_at: dt.datetime
    can_edit: bool


class TeamNoteCreate(BaseModel):
    model_config = ConfigDict(extra="forbid")

    text: str
    match_id: int | None = None

    _text = field_validator("text")(_clean_team_note)


class TeamNoteUpdate(BaseModel):
    model_config = ConfigDict(extra="forbid")

    text: str

    _text = field_validator("text")(_clean_team_note)


class MinorSummary(BaseModel):
    type_id: int
    label: str
    count: int
    total: int
    threshold: int


class MajorSummary(BaseModel):
    type_id: int
    label: str
    count: int


class TeamSummary(BaseModel):
    team_id: int
    minors: list[MinorSummary]
    majors: list[MajorSummary]
    yellow_cards: int
    latest_note: TeamNoteRead | None
    note_count: int


class MatchSummaryTeam(BaseModel):
    alliance_id: int
    team_id: int
    summary: TeamSummary


class MatchViolationsSummary(BaseModel):
    match_id: int
    teams: list[MatchSummaryTeam]


class TeamTotals(BaseModel):
    team_id: int
    yellow_cards: int
    majors: int
    minors: int
    current_minors: int
    at_limit: bool = False
