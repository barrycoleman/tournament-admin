from __future__ import annotations

import datetime as dt

from sqlalchemy import JSON, Integer, String
from sqlalchemy.orm import Mapped, mapped_column

from tournament_server.db import Base, UTCDateTime, utc_now


class Event(Base):
    __tablename__ = "events"

    id: Mapped[int] = mapped_column(primary_key=True)
    name: Mapped[str] = mapped_column(String(200))
    active_session_id: Mapped[int | None] = mapped_column(
        Integer, default=None
    )
    game_plugin_name: Mapped[str | None] = mapped_column(String(200), default=None)
    # Robot inspections: None follows the game's list, else "game", "custom" or "off".
    inspection_mode: Mapped[str | None] = mapped_column(String(10), default=None)
    # The organiser's own checklist, [{key, text}]; kept while the mode is not "custom".
    inspection_items: Mapped[list | None] = mapped_column(JSON, default=None)
    device_idle_minutes: Mapped[int] = mapped_column(Integer, default=240)
    created_at: Mapped[dt.datetime] = mapped_column(
        UTCDateTime, default=utc_now
    )
