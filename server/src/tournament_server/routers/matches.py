from __future__ import annotations

import asyncio
import datetime as dt
import logging
import math

from fastapi import APIRouter, Depends, HTTPException, Request
from sqlalchemy import select
from sqlalchemy.orm import Session

from tournament_server.auth import require_admin, require_any_role, require_scorer_or_referee
from tournament_server.db import utc_now
from tournament_server.deps import get_db, get_game_plugin_for_event, get_session_id, get_the_event
from tournament_server.match_control import (
    cancel_auto_advance,
    next_auto_phase,
    phase_after_start,
    phase_duration_seconds,
    schedule_auto_advance,
)
from tournament_server.models.alliance import Alliance, AllianceTeam
from tournament_server.models.bracket_matchup import BracketMatchup
from tournament_server.models.division import Division
from tournament_server.models.field import Field
from tournament_server.models.field_set import SKILLS, FieldSet
from tournament_server.models.match import Match
from tournament_server.models.session import TournamentSession
from tournament_server.models.team import Team
from tournament_server.realtime import broadcast_active_session, broadcast_for_session
from tournament_server.schemas.match import (
    AllianceRead,
    MatchCreate,
    MatchRead,
    MatchResetRequest,
)
from tournament_server.services import displays, drafts, live_scores, qualification
from tournament_server.services.match_labeling import match_label
from tournament_server.services.skills_runs import SKILLS_SET_DETAIL

router = APIRouter(prefix="/api/matches", tags=["matches"])

logger = logging.getLogger(__name__)


def _to_match_read(match: Match, db: Session) -> MatchRead:
    alliances = db.execute(
        select(Alliance).where(Alliance.match_id == match.id)
    ).scalars().all()
    alliance_reads = []
    for alliance in alliances:
        team_ids = [
            row.team_id
            for row in db.execute(
                select(AllianceTeam).where(AllianceTeam.alliance_id == alliance.id)
            )
            .scalars()
            .all()
        ]
        alliance_reads.append(
            AllianceRead(id=alliance.id, station=alliance.station, team_ids=team_ids)
        )
    matchup_number = None
    if match.bracket_matchup_id is not None:
        matchup = db.get(BracketMatchup, match.bracket_matchup_id)
        matchup_number = matchup.matchup_number if matchup is not None else None
    try:
        label = match_label(
            match.round_type,
            match.match_number,
            finals_bracket_id=match.finals_bracket_id,
            bracket_matchup_id=match.bracket_matchup_id,
            bracket_alliance_id=match.bracket_alliance_id,
            matchup_number=matchup_number,
        )
    except ValueError:
        # Defense in depth: match_label() is contractually strict about
        # raising when a single_elimination series game's matchup_number
        # can't be resolved (pinned by
        # tests/test_match_labeling.py::test_single_elimination_without_matchup_number_raises)
        # -- that contract stays. But this function runs once per match
        # in GET /api/matches's list, so letting the ValueError escape
        # here turns one bad row (e.g. a database that reached this state
        # some other way than generate_bracket, which always sets it)
        # into a 500 for the whole match list. Degrade to a label with no
        # matchup-number prefix rather than crash.
        label = f"F{match.match_number}"
    return MatchRead(
        id=match.id,
        session_id=match.session_id,
        division_id=match.division_id,
        round_type=match.round_type,
        match_number=match.match_number,
        label=label,
        field_id=match.field_id,
        time_slot=match.time_slot,
        scheduled_time=match.scheduled_time,
        status=match.status,
        phase=match.phase,
        phase_deadline=match.phase_deadline,
        paused=match.paused,
        remaining_seconds_at_pause=match.remaining_seconds_at_pause,
        ended_early=match.ended_early,
        remaining_seconds_at_end=match.remaining_seconds_at_end,
        seconds_left_at_finish=match.seconds_left_at_finish,
        is_finals=match.finals_bracket_id is not None,
        bracket_matchup_id=match.bracket_matchup_id,
        bracket_alliance_id=match.bracket_alliance_id,
        alliances=alliance_reads,
    )


