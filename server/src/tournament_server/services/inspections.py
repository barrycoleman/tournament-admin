"""Robot inspections: the event's checklist settings (game list, customised
copy, or off), and each checked-in team's inspection record per session."""
from __future__ import annotations

import secrets
from typing import Literal

from sqlalchemy import select
from sqlalchemy.exc import IntegrityError
from sqlalchemy.orm import Session

from tournament_server.db import utc_now
from tournament_server.models.event import Event
from tournament_server.models.inspection import InspectionChange, InspectionRecord
from tournament_server.models.participation import SessionParticipation
from tournament_server.models.session import TournamentSession
from tournament_server.models.team import Team
from tournament_server.plugin_registry.loader import LoadedPlugin
from tournament_server.schemas.inspection import (
    NOTES_MAX_LENGTH,
    InspectionChangeRead,
    InspectionDetailRead,
    InspectionListRead,
    InspectionSummary,
    InspectionTotals,
)
from tournament_server.services.inspection_checklist import KEY_RE, MAX_TEXT_LENGTH, game_checklist
from tournament_server.services.skills_ranking import team_number_sort_key

MAX_ITEMS = 100

Mode = Literal["game", "custom", "off"]
Action = Literal["partial", "complete", "cancel"]

NOT_STARTED = "not_started"
PARTIAL = "partial"
PASSED = "passed"
FIELD_FAIL = "field_fail"
STATUSES = (NOT_STARTED, PARTIAL, PASSED, FIELD_FAIL)

NOT_INSPECTED = "This team hasn't passed inspection."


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


# --- Records ---------------------------------------------------------------


def _session_or_404(db: Session, event: Event, session_id: int) -> TournamentSession:
    session_obj = db.get(TournamentSession, session_id)
    if session_obj is None or session_obj.event_id != event.id:
        raise InspectionRefused(404, "Session not found")
    return session_obj


def _team_or_404(db: Session, event: Event, team_id: int) -> Team:
    team = db.get(Team, team_id)
    if team is None or team.event_id != event.id:
        raise InspectionRefused(404, "Team not found")
    return team


def _record(db: Session, session_id: int, team_id: int) -> InspectionRecord | None:
    return db.execute(
        select(InspectionRecord).where(
            InspectionRecord.session_id == session_id, InspectionRecord.team_id == team_id
        )
    ).scalars().first()


def _is_checked_in(db: Session, session_id: int, team_id: int) -> bool:
    return db.execute(
        select(SessionParticipation.id).where(
            SessionParticipation.session_id == session_id,
            SessionParticipation.team_id == team_id,
            SessionParticipation.checked_in.is_(True),
        )
    ).first() is not None


def _current_ticks(stored: list[str], current_keys: list[str]) -> list[str]:
    """The ticks still on the checklist, de-duplicated, in checklist order."""
    ticked = set(stored)
    return [key for key in current_keys if key in ticked]


def status_of(db: Session, session_id: int, team_id: int) -> str:
    record = _record(db, session_id, team_id)
    return NOT_STARTED if record is None else record.status


def list_for_session(
    db: Session, event: Event, plugin: LoadedPlugin | None, session_id: int
) -> InspectionListRead:
    """Every team checked in for the session, by team number, with totals."""
    _session_or_404(db, event, session_id)
    current_keys = [item["key"] for item in effective_items(event, plugin)]
    teams = db.execute(
        select(Team)
        .join(SessionParticipation, SessionParticipation.team_id == Team.id)
        .where(SessionParticipation.session_id == session_id, SessionParticipation.checked_in.is_(True))
    ).scalars().all()
    records = {
        record.team_id: record
        for record in db.execute(
            select(InspectionRecord).where(InspectionRecord.session_id == session_id)
        ).scalars().all()
    }
    summaries = []
    for team in sorted(teams, key=lambda t: team_number_sort_key(t.number)):
        record = records.get(team.id)
        if record is None:
            summaries.append(InspectionSummary(
                team_id=team.id, status=NOT_STARTED, checked_count=0, updated_at=None, updated_by=None,
            ))
        else:
            summaries.append(InspectionSummary(
                team_id=team.id,
                status=record.status,
                checked_count=len(_current_ticks(record.checked_keys or [], current_keys)),
                updated_at=record.updated_at,
                updated_by=record.updated_by,
            ))
    counts = {status: 0 for status in STATUSES}
    for summary in summaries:
        counts[summary.status] += 1
    return InspectionListRead(
        enabled=is_enabled(event, plugin),
        item_count=len(current_keys),
        teams=summaries,
        totals=InspectionTotals(checked_in=len(summaries), **counts),
    )


def _detail_read(
    db: Session, record: InspectionRecord | None, team_id: int, current_keys: list[str]
) -> InspectionDetailRead:
    if record is None:
        return InspectionDetailRead(
            team_id=team_id, status=NOT_STARTED, checked_keys=[], notes="",
            updated_at=None, updated_by=None, history=[],
        )
    changes = db.execute(
        select(InspectionChange)
        .where(InspectionChange.record_id == record.id)
        .order_by(InspectionChange.id.desc())
    ).scalars().all()
    return InspectionDetailRead(
        team_id=team_id,
        status=record.status,
        checked_keys=_current_ticks(record.checked_keys or [], current_keys),
        notes=record.notes,
        updated_at=record.updated_at,
        updated_by=record.updated_by,
        history=[
            InspectionChangeRead(
                action=change.action, status_after=change.status_after,
                actor=change.actor, reason=change.reason, at=change.at,
            )
            for change in changes
        ],
    )


