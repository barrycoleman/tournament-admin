"""Only an admin can change a submitted score: paired scorer and referee
devices are refused on a submitted match and on a submitted skills attempt."""
from __future__ import annotations

import pytest

from device_helpers import paired_device
from display_helpers import score_match
from live_helpers import cooperative_setup, patch_draft, scoring_setup
from skills_helpers import create_event, create_session, enable_skills, record_attempt

SCORE = {"data": {"high_balls": 2, "low_balls": 0, "parked": False, "auto_winner": "tie"}}


def _scores(client, match_id: int) -> list[int]:
    scores = [s for s in client.get("/api/scores").json() if s["match_id"] == match_id]
    return [s["score"] for s in sorted(scores, key=lambda s: s["alliance_id"])]


@pytest.mark.parametrize("role", ["scorer", "referee"])
def test_a_device_cannot_change_a_submitted_match(client, role):
    setup = scoring_setup(client)
    score_match(client, setup["match"])
    before = _scores(client, setup["match_id"])
    device = paired_device(client, role=role)
    headers = device["headers"]
    match_url = f"/api/matches/{setup['match_id']}"
    refused = [
        client.post(f"{match_url}/alliances/{setup['red']}/score", json=SCORE, headers=headers),
        patch_draft(client, setup, "red", {"high_balls": 1}, headers=headers),
        client.post(f"{match_url}/submit", json={}, headers=headers),
        patch_draft(client, setup, "red", {}, done=True, headers=headers),
    ]
    assert [r.status_code for r in refused] == [409, 409, 409, 409], [r.text for r in refused]
    assert _scores(client, setup["match_id"]) == before
    # The admin can still correct the score.
    corrected = client.post(f"{match_url}/alliances/{setup['red']}/score", json=SCORE)
    assert corrected.status_code == 200, corrected.text
    assert _scores(client, setup["match_id"]) != before


@pytest.mark.parametrize("role", ["scorer", "referee"])
def test_a_device_cannot_change_a_submitted_skills_attempt(client, role):
    teams = create_event(client)
    session_id = create_session(client, checked_in=teams[:2])
    enable_skills(client)
    created = record_attempt(client, session_id, teams[0], objects=5)
    assert created.status_code == 201, created.text
    attempt_id = created.json()["id"]
    score = created.json()["score"]
    headers = paired_device(client, role=role)["headers"]
    url = f"/api/skills/attempts/{attempt_id}"
    changed = client.put(url, json={"data": {"objects_scored": 9}}, headers=headers)
    deleted = client.delete(url, headers=headers)
    assert (changed.status_code, deleted.status_code) == (403, 403)
    listed = client.get(f"/api/sessions/{session_id}/skills/attempts").json()
    assert [(a["id"], a["score"]) for a in listed] == [(attempt_id, score)]
    # The admin can.
    assert client.put(url, json={"data": {"objects_scored": 9}}).status_code == 200
    assert client.delete(url).status_code == 204


def test_a_cooperative_submit_writes_both_records_once(cooperative_client):
    client = cooperative_client
    setup = cooperative_setup(client)
    first = paired_device(client, role="scorer", name="First")
    second = paired_device(client, role="scorer", name="Second")
    patch_draft(client, setup, "red", {"objects_scored": 10}, headers=first["headers"])
    url = f"/api/matches/{setup['match_id']}/submit"
    assert client.post(url, json={}, headers=first["headers"]).status_code == 200
    assert _scores(client, setup["match_id"]) == [20, 20]
    refused = client.post(url, json={}, headers=second["headers"])
    assert refused.status_code == 409, refused.text
    assert _scores(client, setup["match_id"]) == [20, 20]
