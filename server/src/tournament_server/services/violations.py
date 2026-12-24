"""Queries, summaries and deletes for referee violations and team notes.
The counting rules themselves are in `violation_rules`."""

from __future__ import annotations

import datetime as dt
import threading
from collections import defaultdict
from typing import NamedTuple

from sqlalchemy import select
from sqlalchemy.orm import Session

from tournament_server.models.alliance import Alliance, AllianceTeam
from tournament_server.models.violation import TeamNote, Violation, ViolationType
from tournament_server.schemas.violation import (
    MajorSummary,
    MatchSummaryTeam,
    MatchViolationsSummary,
    MinorSummary,
    TeamNoteRead,
    TeamSummary,
    TeamTotals,
    ViolationRead,
)
from tournament_server.services import violation_rules
from tournament_server.services.violation_rules import Entry

# Held around the "has a major already been made?" check and the insert of a
# major, so two simultaneous "Make it a major" requests can't both pass.
VIOLATION_WRITE_LOCK = threading.Lock()

ALREADY_MAJOR_DETAIL = "Already made a major."
LOCKED_DETAIL = "Only an admin can change this now."


class Caller(NamedTuple):
    """Who is asking."""

    is_admin: bool
    device_id: int | None


def row_can_edit(row: Violation | TeamNote, caller: Caller, now: dt.datetime) -> bool:
    return violation_rules.can_edit(
        is_admin=caller.is_admin,
        caller_device_id=caller.device_id,
        recorded_by_device_id=row.recorded_by_device_id,
        recorded_at=row.recorded_at,
        now=now,
    )


def types_by_id(db: Session) -> dict[int, ViolationType]:
    return {t.id: t for t in db.execute(select(ViolationType)).scalars().all()}


def violation_read(
    row: Violation, types: dict[int, ViolationType], caller: Caller, now: dt.datetime
) -> ViolationRead:
    type_row = types.get(row.type_id) if row.type_id is not None else None
    return ViolationRead(
        id=row.id,
        team_id=row.team_id,
        level=row.level,
        type_id=row.type_id,
        type_label=type_row.label if type_row is not None else None,
        match_id=row.match_id,
        session_id=row.session_id,
        note=row.note,
        recorded_by=row.recorded_by,
        recorded_at=row.recorded_at,
        can_edit=row_can_edit(row, caller, now),
    )


def note_read(row: TeamNote, caller: Caller, now: dt.datetime) -> TeamNoteRead:
    return TeamNoteRead(
        id=row.id,
        team_id=row.team_id,
        match_id=row.match_id,
        text=row.text,
        recorded_by=row.recorded_by,
        recorded_at=row.recorded_at,
        updated_at=row.updated_at,
        can_edit=row_can_edit(row, caller, now),
    )


def team_entries(db: Session, team_id: int) -> list[Entry]:
    rows = db.execute(select(Violation).where(Violation.team_id == team_id)).scalars().all()
    return [Entry(r.level, r.type_id, r.recorded_at, r.id) for r in rows]


def current_count(db: Session, team_id: int, type_id: int) -> int:
    return violation_rules.count_since_major(team_entries(db, team_id), type_id)


def list_violations(
    db: Session,
    *,
    team_id: int | None,
    match_id: int | None,
    session_id: int | None,
    type_id: int | None,
    level: str | None,
) -> list[Violation]:
    query = select(Violation)
    for column, value in (
        (Violation.team_id, team_id),
        (Violation.match_id, match_id),
        (Violation.session_id, session_id),
        (Violation.type_id, type_id),
        (Violation.level, level),
    ):
        if value is not None:
            query = query.where(column == value)
    rows = list(db.execute(query).scalars().all())
    rows.sort(key=lambda r: (r.recorded_at, r.id), reverse=True)
    return rows


