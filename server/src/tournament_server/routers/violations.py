from __future__ import annotations

from fastapi import APIRouter, Depends, HTTPException, Query, Request, Response
from fastapi.responses import JSONResponse
from fastapi.encoders import jsonable_encoder
from sqlalchemy import func, select
from sqlalchemy.orm import Session

from tournament_server.auth import Caller as AuthCaller, get_caller, require_admin
from tournament_server.db import utc_now
from tournament_server.deps import get_db, get_event_or_404
from tournament_server.device_auth import (
    require_referee_actor,
    require_violation_reader,
    require_violation_summary_reader,
)
from tournament_server.models.match import Match
from tournament_server.models.team import Team
from tournament_server.models.violation import TeamNote, Violation, ViolationType
from tournament_server.realtime import broadcast_active_session
from tournament_server.schemas.violation import (
    MatchViolationsSummary,
    TeamNoteCreate,
    TeamNoteRead,
    TeamNoteUpdate,
    TeamTotals,
    ViolationCreate,
    ViolationRead,
    ViolationRecorded,
    ViolationTypeCreate,
    ViolationTypeRead,
    ViolationTypeUpdate,
    ViolationUpdate,
)
from tournament_server.services import violation_rules, violations as service
from tournament_server.services.violation_types import find_active_by_label
from tournament_server.services.violations import Caller

router = APIRouter(prefix="/api", tags=["violations"])

_TYPE_ROLES = ("admin", "referee", "scorer")
_CHANGE_ROLES = ("admin", "referee", "scorer", "display_device")
DUPLICATE_DETAIL = "That type already exists."


def type_read(row: ViolationType, use_count: int = 0) -> ViolationTypeRead:
    return ViolationTypeRead(
        id=row.id,
        label=row.label,
        threshold=row.threshold,
        source=row.source,
        archived=row.archived_at is not None,
        use_count=use_count,
    )


def _types_changed(request: Request) -> None:
    broadcast_active_session(request.app, "violation_types_changed", {}, roles=_TYPE_ROLES)


def _duplicate(row: ViolationType) -> JSONResponse:
    return JSONResponse(
        status_code=409,
        content={"detail": DUPLICATE_DETAIL, "type": jsonable_encoder(type_read(row))},
    )


@router.get("/violation-types", response_model=list[ViolationTypeRead])
def list_violation_types(
    include_archived: bool = False,
    db: Session = Depends(get_db),
    _role: str = Depends(require_violation_reader),
) -> list[ViolationTypeRead]:
    get_event_or_404(db)
    query = select(ViolationType)
    if not include_archived:
        query = query.where(ViolationType.archived_at.is_(None))
    rows = db.execute(query).scalars().all()
    rows.sort(key=lambda r: (r.label.casefold(), r.id))
    counts = dict(
        db.execute(
            select(Violation.type_id, func.count())
            .where(Violation.level.in_(("minor", "major")), Violation.type_id.is_not(None))
            .group_by(Violation.type_id)
        ).all()
    )
    return [type_read(r, counts.get(r.id, 0)) for r in rows]


@router.post("/violation-types", status_code=201, response_model=ViolationTypeRead)
def create_violation_type(
    payload: ViolationTypeCreate,
    request: Request,
    db: Session = Depends(get_db),
    actor: tuple[str, int | None] = Depends(require_referee_actor),
):
    get_event_or_404(db)
    # The duplicate check and the insert share the write lock, so two
    # tablets adding the same label at once can't both insert it.
    with service.VIOLATION_WRITE_LOCK:
        existing = find_active_by_label(db, payload.label)
        if existing is not None:
            return _duplicate(existing)
        row = ViolationType(
            label=payload.label, threshold=payload.threshold, source="custom", created_by=actor[0]
        )
        db.add(row)
        db.commit()
    db.refresh(row)
    _types_changed(request)
    return JSONResponse(status_code=201, content=jsonable_encoder(type_read(row)))


@router.patch("/violation-types/{type_id}", response_model=ViolationTypeRead)
def update_violation_type(
    type_id: int,
    payload: ViolationTypeUpdate,
    request: Request,
    db: Session = Depends(get_db),
    _role: str = Depends(require_admin),
):
    with service.VIOLATION_WRITE_LOCK:
        row = db.get(ViolationType, type_id)
        if row is None:
            raise HTTPException(status_code=404, detail="Violation type not found")
        if payload.label is not None and payload.label != row.label:
            clash = find_active_by_label(db, payload.label)
            if clash is not None and clash.id != row.id:
                return _duplicate(clash)
            row.label = payload.label
        if payload.threshold is not None:
            row.threshold = payload.threshold
        if payload.archived is True and row.archived_at is None:
            row.archived_at = utc_now()
        elif payload.archived is False and row.archived_at is not None:
            clash = find_active_by_label(db, row.label)
            if clash is not None and clash.id != row.id:
                return _duplicate(clash)
            row.archived_at = None
        db.commit()
    db.refresh(row)
    _types_changed(request)
    use_count = db.scalar(
        select(func.count())
        .select_from(Violation)
        .where(Violation.type_id == row.id, Violation.level.in_(("minor", "major")))
    )
    return type_read(row, use_count or 0)


