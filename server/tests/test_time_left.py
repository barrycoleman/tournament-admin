"""Time left at an early End is kept with the submitted match score or skills
attempt, so it survives the timer being reset afterwards."""
from __future__ import annotations

import datetime as dt

import pytest

from display_helpers import add_match
from live_helpers import DRAFT, patch_draft, scoring_setup
from skills_run_helpers import run_length, skills_event, start_run
from tournament_server.db import utc_now
from tournament_server.models.match import Match
from tournament_server.models.scoring_draft import SkillsRun, SkillsSetTimer


def _force_clock(client, match_id: int, **columns) -> None:
    with client.app.state.session_factory() as db:
        match = db.get(Match, match_id)
        for name, value in columns.items():
            setattr(match, name, value)
        db.commit()


def _end_with(client, setup: dict, seconds_left: float) -> None:
    """Starts the match and ends it early with about `seconds_left` on the clock."""
    match_id = setup["match_id"]
    assert client.post(f"/api/matches/{match_id}/start").status_code == 200
    _force_clock(client, match_id, phase="driver", phase_deadline=utc_now() + dt.timedelta(seconds=seconds_left - 0.5))
    ended = client.post(f"/api/matches/{match_id}/end").json()
    assert (ended["ended_early"], ended["remaining_seconds_at_end"]) == (True, seconds_left)


def _submit_drafts(client, setup: dict) -> None:
    assert patch_draft(client, setup, "red", DRAFT).status_code == 200
    assert patch_draft(client, setup, "blue", DRAFT).status_code == 200
    submitted = client.post(f"/api/matches/{setup['match_id']}/submit", json={})
    assert submitted.status_code == 200, submitted.text


def _finish(client, match_id: int):
    return client.get(f"/api/matches/{match_id}").json()["seconds_left_at_finish"]


def test_match_finish_keeps_time_left_after_early_end(client):
    setup = scoring_setup(client)
    _end_with(client, setup, 7)
    _submit_drafts(client, setup)
    body = client.get(f"/api/matches/{setup['match_id']}").json()
    assert (body["status"], body["seconds_left_at_finish"]) == ("completed", 7)


def test_match_finish_null_when_clock_ran_out(client):
    setup = scoring_setup(client)
    client.post(f"/api/matches/{setup['match_id']}/start")
    _force_clock(client, setup["match_id"], phase="ended", phase_deadline=None, ended_early=False)
    _submit_drafts(client, setup)
    assert _finish(client, setup["match_id"]) is None


def test_match_finish_survives_timer_reset(client):
    setup = scoring_setup(client)
    _end_with(client, setup, 7)
    _submit_drafts(client, setup)
    # A completed match can't be reset, and its kept time stays either way.
    reset = client.post(f"/api/matches/{setup['match_id']}/reset", json={"scope": "section"})
    assert reset.status_code == 409
    assert _finish(client, setup["match_id"]) == 7
    # Even if the live timer columns were cleared, the kept value stays.
    _force_clock(client, setup["match_id"], ended_early=False, remaining_seconds_at_end=None)
    assert _finish(client, setup["match_id"]) == 7


def test_admin_score_sets_finish_when_ended_early(client):
    setup = scoring_setup(client)
    _end_with(client, setup, 12)
    for alliance_id in (setup["red"], setup["blue"]):
        scored = client.post(
            f"/api/matches/{setup['match_id']}/alliances/{alliance_id}/score", json={"data": DRAFT}
        )
        assert scored.status_code in (200, 201), scored.text
    body = client.get(f"/api/matches/{setup['match_id']}").json()
    assert (body["status"], body["seconds_left_at_finish"]) == ("completed", 12)