@router.post("", response_model=MatchRead, status_code=201)
def create_match(
    payload: MatchCreate,
    request: Request,
    db: Session = Depends(get_db),
    _role: str = Depends(require_admin),
) -> MatchRead:
    event = get_the_event(db)
    if event is None:
        raise HTTPException(status_code=404, detail="Event not initialized")

    session_id = payload.session_id
    if session_id is None:
        session_id = event.active_session_id
    if session_id is None:
        raise HTTPException(
            status_code=422, detail="No session_id given and no active session is set"
        )
    session_obj = db.get(TournamentSession, session_id)
    if session_obj is None:
        raise HTTPException(status_code=404, detail="Session not found")
    if qualification.is_finalized(session_obj) and payload.round_type != "practice":
        raise HTTPException(status_code=409, detail=qualification.FINALIZED_SCHEDULE_DETAIL)

    game_plugin = get_game_plugin_for_event(request, db)
    alliance_count = game_plugin.module.match_format()["alliance_count"]
    if len(payload.alliances) != alliance_count:
        raise HTTPException(
            status_code=422,
            detail=f"A match must have exactly {alliance_count} alliances",
        )
    if payload.division_id is not None and db.get(Division, payload.division_id) is None:
        raise HTTPException(status_code=404, detail="Division not found")
    if payload.field_id is not None:
        field = db.get(Field, payload.field_id)
        if field is None:
            raise HTTPException(status_code=404, detail="Field not found")
        if db.get(FieldSet, field.field_set_id).purpose == SKILLS:
            raise HTTPException(status_code=409, detail=SKILLS_SET_DETAIL)
    for alliance_payload in payload.alliances:
        for team_id in alliance_payload.team_ids:
            if db.get(Team, team_id) is None:
                raise HTTPException(
                    status_code=404, detail=f"Team {team_id} not found"
                )

    match = Match(
        session_id=session_id,
        division_id=payload.division_id,
        round_type=payload.round_type,
        match_number=payload.match_number,
        field_id=payload.field_id,
        scheduled_time=payload.scheduled_time,
    )
    db.add(match)
    db.flush()

    for alliance_payload in payload.alliances:
        alliance = Alliance(match_id=match.id, station=alliance_payload.station)
        db.add(alliance)
        db.flush()
        for team_id in alliance_payload.team_ids:
            db.add(AllianceTeam(alliance_id=alliance.id, team_id=team_id))

    db.commit()
    db.refresh(match)
    return _to_match_read(match, db)


@router.get("", response_model=list[MatchRead])
def list_matches(
    session_id: int = Depends(get_session_id),
    db: Session = Depends(get_db),
    _role: str = Depends(require_any_role),
) -> list[MatchRead]:
    matches = db.execute(
        select(Match).where(Match.session_id == session_id)
    ).scalars().all()
    return [_to_match_read(m, db) for m in matches]


@router.get("/{match_id}", response_model=MatchRead)
def get_match(
    match_id: int,
    db: Session = Depends(get_db),
    _role: str = Depends(require_any_role),
) -> MatchRead:
    match = db.get(Match, match_id)
    if match is None:
        raise HTTPException(status_code=404, detail="Match not found")
    return _to_match_read(match, db)


_ACTIVE_PHASES = {"countdown_autonomous", "autonomous", "countdown_driver", "driver"}


def _forget_timer(request_app, match_id: int) -> None:
    """Drops this match's entry from the timer registry.

    Only `cancel_auto_advance` ever removed one before, so a match that
    ran to completion naturally left a stale-but-harmless entry behind
    forever. Safe to call even in the (narrow) case where the entry has
    since been replaced by a newer timer: `_auto_advance_match`'s
    deadline-identity and `paused` guards make an un-cancelled timer a
    no-op on its own, so cancellation is an optimization here, never the
    thing correctness rests on."""
    request_app.state.match_timers.futures.pop(match_id, None)


