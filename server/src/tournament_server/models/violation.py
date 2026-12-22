from __future__ import annotations

import datetime as dt

from sqlalchemy import ForeignKey, Integer, String, Text
from sqlalchemy.orm import Mapped, mapped_column

from tournament_server.db import Base, UTCDateTime, utc_now


class ViolationType(Base):
    """A kind of rule violation referees can record (from the game plugin or custom)."""

    __tablename__ = "violation_types"

    id: Mapped[int] = mapped_column(primary_key=True)
    label: Mapped[str] = mapped_column(String(60))
    threshold: Mapped[int] = mapped_column(Integer, default=3)
    source: Mapped[str] = mapped_column(String(10))  # "game" or "custom"
    game_key: Mapped[str | None] = mapped_column(String(60), default=None)
    archived_at: Mapped[dt.datetime | None] = mapped_column(UTCDateTime, default=None)
    created_by: Mapped[str] = mapped_column(String(200), default="")
    created_at: Mapped[dt.datetime] = mapped_column(UTCDateTime, default=utc_now)


class Violation(Base):
    """One recorded violation: a minor, a major or a yellow card."""

    __tablename__ = "violations"

    id: Mapped[int] = mapped_column(primary_key=True)
    team_id: Mapped[int] = mapped_column(ForeignKey("teams.id"))
    level: Mapped[str] = mapped_column(String(12))  # minor, major, yellow_card
    type_id: Mapped[int | None] = mapped_column(ForeignKey("violation_types.id"), default=None)
    match_id: Mapped[int | None] = mapped_column(ForeignKey("matches.id"), default=None)
    session_id: Mapped[int | None] = mapped_column(ForeignKey("sessions.id"), default=None)
    note: Mapped[str | None] = mapped_column(Text, default=None)
    recorded_by: Mapped[str] = mapped_column(String(200), default="")
    recorded_by_device_id: Mapped[int | None] = mapped_column(Integer, default=None)
    recorded_at: Mapped[dt.datetime] = mapped_column(UTCDateTime, default=utc_now)
    escalated_from_count: Mapped[int | None] = mapped_column(Integer, default=None)


class TeamNote(Base):
    """A free-text note about a team, optionally tied to a match."""

    __tablename__ = "team_notes"

    id: Mapped[int] = mapped_column(primary_key=True)
    team_id: Mapped[int] = mapped_column(ForeignKey("teams.id"))
    match_id: Mapped[int | None] = mapped_column(ForeignKey("matches.id"), default=None)
    text: Mapped[str] = mapped_column(Text)
    recorded_by: Mapped[str] = mapped_column(String(200), default="")
    recorded_by_device_id: Mapped[int | None] = mapped_column(Integer, default=None)
    recorded_at: Mapped[dt.datetime] = mapped_column(UTCDateTime, default=utc_now)
    updated_at: Mapped[dt.datetime] = mapped_column(UTCDateTime, default=utc_now)