def test_admin_correction_keeps_finish_when_timer_was_cleared(client):
    setup = scoring_setup(client)
    _end_with(client, setup, 12)
    _submit_drafts(client, setup)
    _force_clock(client, setup["match_id"], ended_early=False, remaining_seconds_at_end=None)
    corrected = client.post(
        f"/api/matches/{setup['match_id']}/alliances/{setup['red']}/score", json={"data": DRAFT}
    )
    assert corrected.status_code in (200, 201), corrected.text
    assert _finish(client, setup["match_id"]) == 12


@pytest.fixture
def event(client):
    return skills_event(client, attempts={"autonomous": 3, "driver": 3})


def _skills_submit(client, field_id: int) -> dict:
    client.patch(f"/api/fields/{field_id}/skills-run/draft", json={"changes": {"objects_scored": 5}})
    submitted = client.post(f"/api/fields/{field_id}/skills-run/submit", json={})
    assert submitted.status_code == 200, submitted.text
    return submitted.json()


def _set_deadline(client, model, seconds_left: float, **where) -> None:
    from sqlalchemy import select

    with client.app.state.session_factory() as db:
        row = db.execute(select(model).filter_by(**where)).scalars().one()
        row.deadline = utc_now() + dt.timedelta(seconds=seconds_left - 0.5)
        if hasattr(row, "count_in_until"):
            row.count_in_until = None  # a skills timer well past its count-in
        db.commit()


def test_skills_attempt_keeps_time_left_from_run_on_its_own_timer(client, event):
    field_id = event["set"]["field_ids"][0]
    start_run(client, field_id, event["teams"][0], skills_type="driver", follows_set=False)
    assert client.post(f"/api/fields/{field_id}/skills-run/start").status_code == 200
    _set_deadline(client, SkillsRun, 53, field_id=field_id)
    ended = client.post(f"/api/fields/{field_id}/skills-run/end").json()
    assert ended["remaining_seconds"] == 53
    assert _skills_submit(client, field_id)["seconds_left"] == 53


def test_skills_attempt_keeps_time_left_from_run_following_set(client, event):
    field_id = event["set"]["field_ids"][0]
    start_run(client, field_id, event["teams"][0])
    assert client.post(f"/api/field-sets/{event['set']['id']}/skills-timer/start").status_code == 200
    _set_deadline(client, SkillsSetTimer, 53, field_set_id=event["set"]["id"])
    assert client.post(f"/api/field-sets/{event['set']['id']}/skills-timer/end").status_code == 200
    assert _skills_submit(client, field_id)["seconds_left"] == 53


def test_skills_attempt_time_left_null_when_timer_ran_out(client, event):
    field_id = event["set"]["field_ids"][0]
    start_run(client, field_id, event["teams"][0], skills_type="driver", follows_set=False)
    client.post(f"/api/fields/{field_id}/skills-run/start")
    _set_deadline(client, SkillsRun, -5, field_id=field_id)
    assert _skills_submit(client, field_id)["seconds_left"] is None


def test_admin_attempt_seconds_left_optional(client, event):
    url = f"/api/sessions/{event['session_id']}/skills/attempts"
    body = {"team_id": event["teams"][0], "skills_type": "autonomous", "data": {"objects_scored": 2, "parked": False}}
    created = client.post(url, json={**body, "seconds_left": 5})
    assert created.status_code == 201, created.text
    assert created.json()["seconds_left"] == 5
    attempt_id = created.json()["id"]
    updated = client.put(f"/api/skills/attempts/{attempt_id}", json={"data": body["data"], "seconds_left": None})
    assert (updated.status_code, updated.json()["seconds_left"]) == (200, None)
    kept = client.put(f"/api/skills/attempts/{attempt_id}", json={"data": body["data"], "seconds_left": 9}).json()
    assert kept["seconds_left"] == 9
    assert client.put(f"/api/skills/attempts/{attempt_id}", json={"data": body["data"]}).json()["seconds_left"] == 9
    assert client.post(url, json={**body, "seconds_left": -1}).status_code == 422
    assert client.post(url, json=body).json()["seconds_left"] is None


