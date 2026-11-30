from __future__ import annotations

import datetime as dt

from sqlalchemy import Float, ForeignKey, Integer, String, false
from sqlalchemy.orm import Mapped, mapped_column

from tournament_server.db import Base, UTCDateTime


class Match(Base):
    __tablename__ = "matches"

    id: Mapped[int] = mapped_column(primary_key=True)
    session_id: Mapped[int] = mapped_column(ForeignKey("sessions.id"))
    division_id: Mapped[int | None] = mapped_column(
        ForeignKey("divisions.id"), default=None
    )
    round_type: Mapped[str] = mapped_column(String(20))
    match_number: Mapped[int] = mapped_column(Integer)
    field_id: Mapped[int | None] = mapped_column(ForeignKey("fields.id"), default=None)
    time_slot: Mapped[int | None] = mapped_column(Integer, default=None)
    schedule_generation_id: Mapped[int | None] = mapped_column(
        ForeignKey("schedule_generations.id"), default=None
    )
    finals_bracket_id: Mapped[int | None] = mapped_column(
        ForeignKey("finals_brackets.id"), default=None
    )
    bracket_alliance_id: Mapped[int | None] = mapped_column(
        ForeignKey("bracket_alliances.id"), default=None
    )
    bracket_matchup_id: Mapped[int | None] = mapped_column(
        ForeignKey("bracket_matchups.id"), default=None
    )
    scheduled_time: Mapped[dt.datetime | None] = mapped_column(
        UTCDateTime, default=None
    )
    status: Mapped[str] = mapped_column(String(20), default="scheduled")
    phase: Mapped[str] = mapped_column(String(20), default="not_started")
    phase_deadline: Mapped[dt.datetime | None] = mapped_column(
        UTCDateTime, default=None
    )
    paused: Mapped[bool] = mapped_column(default=False)
    # True only when the operator stopped the match with End; a match that
    # ran out on its own stays False.
    ended_early: Mapped[bool] = mapped_column(default=False, server_default=false())
    remaining_seconds_at_pause: Mapped[float | None] = mapped_column(
        Float, default=None
    )
    # Whole seconds left on the period clock when the operator ended the match
    # early (null otherwise, and when no period clock was running).
    remaining_seconds_at_end: Mapped[int | None] = mapped_column(Integer, default=None)
    # The same whole seconds, kept when the match's scores are submitted so a
    # tie-break can still use them after the timer is reset (null when the
    # clock ran out or no period clock was running).
    seconds_left_at_finish: Mapped[int | None] = mapped_column(Integer, default=None)