def team_summaries(
    db: Session, team_ids: list[int], types: dict[int, ViolationType], caller: Caller, now: dt.datetime
) -> dict[int, TeamSummary]:
    violations = defaultdict(list)
    notes = defaultdict(list)
    if team_ids:
        for row in db.execute(select(Violation).where(Violation.team_id.in_(team_ids))).scalars():
            violations[row.team_id].append(row)
        for row in db.execute(select(TeamNote).where(TeamNote.team_id.in_(team_ids))).scalars():
            notes[row.team_id].append(row)
    result: dict[int, TeamSummary] = {}
    for team_id in team_ids:
        rows = violations[team_id]
        entries = [Entry(r.level, r.type_id, r.recorded_at, r.id) for r in rows]
        totals: dict[int, int] = defaultdict(int)
        major_counts: dict[int, int] = defaultdict(int)
        yellow = 0
        for r in rows:
            if r.level == "minor" and r.type_id is not None:
                totals[r.type_id] += 1
            elif r.level == "major" and r.type_id is not None:
                major_counts[r.type_id] += 1
            elif r.level == "yellow_card":
                yellow += 1
        minors = sorted(
            (
                MinorSummary(
                    type_id=tid,
                    label=types[tid].label,
                    count=violation_rules.count_since_major(entries, tid),
                    total=total,
                    threshold=types[tid].threshold,
                )
                for tid, total in totals.items()
            ),
            key=lambda m: (m.label.casefold(), m.type_id),
        )
        majors = sorted(
            (MajorSummary(type_id=tid, label=types[tid].label, count=c) for tid, c in major_counts.items()),
            key=lambda m: (m.label.casefold(), m.type_id),
        )
        team_notes = sorted(notes[team_id], key=lambda n: (n.recorded_at, n.id))
        result[team_id] = TeamSummary(
            team_id=team_id,
            minors=minors,
            majors=majors,
            yellow_cards=yellow,
            latest_note=note_read(team_notes[-1], caller, now) if team_notes else None,
            note_count=len(team_notes),
        )
    return result


def match_summary(
    db: Session, match_id: int, caller: Caller, now: dt.datetime
) -> MatchViolationsSummary:
    pairs = db.execute(
        select(Alliance.id, AllianceTeam.team_id)
        .join(AllianceTeam, AllianceTeam.alliance_id == Alliance.id)
        .where(Alliance.match_id == match_id)
        .order_by(Alliance.id, AllianceTeam.id)
    ).all()
    summaries = team_summaries(db, [team_id for _a, team_id in pairs], types_by_id(db), caller, now)
    return MatchViolationsSummary(
        match_id=match_id,
        teams=[
            MatchSummaryTeam(alliance_id=a, team_id=t, summary=summaries[t]) for a, t in pairs
        ],
    )


def team_totals(db: Session, team_ids: list[int]) -> list[TeamTotals]:
    counts = {t: [0, 0, 0] for t in team_ids}  # yellow, major, minor
    entries: dict[int, list[Entry]] = {t: [] for t in team_ids}
    if team_ids:
        for row in db.execute(select(Violation).where(Violation.team_id.in_(team_ids))).scalars():
            slot = {"yellow_card": 0, "major": 1, "minor": 2}[row.level]
            counts[row.team_id][slot] += 1
            entries[row.team_id].append(Entry(row.level, row.type_id, row.recorded_at, row.id))
    types = types_by_id(db)

    def current_counts(team_id: int) -> dict[int, int]:
        type_ids = {e.type_id for e in entries[team_id] if e.type_id is not None}
        return {type_id: violation_rules.count_since_major(entries[team_id], type_id) for type_id in type_ids}

    def at_limit(team_id: int) -> bool:
        return any(
            types[type_id].archived_at is None and count >= types[type_id].threshold
            for type_id, count in current_counts(team_id).items()
        )

    return [
        TeamTotals(
            team_id=t,
            yellow_cards=c[0],
            majors=c[1],
            minors=c[2],
            current_minors=sum(current_counts(t).values()),
            at_limit=at_limit(t),
        )
        for t, c in counts.items()
    ]


def delete_team_violations(db: Session, team_id: int) -> None:
    """Deletes a team's violations and notes."""
    for model in (Violation, TeamNote):
        for row in db.execute(select(model).where(model.team_id == team_id)).scalars().all():
            db.delete(row)
    db.flush()


def detach_matches(db: Session, match_ids: list[int]) -> None:
    """Keeps violations and notes of deleted matches, without the match."""
    if not match_ids:
        return
    for model in (Violation, TeamNote):
        for row in db.execute(select(model).where(model.match_id.in_(match_ids))).scalars().all():
            row.match_id = None
    db.flush()


def detach_session(db: Session, session_id: int) -> None:
    for row in db.execute(select(Violation).where(Violation.session_id == session_id)).scalars().all():
        row.session_id = None
    db.flush()