@pytest.mark.parametrize("status", ["completed", "not_played"])
def test_clock_actions_refused_once_match_is_done(client, status):
    """A submitted (or not played) match's clock can't start or move on, and
    End only stops it, so its kept time left can't change through a later End
    and an admin correction."""
    setup = scoring_setup(client)
    match_id = setup["match_id"]
    url = f"/api/matches/{match_id}"
    if status == "completed":
        _submit_drafts(client, setup)
    else:
        _force_clock(client, match_id, status="not_played")
    # Not started yet.
    assert client.post(f"{url}/start").status_code == 409
    # Still running when it was done.
    _force_clock(client, match_id, phase="driver", phase_deadline=utc_now() + dt.timedelta(seconds=30))
    assert client.post(f"{url}/pause").status_code == 409
    _force_clock(client, match_id, paused=True, phase_deadline=None, remaining_seconds_at_pause=30.0)
    assert client.post(f"{url}/resume").status_code == 409
    _force_clock(client, match_id, phase="awaiting_driver", paused=False, remaining_seconds_at_pause=None)
    assert client.post(f"{url}/start-driver").status_code == 409
    # End stops it without recording an early end.
    _force_clock(client, match_id, phase="driver", phase_deadline=utc_now() + dt.timedelta(seconds=30))
    ended = client.post(f"{url}/end")
    assert ended.status_code == 200, ended.text
    body = ended.json()
    assert (body["phase"], body["ended_early"], body["remaining_seconds_at_end"]) == ("ended", False, None)
    if status == "completed":
        corrected = client.post(f"{url}/alliances/{setup['red']}/score", json={"data": DRAFT})
        assert corrected.status_code in (200, 201), corrected.text
        assert _finish(client, match_id) is None


def test_end_settles_a_match_submitted_while_paused_and_frees_its_field_group(client):
    setup = scoring_setup(client)
    match_id = setup["match_id"]
    url = f"/api/matches/{match_id}"
    # Started, paused, then submitted while paused.
    assert client.post(f"{url}/start").status_code == 200
    _force_clock(client, match_id, phase="driver", phase_deadline=utc_now() + dt.timedelta(seconds=40.5))
    assert client.post(f"{url}/pause").status_code == 200
    _submit_drafts(client, setup)
    before = client.get(url).json()
    assert (before["status"], before["paused"]) == ("completed", True)

    # Another match in the same field group can't start while this one holds it.
    other = add_match(client, setup["session_id"], setup["field_set"]["field_ids"][1], 2, setup["teams"])
    assert client.post(f"/api/matches/{other['id']}/start").status_code == 409

    ended = client.post(f"{url}/end")
    assert ended.status_code == 200, ended.text
    after = ended.json()
    assert (after["phase"], after["paused"], after["phase_deadline"]) == ("ended", False, None)
    for key in ("ended_early", "remaining_seconds_at_end", "seconds_left_at_finish"):
        assert after[key] == before[key], key
    assert client.post(f"/api/matches/{other['id']}/start").status_code == 200


def test_admin_attempt_seconds_left_at_most_run_length(client, event):
    url = f"/api/sessions/{event['session_id']}/skills/attempts"
    body = {"team_id": event["teams"][0], "skills_type": "autonomous", "data": {"objects_scored": 2, "parked": False}}
    limit = run_length(client, "autonomous")
    created = client.post(url, json={**body, "seconds_left": limit})
    assert created.status_code == 201, created.text
    too_long = client.post(url, json={**body, "seconds_left": limit + 1})
    assert too_long.status_code == 422, too_long.text
    assert str(limit) in too_long.json()["detail"]
    attempt_id = created.json()["id"]
    updated = client.put(f"/api/skills/attempts/{attempt_id}", json={"data": body["data"], "seconds_left": limit + 1})
    assert updated.status_code == 422, updated.text
    assert client.get(url).json()[0]["seconds_left"] == limit
