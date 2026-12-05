from __future__ import annotations

from fastapi import APIRouter, Depends, HTTPException, Request
from sqlalchemy.orm import Session

from tournament_server.auth import require_admin, require_any_role, require_role
from tournament_server.deps import get_db, get_event_or_404, get_optional_game_plugin
from tournament_server.device_auth import require_field_actor, require_inspection_actor
from tournament_server.models.event import Event
from tournament_server.plugin_registry.loader import LoadedPlugin
from tournament_server.realtime import broadcast_all, broadcast_for_session
from tournament_server.schemas.inspection import (
    FieldFailBody,
    InspectionDetailRead,
    InspectionItem,
    InspectionListRead,
    InspectionSave,
    InspectionSettingsRead,
    InspectionSettingsUpdate,
)
from tournament_server.services import inspections as inspections_service
from tournament_server.services.inspection_checklist import game_checklist

# Per-session inspection records.
router = APIRouter(prefix="/api/sessions/{session_id}/inspections", tags=["inspections"])

settings_router = APIRouter(prefix="/api/event/inspection", tags=["inspections"])

require_inspection_reader = require_role("inspector", "scorer", "referee", "front_desk")


def _refused(db: Session, refused: inspections_service.InspectionRefused) -> HTTPException:
    db.rollback()
    return HTTPException(status_code=refused.status, detail=refused.detail)


def _settings_read(event: Event, plugin: LoadedPlugin | None) -> InspectionSettingsRead:
    game_items = game_checklist(plugin)
    return InspectionSettingsRead(
        mode=inspections_service.effective_mode(event, plugin),
        game_items=None if game_items is None else [InspectionItem(**i) for i in game_items],
        items=[InspectionItem(**i) for i in inspections_service.effective_items(event, plugin)],
    )


@settings_router.get("", response_model=InspectionSettingsRead)
def get_inspection_settings(
    request: Request,
    db: Session = Depends(get_db),
    _role: str = Depends(require_any_role),
) -> InspectionSettingsRead:
    event = get_event_or_404(db)
    return _settings_read(event, get_optional_game_plugin(request, event))


@settings_router.put("", response_model=InspectionSettingsRead)
def put_inspection_settings(
    payload: InspectionSettingsUpdate,
    request: Request,
    db: Session = Depends(get_db),
    _role: str = Depends(require_admin),
) -> InspectionSettingsRead:
    event = get_event_or_404(db)
    plugin = get_optional_game_plugin(request, event)
    try:
        inspections_service.update_settings(
            db,
            event,
            plugin,
            payload.mode,
            None if payload.items is None else [i.model_dump() for i in payload.items],
            payload.reset,
        )
    except inspections_service.InspectionRefused as refused:
        raise _refused(db, refused) from refused
    db.commit()
    broadcast_all(request.app, "inspection_checklist_changed", {})
    return _settings_read(event, plugin)


@router.get("", response_model=InspectionListRead)
def list_inspections(
    session_id: int,
    request: Request,
    db: Session = Depends(get_db),
    _role: str = Depends(require_any_role),
) -> InspectionListRead:
    event = get_event_or_404(db)
    try:
        return inspections_service.list_for_session(
            db, event, get_optional_game_plugin(request, event), session_id
        )
    except inspections_service.InspectionRefused as refused:
        raise _refused(db, refused) from refused


@router.get("/{team_id}", response_model=InspectionDetailRead)
def read_inspection(
    session_id: int,
    team_id: int,
    request: Request,
    db: Session = Depends(get_db),
    _role: str = Depends(require_inspection_reader),
) -> InspectionDetailRead:
    event = get_event_or_404(db)
    try:
        return inspections_service.detail(
            db, event, get_optional_game_plugin(request, event), session_id, team_id
        )
    except inspections_service.InspectionRefused as refused:
        raise _refused(db, refused) from refused


@router.put("/{team_id}", response_model=InspectionDetailRead)
def save_inspection(
    session_id: int,
    team_id: int,
    payload: InspectionSave,
    request: Request,
    db: Session = Depends(get_db),
    actor: str = Depends(require_inspection_actor),
) -> InspectionDetailRead:
    event = get_event_or_404(db)
    try:
        result = inspections_service.save(
            db,
            event,
            get_optional_game_plugin(request, event),
            session_id,
            team_id,
            payload.action,
            payload.checked_keys,
            payload.notes,
            actor,
        )
    except inspections_service.InspectionRefused as refused:
        raise _refused(db, refused) from refused
    db.commit()
    broadcast_for_session(
        request.app, db, session_id, "inspection_changed", {"session_id": session_id, "team_id": team_id}
    )
    return result


def _field_action(request: Request, db: Session, session_id: int, team_id: int, run) -> InspectionDetailRead:
    event = get_event_or_404(db)
    try:
        result = run(event, get_optional_game_plugin(request, event))
    except inspections_service.InspectionRefused as refused:
        raise _refused(db, refused) from refused
    db.commit()
    broadcast_for_session(
        request.app, db, session_id, "inspection_changed", {"session_id": session_id, "team_id": team_id}
    )
    return result


@router.post("/{team_id}/field-fail", response_model=InspectionDetailRead)
def field_fail_team(
    session_id: int,
    team_id: int,
    payload: FieldFailBody,
    request: Request,
    db: Session = Depends(get_db),
    actor: str = Depends(require_field_actor),
) -> InspectionDetailRead:
    return _field_action(
        request, db, session_id, team_id,
        lambda event, plugin: inspections_service.field_fail(
            db, event, plugin, session_id, team_id, payload.reason, actor
        ),
    )


@router.post("/{team_id}/clear-field-fail", response_model=InspectionDetailRead)
def clear_field_fail_team(
    session_id: int,
    team_id: int,
    request: Request,
    db: Session = Depends(get_db),
    actor: str = Depends(require_field_actor),
) -> InspectionDetailRead:
    return _field_action(
        request, db, session_id, team_id,
        lambda event, plugin: inspections_service.clear_field_fail(
            db, event, plugin, session_id, team_id, actor
        ),
    )