def broadcast_violations_changed(app, team_ids: list[int]) -> None:
    broadcast_active_session(
        app, "violations_changed", {"team_ids": sorted(set(team_ids))}, roles=_CHANGE_ROLES
    )


def _caller(auth: AuthCaller) -> Caller:
    return Caller(is_admin=auth.role == "admin", device_id=auth.device_id)


def _require_team(db: Session, team_id: int) -> Team:
    team = db.get(Team, team_id)
    if team is None:
        raise HTTPException(status_code=404, detail="Team not found")
    return team


def _require_match(db: Session, match_id: int) -> Match:
    match = db.get(Match, match_id)
    if match is None:
        raise HTTPException(status_code=404, detail="Match not found")
    return match


def _check_level_and_type(
    db: Session, level: str, type_id: int | None, *, allow_archived_type_id: int | None = None
) -> ViolationType | None:
    type_row = None
    if type_id is not None:
        type_row = db.get(ViolationType, type_id)
        if type_row is None:
            raise HTTPException(status_code=404, detail="Violation type not found")
        if type_row.archived_at is not None and type_id != allow_archived_type_id:
            raise HTTPException(status_code=422, detail="That type is archived.")
    if level in ("minor", "major") and type_row is None:
        raise HTTPException(status_code=422, detail="A type is required.")
    return type_row


# ---- violations -------------------------------------------------------


@router.post("/violations", status_code=201, response_model=ViolationRecorded)
def record_violation(
    payload: ViolationCreate,
    request: Request,
    db: Session = Depends(get_db),
    actor: tuple[str, int | None] = Depends(require_referee_actor),
):
    event = get_event_or_404(db)
    _require_team(db, payload.team_id)
    match = _require_match(db, payload.match_id) if payload.match_id is not None else None
    type_row = _check_level_and_type(db, payload.level, payload.type_id)
    if payload.escalated_from_count is not None and payload.level != "major":
        raise HTTPException(status_code=422, detail="escalated_from_count only applies to a major.")
    name, device_id = actor
    caller = Caller(is_admin=device_id is None, device_id=device_id)
    now = utc_now()
    row = Violation(
        team_id=payload.team_id,
        level=payload.level,
        type_id=payload.type_id,
        match_id=payload.match_id,
        session_id=match.session_id if match is not None else event.active_session_id,
        note=payload.note,
        recorded_by=name,
        recorded_by_device_id=device_id,
        recorded_at=now,
        escalated_from_count=payload.escalated_from_count,
    )
    with service.VIOLATION_WRITE_LOCK:
        if payload.escalated_from_count is not None:
            if service.current_count(db, payload.team_id, payload.type_id) < payload.escalated_from_count:
                raise HTTPException(status_code=409, detail=service.ALREADY_MAJOR_DETAIL)
        db.add(row)
        db.commit()
    db.refresh(row)
    escalation = None
    if payload.level == "minor" and type_row is not None:
        count = service.current_count(db, payload.team_id, type_row.id)
        if violation_rules.escalation_due(count, type_row.threshold):
            escalation = {
                "type_id": type_row.id,
                "type_label": type_row.label,
                "count": count,
                "threshold": type_row.threshold,
            }
    broadcast_violations_changed(request.app, [payload.team_id])
    return {
        "violation": service.violation_read(row, service.types_by_id(db), caller, now),
        "escalation": escalation,
    }


@router.get("/violations", response_model=list[ViolationRead])
def list_violations(
    team_id: int | None = None,
    match_id: int | None = None,
    session_id: int | None = None,
    type_id: int | None = None,
    level: str | None = None,
    db: Session = Depends(get_db),
    _role: str = Depends(require_violation_reader),
    auth: AuthCaller = Depends(get_caller),
) -> list[ViolationRead]:
    get_event_or_404(db)
    rows = service.list_violations(
        db, team_id=team_id, match_id=match_id, session_id=session_id, type_id=type_id, level=level
    )
    types = service.types_by_id(db)
    caller, now = _caller(auth), utc_now()
    return [service.violation_read(r, types, caller, now) for r in rows]


@router.get("/violations/summary", response_model=list[TeamTotals])
def violations_summary(
    team_ids: str | None = Query(default=None),
    db: Session = Depends(get_db),
    _role: str = Depends(require_violation_summary_reader),
) -> list[TeamTotals]:
    event = get_event_or_404(db)
    if team_ids is None:
        ids = list(db.execute(select(Team.id).where(Team.event_id == event.id).order_by(Team.id)).scalars())
    else:
        try:
            ids = [int(part) for part in team_ids.split(",") if part.strip()]
        except ValueError:
            raise HTTPException(status_code=422, detail="team_ids must be a comma-separated list of ids")
    return service.team_totals(db, ids)


def _editable_violation(db: Session, violation_id: int, caller: Caller, now) -> Violation:
    row = db.get(Violation, violation_id)
    if row is None:
        raise HTTPException(status_code=404, detail="Violation not found")
    if not service.row_can_edit(row, caller, now):
        raise HTTPException(status_code=403, detail=service.LOCKED_DETAIL)
    return row