async def _auto_advance_match(
    request_app, match_id: int, override_sleep_seconds: float | None = None
) -> None:
    """Sleeps until the current phase's deadline, then performs the
    automatic transition. `override_sleep_seconds` lets a caller sleep
    for less than the full phase duration — used by `resume_match`
    (which passes only the actual remaining time frozen at pause,
    never the full phase duration again) and by startup recovery for a
    match that was already partway through its current phase when the
    server went down. `start`/`start_driver` and the chained reschedule
    below always sleep the full duration, since those begin a phase
    from its start."""
    from tournament_server.models.event import Event as _Event

    # Read everything needed to decide how long to sleep, then close the
    # session *before* sleeping. A driver period can run 100+ seconds, and
    # holding a Session open across that only works today because SQLite's
    # default autocommit mode takes no lock for a bare SELECT — too
    # fragile to depend on.
    db = request_app.state.session_factory()
    try:
        match = db.get(Match, match_id)
        if match is None or match.paused:
            _forget_timer(request_app, match_id)
            return
        event_row = db.execute(select(_Event)).scalars().first()
        if event_row is None or event_row.game_plugin_name is None:
            # Mirrors _recover_in_flight_matches' defensive lookups in
            # app.py: an admin clearing the event's game plugin mid-match
            # must not blow up inside a background coroutine.
            logger.warning(
                "Auto-advance for match %s abandoned: no event row, or no "
                "game plugin selected for the event",
                match_id,
            )
            _forget_timer(request_app, match_id)
            return
        game_plugin = request_app.state.game_plugins.get(event_row.game_plugin_name)
        if game_plugin is None:
            logger.warning(
                "Auto-advance for match %s abandoned: game plugin %r is no "
                "longer registered",
                match_id,
                event_row.game_plugin_name,
            )
            _forget_timer(request_app, match_id)
            return
        match_format = game_plugin.module.match_format()

        # The identity of the deadline this timer is sleeping toward.
        # Everything that changes a match's phase out from under a sleeping
        # timer (reset, end, pause/resume, or a duplicate transition another
        # timer already applied) also changes or clears phase_deadline, so
        # re-checking it after waking makes every stale or duplicate timer
        # harmless — whether or not cancellation fired in time.
        sleeping_toward = match.phase_deadline

        if override_sleep_seconds is not None:
            sleep_seconds = override_sleep_seconds
        else:
            sleep_seconds = phase_duration_seconds(
                match.phase, match_format["autonomous_seconds"], match_format["driver_seconds"]
            )
    finally:
        db.close()

    if sleep_seconds is not None:
        await asyncio.sleep(sleep_seconds)

    rescheduled = False
    db = request_app.state.session_factory()
    try:
        match = db.get(Match, match_id)
        if match is None or match.paused:
            return
        if match.phase_deadline != sleeping_toward:
            return
        new_phase = next_auto_phase(match.phase)
        if new_phase is None:
            return
        match.phase = new_phase
        if new_phase in ("ended", "awaiting_driver"):
            match.phase_deadline = None
        else:
            next_duration = phase_duration_seconds(
                new_phase, match_format["autonomous_seconds"], match_format["driver_seconds"]
            )
            match.phase_deadline = utc_now() + dt.timedelta(seconds=next_duration)
        db.commit()

        broadcast_for_session(
            request_app,
            db,
            match.session_id,
            "match_phase_changed",
            {"match_id": match.id, "phase": match.phase, "phase_deadline": (
                match.phase_deadline.isoformat() if match.phase_deadline else None
            ), "ended_early": False},
        )
        live_scores.on_match_phase_changed(request_app, db, match)

        if new_phase in ("autonomous", "driver"):
            schedule_auto_advance(
                request_app, match.id, _auto_advance_match(request_app, match.id)
            )
            rescheduled = True
    finally:
        db.close()
        if not rescheduled:
            _forget_timer(request_app, match_id)


COMPLETED_CLOCK_DETAIL = "This match's score is submitted; its clock can't change."


def _refuse_clock_if_done(match: Match) -> None:
    """A submitted or not-played match's clock stays as it is, so the time
    left kept with its score can't change through a later clock action."""
    if match.status == qualification.NOT_PLAYED:
        raise HTTPException(status_code=409, detail=qualification.NOT_PLAYED_START_DETAIL)
    if match.status == "completed":
        raise HTTPException(status_code=409, detail=COMPLETED_CLOCK_DETAIL)


