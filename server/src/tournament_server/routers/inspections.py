from __future__ import annotations

from fastapi import APIRouter, Depends, HTTPException, Request
from sqlalchemy.orm import Session

from tournament_server.auth import require_admin, require_any_role
from tournament_server.deps import get_db, get_event_or_404, get_optional_game_plugin
from tournament_server.models.event import Event
from tournament_server.plugin_registry.loader import LoadedPlugin
from tournament_server.realtime import broadcast_all
from tournament_server.schemas.inspection import (
    InspectionItem,
    InspectionSettingsRead,
    InspectionSettingsUpdate,
)
from tournament_server.services import inspections as inspections_service
from tournament_server.services.inspection_checklist import game_checklist

# Per-session inspection records (added with the records endpoints).
router = APIRouter(prefix="/api/sessions/{session_id}/inspections", tags=["inspections"])

settings_router = APIRouter(prefix="/api/event/inspection", tags=["inspections"])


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
        db.rollback()
        raise HTTPException(status_code=refused.status, detail=refused.detail) from refused
    db.commit()
    broadcast_all(request.app, "inspection_checklist_changed", {})
    return _settings_read(event, plugin)