@router.patch("/violations/{violation_id}", response_model=ViolationRead)
def update_violation(
    violation_id: int,
    payload: ViolationUpdate,
    request: Request,
    db: Session = Depends(get_db),
    actor: tuple[str, int | None] = Depends(require_referee_actor),
):
    caller = Caller(is_admin=actor[1] is None, device_id=actor[1])
    now = utc_now()
    row = _editable_violation(db, violation_id, caller, now)
    fields = payload.model_fields_set
    level = payload.level if "level" in fields and payload.level is not None else row.level
    type_id = payload.type_id if "type_id" in fields else row.type_id
    _check_level_and_type(db, level, type_id, allow_archived_type_id=row.type_id)
    row.level = level
    row.type_id = type_id
    if "note" in fields:
        row.note = payload.note
    db.commit()
    db.refresh(row)
    broadcast_violations_changed(request.app, [row.team_id])
    return service.violation_read(row, service.types_by_id(db), caller, now)


@router.delete("/violations/{violation_id}", status_code=204)
def delete_violation(
    violation_id: int,
    request: Request,
    db: Session = Depends(get_db),
    actor: tuple[str, int | None] = Depends(require_referee_actor),
) -> Response:
    caller = Caller(is_admin=actor[1] is None, device_id=actor[1])
    row = _editable_violation(db, violation_id, caller, utc_now())
    team_id = row.team_id
    db.delete(row)
    db.commit()
    broadcast_violations_changed(request.app, [team_id])
    return Response(status_code=204)


@router.get("/matches/{match_id}/violations-summary", response_model=MatchViolationsSummary)
def match_violations_summary(
    match_id: int,
    db: Session = Depends(get_db),
    _role: str = Depends(require_violation_reader),
    auth: AuthCaller = Depends(get_caller),
) -> MatchViolationsSummary:
    get_event_or_404(db)
    _require_match(db, match_id)
    return service.match_summary(db, match_id, _caller(auth), utc_now())


# ---- team notes -------------------------------------------------------


@router.get("/teams/{team_id}/notes", response_model=list[TeamNoteRead])
def list_team_notes(
    team_id: int,
    db: Session = Depends(get_db),
    _role: str = Depends(require_violation_reader),
    auth: AuthCaller = Depends(get_caller),
) -> list[TeamNoteRead]:
    _require_team(db, team_id)
    rows = list(db.execute(select(TeamNote).where(TeamNote.team_id == team_id)).scalars())
    rows.sort(key=lambda r: (r.recorded_at, r.id), reverse=True)
    caller, now = _caller(auth), utc_now()
    return [service.note_read(r, caller, now) for r in rows]


@router.post("/teams/{team_id}/notes", status_code=201, response_model=TeamNoteRead)
def add_team_note(
    team_id: int,
    payload: TeamNoteCreate,
    request: Request,
    db: Session = Depends(get_db),
    actor: tuple[str, int | None] = Depends(require_referee_actor),
):
    _require_team(db, team_id)
    if payload.match_id is not None:
        _require_match(db, payload.match_id)
    now = utc_now()
    row = TeamNote(
        team_id=team_id,
        match_id=payload.match_id,
        text=payload.text,
        recorded_by=actor[0],
        recorded_by_device_id=actor[1],
        recorded_at=now,
        updated_at=now,
    )
    db.add(row)
    db.commit()
    db.refresh(row)
    broadcast_violations_changed(request.app, [team_id])
    return service.note_read(row, Caller(is_admin=actor[1] is None, device_id=actor[1]), now)


def _editable_note(db: Session, note_id: int, caller: Caller, now) -> TeamNote:
    row = db.get(TeamNote, note_id)
    if row is None:
        raise HTTPException(status_code=404, detail="Note not found")
    if not service.row_can_edit(row, caller, now):
        raise HTTPException(status_code=403, detail=service.LOCKED_DETAIL)
    return row


@router.patch("/team-notes/{note_id}", response_model=TeamNoteRead)
def update_team_note(
    note_id: int,
    payload: TeamNoteUpdate,
    request: Request,
    db: Session = Depends(get_db),
    actor: tuple[str, int | None] = Depends(require_referee_actor),
):
    caller = Caller(is_admin=actor[1] is None, device_id=actor[1])
    now = utc_now()
    row = _editable_note(db, note_id, caller, now)
    row.text = payload.text
    row.updated_at = now
    db.commit()
    db.refresh(row)
    broadcast_violations_changed(request.app, [row.team_id])
    return service.note_read(row, caller, now)


@router.delete("/team-notes/{note_id}", status_code=204)
def delete_team_note(
    note_id: int,
    request: Request,
    db: Session = Depends(get_db),
    actor: tuple[str, int | None] = Depends(require_referee_actor),
) -> Response:
    caller = Caller(is_admin=actor[1] is None, device_id=actor[1])
    row = _editable_note(db, note_id, caller, utc_now())
    team_id = row.team_id
    db.delete(row)
    db.commit()
    broadcast_violations_changed(request.app, [team_id])
    return Response(status_code=204)