@router.post("/{match_id}/start", response_model=MatchRead)
def start_match(
    match_id: int,
    request: Request,
    db: Session = Depends(get_db),
    _role: str = Depends(require_scorer_or_referee),
) -> MatchRead:
    match = db.get(Match, match_id)
    if match is None:
        raise HTTPException(status_code=404, detail="Match not found")
    _refuse_clock_if_done(match)
    if match.phase != "not_started":
        raise HTTPException(
            status_code=409, detail=f"Match is not in not_started (currently {match.phase})"
        )
    field_set_id = displays.field_set_id_for_field(db, match.field_id)
    if field_set_id is not None and db.get(FieldSet, field_set_id).purpose == SKILLS:
        raise HTTPException(status_code=409, detail=SKILLS_SET_DETAIL)
    if field_set_id is not None and displays.running_match(db, field_set_id, exclude_id=match.id) is not None:
        raise HTTPException(status_code=409, detail="Another match is running on this field group.")
    plugin = get_game_plugin_for_event(request, db)
    match_format = plugin.module.match_format()
    match.phase = phase_after_start(match_format["autonomous_seconds"])
    match.ended_early = False
    match.remaining_seconds_at_end = None
    duration = phase_duration_seconds(
        match.phase, match_format["autonomous_seconds"], match_format["driver_seconds"]
    )
    match.phase_deadline = utc_now() + dt.timedelta(seconds=duration)
    switched = displays.on_match_started(db, field_set_id) if field_set_id is not None else []
    db.commit()
    db.refresh(match)

    broadcast_for_session(
        request.app, db, match.session_id, "match_phase_changed",
        {"match_id": match.id, "phase": match.phase, "phase_deadline": match.phase_deadline.isoformat(),
         "ended_early": match.ended_early},
    )
    live_scores.on_match_phase_changed(request.app, db, match)
    schedule_auto_advance(request.app, match.id, _auto_advance_match(request.app, match.id))
    for group_id in switched:
        broadcast_active_session(
            request.app, "display_changed", {"session_id": match.session_id, "group_id": group_id}
        )
    if field_set_id is not None:
        displays.notify_field_set_changed(request.app, field_set_id)

    return _to_match_read(match, db)


@router.post("/{match_id}/start-driver", response_model=MatchRead)
def start_driver(
    match_id: int,
    request: Request,
    db: Session = Depends(get_db),
    _role: str = Depends(require_scorer_or_referee),
) -> MatchRead:
    match = db.get(Match, match_id)
    if match is None:
        raise HTTPException(status_code=404, detail="Match not found")
    _refuse_clock_if_done(match)
    if match.phase != "awaiting_driver":
        raise HTTPException(
            status_code=409, detail=f"Match is not in awaiting_driver (currently {match.phase})"
        )
    plugin = get_game_plugin_for_event(request, db)
    match_format = plugin.module.match_format()
    match.phase = "countdown_driver"
    match.phase_deadline = utc_now() + dt.timedelta(seconds=phase_duration_seconds(
        "countdown_driver", match_format["autonomous_seconds"], match_format["driver_seconds"]
    ))
    db.commit()
    db.refresh(match)

    broadcast_for_session(
        request.app, db, match.session_id, "match_phase_changed",
        {"match_id": match.id, "phase": match.phase, "phase_deadline": match.phase_deadline.isoformat(),
         "ended_early": match.ended_early},
    )
    live_scores.on_match_phase_changed(request.app, db, match)
    schedule_auto_advance(request.app, match.id, _auto_advance_match(request.app, match.id))

    return _to_match_read(match, db)


@router.post("/{match_id}/pause", response_model=MatchRead)
def pause_match(
    match_id: int,
    request: Request,
    db: Session = Depends(get_db),
    _role: str = Depends(require_scorer_or_referee),
) -> MatchRead:
    match = db.get(Match, match_id)
    if match is None:
        raise HTTPException(status_code=404, detail="Match not found")
    _refuse_clock_if_done(match)
    # phase_deadline is always set alongside an active, unpaused phase
    # through the normal API — but a hand-edited or partially-recovered row
    # could contradict that, and a raw TypeError (500) from the arithmetic
    # below is a worse answer than the same clean 409 as any other
    # not-pausable state.
    if match.phase not in _ACTIVE_PHASES or match.paused or match.phase_deadline is None:
        raise HTTPException(status_code=409, detail="Match is not in an active, running phase")
    cancel_auto_advance(request.app, match.id)
    match.remaining_seconds_at_pause = (match.phase_deadline - utc_now()).total_seconds()
    match.phase_deadline = None
    match.paused = True
    db.commit()
    db.refresh(match)

    broadcast_for_session(
        request.app, db, match.session_id, "match_paused",
        {"match_id": match.id, "phase": match.phase, "remaining_seconds_at_pause": match.remaining_seconds_at_pause},
    )
    return _to_match_read(match, db)


