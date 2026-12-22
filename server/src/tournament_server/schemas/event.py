from __future__ import annotations

import datetime as dt
from typing import Literal

from pydantic import BaseModel, ConfigDict, Field


class CopyFrom(BaseModel):
    """A previous event file to start the new event from."""

    source_id: str
    admin_password: str = Field(min_length=1)
    start_date: dt.date | None = None
    copy_teams: bool = False
    copy_devices: bool = True


class EventCreate(BaseModel):
    name: str
    password: str = Field(min_length=1)
    copy_from: CopyFrom | None = None


class CopySourceRead(BaseModel):
    id: str
    filename: str
    event_name: str | None
    start_date: dt.date | None
    modified_at: str


class EventRename(BaseModel):
    name: str


class EventRead(BaseModel):
    model_config = ConfigDict(from_attributes=True)

    id: int
    name: str
    active_session_id: int | None
    game_plugin_name: str | None
    game_plugin_locked: bool = False
    created_at: dt.datetime


class ActiveSessionUpdate(BaseModel):
    session_id: int


class GamePluginSelect(BaseModel):
    name: str


class MomentRead(BaseModel):
    key: str
    label: str
    period: Literal["autonomous", "driver"]
    at_remaining: int
    until_remaining: int | None = None


class AutonomousRead(BaseModel):
    winner_field: str | None = None
    win_point_field: str | None = None


class MatchFormatRead(BaseModel):
    round_types: list[str]
    teams_per_alliance: int
    alliance_count: int
    match_duration_seconds: int
    default_cycle_time_seconds: int | None = None
    game_model: str
    # Fixed by the plugin: "single_elimination" or "score_chase".
    finals_format: str
    # The plugin's default; the admin may switch a head-to-head game's finals.
    alliance_selection: str
    autonomous_seconds: int
    driver_seconds: int
    # Which scoresheet fields hold the autonomous winner and win point, or
    # None when the game declares neither.
    autonomous: AutonomousRead | None = None
    moments: list[MomentRead] = []


class WouldReset(BaseModel):
    skills_enabled: bool
    session_attempt_overrides: int
    ranking_settings: bool
    # A customised checklist (in force or stored while inspection is off).
    inspection_checklist: bool


class AwardNeedingAttention(BaseModel):
    award_id: int
    session_id: int
    session_label: str
    name: str
    reason: str  # "unavailable" | "unknown_skills_type"


class GamePluginChangePreview(BaseModel):
    would_reset: WouldReset
    awards_needing_attention: list[AwardNeedingAttention]
