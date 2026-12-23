from __future__ import annotations

import hashlib
import logging
from pathlib import Path
from typing import Any

from fastapi import APIRouter, Depends, HTTPException, Query, Request
from pydantic import ValidationError
from sqlalchemy import select
from sqlalchemy.orm import Session

from tournament_server.auth import (
    PASSWORD_ROLES,
    encrypt_password,
    get_password_encryption_key,
    hash_password,
    require_admin,
    require_any_role,
)
from tournament_server.deps import get_db, get_event_or_404, get_game_plugin_for_event, get_the_event
from tournament_server.models.division import Division
from tournament_server.models.event import Event
from tournament_server.models.role_credential import RoleCredential
from tournament_server.models.session import TournamentSession
from tournament_server.realtime import broadcast_active_session, broadcast_all
from tournament_server.schemas.event import (
    ActiveSessionUpdate,
    AutonomousRead,
    CopyFrom,
    CopySourceRead,
    EventCreate,
    EventRead,
    EventRename,
    GamePluginChangePreview,
    GamePluginSelect,
    MatchFormatRead,
    MomentRead,
)
from tournament_server.services import autonomous
from tournament_server.services.attempt_limiter import TooManyAttempts, attempt_key
from tournament_server.picker_config import list_tournament_files, load_config
from tournament_server.services import game_plugin as game_plugin_service
from tournament_server.services.violation_types import ensure_game_types
from tournament_server.services.event_copy import (
    CopyOptions,
    CopySourceError,
    copy_setup,
    open_copy_source,
    source_start_date,
    verify_source_admin_password,
)

logger = logging.getLogger(__name__)
router = APIRouter(prefix="/api/event", tags=["event"])


def _event_read(db: Session, event: Event) -> EventRead:
    return EventRead(
        id=event.id,
        name=event.name,
        active_session_id=event.active_session_id,
        game_plugin_name=event.game_plugin_name,
        game_plugin_locked=game_plugin_service.is_locked(db, event),
        created_at=event.created_at,
    )


def _current_db_path(request: Request) -> str:
    return str(request.app.state.backups.db_path)


def _source_id(path: str) -> str:
    return hashlib.sha256(str(Path(path).resolve()).encode("utf-8")).hexdigest()[:16]


def _list_sources(request: Request) -> list[tuple[CopySourceRead, str]]:
    """Every usable copy source with its full path (kept server-side: the
    path is never put in a response). Shared by the list endpoint and the
    copy, so a `source_id` only ever names a file the list would show."""
    allowed = load_config(request.app.state.picker_config_path).allowed_directories
    current = _current_db_path(request)
    sources: list[tuple[CopySourceRead, str]] = []
    for directory in allowed:
        try:
            files = list_tournament_files(directory)
        except OSError:
            continue  # a folder that is gone or unreadable
        for entry in files:
            path = str(entry["path"])
            try:
                with open_copy_source(path, allowed, current) as source:
                    event = source.execute(select(Event)).scalars().first()
                    start_date = source_start_date(source)
                    event_name = event.name if event is not None else None
            except CopySourceError:
                continue
            except Exception:
                logger.warning("Skipping %s as a copy source", path, exc_info=True)
                continue
            sources.append(
                (
                    CopySourceRead(
                        id=_source_id(path),
                        filename=str(entry["filename"]),
                        event_name=event_name,
                        start_date=start_date,
                        modified_at=str(entry["modified_at"]),
                    ),
                    path,
                )
            )
    return sources


@router.get("/copy-sources", response_model=list[CopySourceRead])
def list_copy_sources(request: Request, db: Session = Depends(get_db)) -> list[CopySourceRead]:
    """Event files in the allowed folders that a new event can be copied from.
    Unauthenticated like `POST /api/event`: both exist only until the event does.
    Files are named by an opaque id, never by path."""
    if get_the_event(db) is not None:
        raise HTTPException(status_code=409, detail="Event already initialized")
    return [read for read, _path in _list_sources(request)]


@router.post("", response_model=EventRead, status_code=201)
def create_event(
    payload: EventCreate, request: Request, db: Session = Depends(get_db)
) -> EventRead:
    if get_the_event(db) is not None:
        raise HTTPException(status_code=409, detail="Event already initialized")
    # get_password_encryption_key() commits on its own the first time it
    # lazily creates the key row -- called here, before anything below is
    # staged, so that internal commit can never split this function's own
    # event+division+credentials insert across two transactions.
    password_encrypted = encrypt_password(payload.password, get_password_encryption_key(db))
    event = Event(name=payload.name)
    db.add(event)
    db.flush()  # populates event.id, needed by the Division row below
    db.add(Division(event_id=event.id, name="Division 1"))
    password_hash = hash_password(payload.password)
    for role in PASSWORD_ROLES:
        db.add(
            RoleCredential(
                role=role, password_hash=password_hash, password_encrypted=password_encrypted
            )
        )
    if payload.copy_from is not None:
        db.flush()  # the copy reads the staged division and credential rows back
        _copy_into_new_event(request, db, event, payload.copy_from)
    db.commit()
    db.refresh(event)
    return _event_read(db, event)