@router.post("/{match_id}/resume", response_model=MatchRead)
def resume_match(
    match_id: int,
    request: Request,
    db: Session = Depends(get_db),
    _role: str = Depends(require_scorer_or_referee),
) -> MatchRead:
    match = db.get(Match, match_id)
    if match is None:
        raise HTTPException(status_code=404, detail="Match not found")
    _refuse_clock_if_done(match)
    if not match.paused:
        raise HTTPException(status_code=409, detail="Match is not paused")
    remaining = match.remaining_seconds_at_pause
    match.phase_deadline = utc_now() + dt.timedelta(seconds=remaining)
    match.remaining_seconds_at_pause = None
    match.paused = False
    db.commit()
    db.refresh(match)

    broadcast_for_session(
        request.app, db, match.session_id, "match_resumed",
        {"match_id": match.id, "phase": match.phase, "phase_deadline": match.phase_deadline.isoformat(),
         "ended_early": match.ended_early},
    )
    # Resume with only the actual remaining time, not the full phase
    # duration — the phase already ran partway before it was paused.
    schedule_auto_advance(
        request.app, match.id,
        _auto_advance_match(request.app, match.id, override_sleep_seconds=remaining),
    )

    return _to_match_read(match, db)


def _period_seconds_left(match: Match) -> int | None:
    """Whole seconds left on the period clock right now (rounded up, as the
    clock shows them), read the way pause reads them; None outside a period
    (a count-in or waiting for driver control), where no period clock runs."""
    if match.phase not in ("autonomous", "driver"):
        return None
    if match.paused:
        left = match.remaining_seconds_at_pause
    elif match.phase_deadline is not None:
        left = (match.phase_deadline - utc_now()).total_seconds()
    else:
        return None
    if left is None:
        return None
    return max(0, math.ceil(left - 1e-9))


@router.post("/{match_id}/end", response_model=MatchRead)
def end_match(
    match_id: int,
    request: Request,
    db: Session = Depends(get_db),
    _role: str = Depends(require_scorer_or_referee),
) -> MatchRead:
    match = db.get(Match, match_id)
    if match is None:
        raise HTTPException(status_code=404, detail="Match not found")
    if match.phase in ("not_started", "ended"):
        raise HTTPException(status_code=409, detail=f"Match cannot be ended from {match.phase}")
    cancel_auto_advance(request.app, match.id)
    # A match submitted (or marked not played) with its clock paused or
    # waiting for driver control still has to stop, or it would hold its
    # field group as running; its early-end record stays as it was, so the
    # time left kept with its score can't change.
    if match.status not in ("completed", qualification.NOT_PLAYED):
        match.remaining_seconds_at_end = _period_seconds_left(match)
        match.ended_early = True
    match.phase = "ended"
    match.phase_deadline = None
    match.paused = False
    match.remaining_seconds_at_pause = None
    db.commit()
    db.refresh(match)

    broadcast_for_session(
        request.app, db, match.session_id, "match_phase_changed",
        {"match_id": match.id, "phase": "ended", "phase_deadline": None, "ended_early": match.ended_early},
    )
    live_scores.on_match_phase_changed(request.app, db, match)
    return _to_match_read(match, db)


@router.post("/{match_id}/reset", response_model=MatchRead)
def reset_match(
    match_id: int,
    payload: MatchResetRequest,
    request: Request,
    db: Session = Depends(get_db),
    _role: str = Depends(require_scorer_or_referee),
) -> MatchRead:
    match = db.get(Match, match_id)
    if match is None:
        raise HTTPException(status_code=404, detail="Match not found")
    if match.status == "completed":
        raise HTTPException(status_code=409, detail="Cannot reset a completed match")

    cancel_auto_advance(request.app, match.id)

    if payload.scope == "section" and match.phase in ("countdown_driver", "driver"):
        new_phase = "awaiting_driver"
    elif payload.scope == "section" and match.phase in ("countdown_autonomous", "autonomous"):
        new_phase = "not_started"
    elif payload.scope == "section":
        raise HTTPException(
            status_code=409, detail=f"No section to reset from {match.phase}"
        )
    else:
        new_phase = "not_started"

    match.phase = new_phase
    match.ended_early = False
    match.remaining_seconds_at_end = None
    match.phase_deadline = None
    match.paused = False
    match.remaining_seconds_at_pause = None
    # The whole-match reset starts scoring over (spec §5.1); a section reset keeps the drafts.
    clears_drafts = payload.scope == "full"
    with drafts.DRAFT_WRITE_LOCK:
        if clears_drafts:
            drafts.delete_match_drafts(db, [match.id])
        db.commit()
    db.refresh(match)

    broadcast_for_session(
        request.app, db, match.session_id, "match_reset",
        {"match_id": match.id, "phase": match.phase},
    )
    if clears_drafts:
        drafts.broadcast_drafts_cleared(request.app, db, match)
    live_scores.on_match_phase_changed(request.app, db, match)
    return _to_match_read(match, db)