def detail(
    db: Session, event: Event, plugin: LoadedPlugin | None, session_id: int, team_id: int
) -> InspectionDetailRead:
    _session_or_404(db, event, session_id)
    _team_or_404(db, event, team_id)
    current_keys = [item["key"] for item in effective_items(event, plugin)]
    return _detail_read(db, _record(db, session_id, team_id), team_id, current_keys)


def _require_inspectable(
    db: Session, event: Event, plugin: LoadedPlugin | None, session_id: int, team_id: int
) -> None:
    _session_or_404(db, event, session_id)
    _team_or_404(db, event, team_id)
    if not is_enabled(event, plugin):
        raise InspectionRefused(409, "Inspection is off.")
    if not _is_checked_in(db, session_id, team_id):
        raise InspectionRefused(409, "This team isn't checked in for this session.")


def save(
    db: Session,
    event: Event,
    plugin: LoadedPlugin | None,
    session_id: int,
    team_id: int,
    action: Action,
    checked_keys: list[str],
    notes: str,
    actor: str,
) -> InspectionDetailRead:
    """An inspector's Partial, Complete or Cancel. Last save wins; every save
    that changes anything is in the history. Leaves committing to the caller."""
    _require_inspectable(db, event, plugin, session_id, team_id)
    current_keys = [item["key"] for item in effective_items(event, plugin)]
    keys = _current_ticks(checked_keys, current_keys)

    if action == "cancel":
        status, keys, notes = NOT_STARTED, [], ""
    elif action == "complete":
        if len(keys) != len(current_keys):
            raise InspectionRefused(422, "Tick every item before completing.")
        status = PASSED
    elif not keys and not notes.strip():
        status, notes = NOT_STARTED, ""
    else:
        status = PARTIAL

    record = _record(db, session_id, team_id)
    if status == NOT_STARTED and (record is None or record.status == NOT_STARTED):
        # Nothing was there and nothing is stored: no record, no history.
        return _detail_read(db, record, team_id, current_keys)

    now = utc_now()
    if record is None:
        record = _insert_record(db, session_id, team_id)
    record.status = status
    record.checked_keys = keys
    record.notes = notes
    record.updated_at = now
    record.updated_by = actor
    db.flush()
    db.add(InspectionChange(record_id=record.id, action=action, status_after=status, actor=actor, at=now))
    db.flush()
    return _detail_read(db, record, team_id, current_keys)


def _insert_record(db: Session, session_id: int, team_id: int) -> InspectionRecord:
    """A new record for the team, or the one a simultaneous first save just made."""
    record = InspectionRecord(session_id=session_id, team_id=team_id)
    try:
        with db.begin_nested():
            db.add(record)
            db.flush()
    except IntegrityError:
        # Another request inserted the team's record between the read and this insert.
        existing = _record(db, session_id, team_id)
        if existing is None:
            raise
        return existing
    return record


def _with_field_fail_line(notes: str, line: str) -> str:
    """Appends the line, trimming the oldest notes so a save can still send them back."""
    combined = f"{notes}\n{line}" if notes else line
    return combined[-NOTES_MAX_LENGTH:]


def _set_status(
    record: InspectionRecord,
    db: Session,
    status: str,
    action: str,
    actor: str,
    reason: str | None = None,
) -> None:
    now = utc_now()
    record.status = status
    record.updated_at = now
    record.updated_by = actor
    db.flush()
    db.add(InspectionChange(
        record_id=record.id, action=action, status_after=status, actor=actor, reason=reason, at=now,
    ))
    db.flush()


def field_fail(
    db: Session,
    event: Event,
    plugin: LoadedPlugin | None,
    session_id: int,
    team_id: int,
    reason: str,
    actor: str,
) -> InspectionDetailRead:
    """Marks a passed team Field fail, keeping its ticks and adding the reason
    to its notes. Leaves committing to the caller."""
    _require_inspectable(db, event, plugin, session_id, team_id)
    record = _record(db, session_id, team_id)
    if record is None or record.status != PASSED:
        raise InspectionRefused(409, "Only a passed team can be marked field fail.")
    line = f"Field fail: {reason}"
    record.notes = _with_field_fail_line(record.notes, line)
    _set_status(record, db, FIELD_FAIL, "field_fail", actor, reason)
    current_keys = [item["key"] for item in effective_items(event, plugin)]
    return _detail_read(db, record, team_id, current_keys)


def clear_field_fail(
    db: Session,
    event: Event,
    plugin: LoadedPlugin | None,
    session_id: int,
    team_id: int,
    actor: str,
) -> InspectionDetailRead:
    """Returns a Field fail team to Passed. Leaves committing to the caller."""
    _require_inspectable(db, event, plugin, session_id, team_id)
    record = _record(db, session_id, team_id)
    if record is None or record.status != FIELD_FAIL:
        raise InspectionRefused(409, "This team isn't marked field fail.")
    _set_status(record, db, PASSED, "clear_field_fail", actor)
    current_keys = [item["key"] for item in effective_items(event, plugin)]
    return _detail_read(db, record, team_id, current_keys)


def blocks_skills(
    db: Session, event: Event, plugin: LoadedPlugin | None, session_id: int, team_id: int
) -> bool:
    """True when inspection is on and the team hasn't passed it."""
    return is_enabled(event, plugin) and status_of(db, session_id, team_id) != PASSED


def delete_session_inspections(db: Session, session_id: int) -> None:
    """Deletes a session's inspection records and their history."""
    records = db.execute(
        select(InspectionRecord).where(InspectionRecord.session_id == session_id)
    ).scalars().all()
    for record in records:
        for change in db.execute(
            select(InspectionChange).where(InspectionChange.record_id == record.id)
        ).scalars().all():
            db.delete(change)
    db.flush()
    for record in records:
        db.delete(record)
    db.flush()