def _copy_into_new_event(request: Request, db: Session, event: Event, copy_from: CopyFrom) -> None:
    """Copies the chosen file's setup into the staged (uncommitted) new event,
    once the source's own admin password is confirmed. Any failure rolls
    everything back so the event stays uninitialised."""
    path = next(
        (path for read, path in _list_sources(request) if read.id == copy_from.source_id), None
    )
    if path is None:
        db.rollback()
        raise HTTPException(status_code=404, detail="That file isn't available to copy from.")
    limiter = request.app.state.attempt_limiter
    key = attempt_key(request, f"copy:{copy_from.source_id}")
    try:
        previous = limiter.admit(key)
    except TooManyAttempts:
        db.rollback()
        raise
    password_checked = False
    allowed = load_config(request.app.state.picker_config_path).allowed_directories
    options = CopyOptions(
        start_date=copy_from.start_date,
        copy_teams=copy_from.copy_teams,
        copy_devices=copy_from.copy_devices,
    )
    try:
        with open_copy_source(path, allowed, _current_db_path(request)) as source:
            password_checked = True
            if not verify_source_admin_password(source, copy_from.admin_password):
                db.rollback()
                raise HTTPException(
                    status_code=403,
                    detail="That isn't the admin password for the event you're copying from.",
                )
            limiter.record_success(key)
            copy_setup(source, db, event, options)
            ensure_game_types(db, request.app.state.game_plugins.get(event.game_plugin_name or ""))
    except HTTPException:
        raise
    except CopySourceError as exc:
        if not password_checked:
            limiter.release(key, previous)
        db.rollback()
        raise HTTPException(status_code=exc.status_code, detail=exc.message) from exc
    except Exception as exc:
        if not password_checked:
            limiter.release(key, previous)
        db.rollback()
        logger.warning("Copying setup from %s failed", path, exc_info=True)
        raise HTTPException(
            status_code=422, detail=f"That file can't be used: {_short_reason(exc)}"
        ) from exc


def _short_reason(exc: Exception) -> str:
    text = str(exc).strip().splitlines()[0] if str(exc).strip() else ""
    return f"{type(exc).__name__}: {text}"[:200] if text else type(exc).__name__


@router.get("", response_model=EventRead)
def read_event(db: Session = Depends(get_db)) -> EventRead:
    event = get_the_event(db)
    if event is None:
        raise HTTPException(status_code=404, detail="Event not initialized")
    return _event_read(db, event)


@router.get("/match-format", response_model=MatchFormatRead)
def read_match_format(
    request: Request,
    db: Session = Depends(get_db),
    _role: str = Depends(require_any_role),
) -> MatchFormatRead:
    event = get_the_event(db)
    if event is None:
        raise HTTPException(status_code=404, detail="Event not initialized")
    if event.game_plugin_name is None:
        raise HTTPException(
            status_code=422, detail="No game plugin has been selected for this event"
        )
    game_plugin = request.app.state.game_plugins.get(event.game_plugin_name)
    if game_plugin is None:
        raise HTTPException(
            status_code=500,
            detail=(
                f"Event's selected game plugin {event.game_plugin_name!r} is not "
                "currently loaded"
            ),
        )
    match_format = game_plugin.module.match_format()
    return MatchFormatRead(
        round_types=list(match_format["round_types"]),
        teams_per_alliance=match_format["teams_per_alliance"],
        alliance_count=match_format["alliance_count"],
        match_duration_seconds=(
            match_format["autonomous_seconds"] + match_format["driver_seconds"]
        ),
        default_cycle_time_seconds=match_format.get("default_cycle_time_seconds"),
        game_model=match_format["game_model"],
        finals_format=match_format["finals_format"],
        alliance_selection=match_format["alliance_selection"],
        autonomous_seconds=match_format["autonomous_seconds"],
        driver_seconds=match_format["driver_seconds"],
        autonomous=_autonomous_read(game_plugin),
        moments=_valid_moments(match_format.get("moments") or []),
    )


