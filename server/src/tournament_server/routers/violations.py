from __future__ import annotations

from fastapi import APIRouter, Depends, HTTPException, Request
from fastapi.responses import JSONResponse
from fastapi.encoders import jsonable_encoder
from sqlalchemy import select
from sqlalchemy.orm import Session

from tournament_server.auth import require_admin
from tournament_server.db import utc_now
from tournament_server.deps import get_db, get_event_or_404
from tournament_server.device_auth import require_referee_actor, require_violation_reader
from tournament_server.models.violation import ViolationType
from tournament_server.realtime import broadcast_active_session
from tournament_server.schemas.violation import ViolationTypeCreate, ViolationTypeRead, ViolationTypeUpdate
from tournament_server.services.violation_types import find_active_by_label

router = APIRouter(prefix="/api", tags=["violations"])

_TYPE_ROLES = ("admin", "referee", "scorer")
DUPLICATE_DETAIL = "That type already exists."


def type_read(row: ViolationType) -> ViolationTypeRead:
    return ViolationTypeRead(
        id=row.id,
        label=row.label,
        threshold=row.threshold,
        source=row.source,
        archived=row.archived_at is not None,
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
    return [type_read(r) for r in rows]


@router.post("/violation-types", status_code=201, response_model=ViolationTypeRead)
def create_violation_type(
    payload: ViolationTypeCreate,
    request: Request,
    db: Session = Depends(get_db),
    actor: tuple[str, int | None] = Depends(require_referee_actor),
):
    get_event_or_404(db)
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
    return type_read(row)
