"""Which matches a session's scorers have open or have a draft on (scorer app spec §5.1)."""
from __future__ import annotations

import time

from fastapi import APIRouter, Depends, HTTPException, Request, Response
from pydantic import BaseModel
from sqlalchemy import select
from sqlalchemy.orm import Session

from tournament_server import realtime
from tournament_server.auth import Caller, get_caller, require_scorer_or_referee
from tournament_server.deps import get_db
from tournament_server.models.match import Match
from tournament_server.models.scoring_draft import ScoreDraft
from tournament_server.services.match_viewers import VIEWERS_CHANGED_ROLES
from tournament_server.models.session import TournamentSession

router = APIRouter(tags=["scoring-status"])

class MatchScoringStatus(BaseModel):
    match_id: int
    has_draft: bool
    viewer_device_ids: list[int]


def _scoring_device_id(caller: Caller = Depends(get_caller)) -> int:
    """Only a paired scorer or referee device can be a viewer; an admin has no device."""
    if caller.role not in ("scorer", "referee") or caller.device_id is None:
        raise HTTPException(status_code=403, detail="Only a paired scorer or referee device can do this.")
    return caller.device_id


def _announce(request: Request, match_id: int) -> None:
    realtime.broadcast_active_session(
        request.app, "match_viewers_changed", {"match_id": match_id}, roles=VIEWERS_CHANGED_ROLES
    )


@router.post("/api/matches/{match_id}/viewing", status_code=204)
def start_viewing(
    match_id: int,
    request: Request,
    db: Session = Depends(get_db),
    device_id: int = Depends(_scoring_device_id),
) -> Response:
    if db.get(Match, match_id) is None:
        raise HTTPException(status_code=404, detail="Match not found")
    if request.app.state.match_viewers.touch(match_id, device_id, time.monotonic()):
        _announce(request, match_id)
    return Response(status_code=204)


@router.delete("/api/matches/{match_id}/viewing", status_code=204)
def stop_viewing(
    match_id: int,
    request: Request,
    device_id: int = Depends(_scoring_device_id),
) -> Response:
    if request.app.state.match_viewers.leave(match_id, device_id):
        _announce(request, match_id)
    return Response(status_code=204)


@router.get("/api/sessions/{session_id}/scoring-status", response_model=list[MatchScoringStatus])
def scoring_status(
    session_id: int,
    request: Request,
    db: Session = Depends(get_db),
    _role: str = Depends(require_scorer_or_referee),
) -> list[MatchScoringStatus]:
    if db.get(TournamentSession, session_id) is None:
        raise HTTPException(status_code=404, detail="Session not found")
    match_ids = list(db.execute(select(Match.id).where(Match.session_id == session_id).order_by(Match.id)).scalars())
    with_draft = set(
        db.execute(
            select(ScoreDraft.match_id).where(ScoreDraft.match_id.in_(match_ids)).distinct()
        ).scalars()
    )
    now = time.monotonic()
    viewers = request.app.state.match_viewers
    return [
        MatchScoringStatus(
            match_id=match_id, has_draft=match_id in with_draft, viewer_device_ids=viewers.viewers(match_id, now)
        )
        for match_id in match_ids
    ]