def _autonomous_read(game_plugin: Any) -> AutonomousRead | None:
    config = autonomous.config(game_plugin)
    if config is None:
        return None
    return AutonomousRead(
        winner_field=config.winner_field, win_point_field=config.win_point_field
    )


def _valid_moments(raw: Any) -> list[MomentRead]:
    """The plugin's moments that are well formed. An uploaded plugin that
    never passed the conformance tool can declare a broken one; it is skipped
    (with a warning) so every TV still gets the match format."""
    if not isinstance(raw, list):
        logger.warning("Game plugin moments are not a list; ignoring them: %r", raw)
        return []
    moments: list[MomentRead] = []
    for moment in raw:
        try:
            moments.append(MomentRead.model_validate(moment))
        except ValidationError as exc:
            logger.warning("Skipping a malformed game plugin moment %r: %s", moment, exc)
    return moments


@router.get("/scoresheet-schema", response_model=list[dict[str, Any]])
def read_scoresheet_schema(
    request: Request,
    db: Session = Depends(get_db),
    _role: str = Depends(require_any_role),
) -> list[dict[str, Any]]:
    """The teamwork scoresheet's fields, for score breakdowns on displays."""
    return get_game_plugin_for_event(request, db).module.scoresheet_schema()


@router.patch("", response_model=EventRead)
def update_event(
    payload: EventRename,
    db: Session = Depends(get_db),
    _role: str = Depends(require_admin),
) -> EventRead:
    event = get_the_event(db)
    if event is None:
        raise HTTPException(status_code=404, detail="Event not initialized")
    name = payload.name.strip()
    if not name:
        raise HTTPException(status_code=422, detail="Event name cannot be empty")
    event.name = name
    db.commit()
    db.refresh(event)
    return _event_read(db, event)


@router.post("/active-session", response_model=EventRead)
def set_active_session(
    payload: ActiveSessionUpdate,
    request: Request,
    db: Session = Depends(get_db),
    _role: str = Depends(require_admin),
) -> EventRead:
    event = get_the_event(db)
    if event is None:
        raise HTTPException(status_code=404, detail="Event not initialized")
    session_obj = db.get(TournamentSession, payload.session_id)
    if session_obj is None or session_obj.event_id != event.id:
        raise HTTPException(status_code=404, detail="Session not found")
    request.app.state.backups.snapshot_quietly("before-active-session")
    event.active_session_id = session_obj.id
    db.commit()
    db.refresh(event)
    broadcast_active_session(
        request.app, "active_session_changed", {"active_session_id": event.active_session_id}
    )
    return _event_read(db, event)


def _change_game_plugin(
    request: Request, db: Session, event: Event, target_name: str | None, dry_run: bool
) -> EventRead | GamePluginChangePreview:
    if target_name == event.game_plugin_name:
        return game_plugin_service.empty_preview() if dry_run else _event_read(db, event)
    if game_plugin_service.is_locked(db, event):
        raise HTTPException(status_code=409, detail=game_plugin_service.LOCKED_DETAIL)
    target = request.app.state.game_plugins.get(target_name) if target_name is not None else None
    if dry_run:
        return game_plugin_service.preview(db, event, target)
    request.app.state.backups.snapshot_quietly("before-game-plugin")
    game_plugin_service.reset_settings(db, event)
    event.game_plugin_name = target_name
    ensure_game_types(db, target)
    db.commit()
    db.refresh(event)
    broadcast_all(request.app, "game_plugin_changed", {"game_plugin_name": target_name})
    return _event_read(db, event)


@router.post("/game-plugin", response_model=EventRead | GamePluginChangePreview)
def select_game_plugin(
    payload: GamePluginSelect,
    request: Request,
    dry_run: bool = Query(False),
    db: Session = Depends(get_db),
    _role: str = Depends(require_admin),
) -> EventRead | GamePluginChangePreview:
    """Chooses, or while unused changes, the event's game plugin. Choosing the
    current plugin again changes nothing."""
    event = get_event_or_404(db)
    if payload.name not in request.app.state.game_plugins:
        raise HTTPException(
            status_code=404, detail=f"No game plugin named {payload.name!r} is loaded"
        )
    return _change_game_plugin(request, db, event, payload.name, dry_run)


@router.delete("/game-plugin", response_model=EventRead | GamePluginChangePreview)
def clear_game_plugin(
    request: Request,
    dry_run: bool = Query(False),
    db: Session = Depends(get_db),
    _role: str = Depends(require_admin),
) -> EventRead | GamePluginChangePreview:
    """Clears the event's game plugin while it is unused."""
    return _change_game_plugin(request, db, get_event_or_404(db), None, dry_run)
