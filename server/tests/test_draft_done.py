from __future__ import annotations

from device_helpers import paired_device
from display_helpers import score_match
from live_helpers import cooperative_setup, listening, patch_draft, scoring_setup, settle
from tournament_server.services.score_submission import SCORE_ALREADY_SUBMITTED_DETAIL


def _read(client, setup, side):
    alliances = client.get(f"/api/matches/{setup['match_id']}/draft").json()["alliances"]
    return next(entry for entry in alliances if entry["alliance_id"] == setup[side])


def test_mark_done_and_read_back(client):
    setup = scoring_setup(client)
    tablet = paired_device(client, role="scorer", name="Red Tablet")
    patch_draft(client, setup, "red", {"high_balls": 3}, headers=tablet["headers"])
    marked = patch_draft(client, setup, "red", {}, done=True, headers=tablet["headers"])
    assert marked.status_code == 200, marked.text
    assert (marked.json()["done"], marked.json()["done_by"]) == (True, "Red Tablet")
    read = _read(client, setup, "red")
    assert (read["done"], read["done_by"], read["data"]) == (True, "Red Tablet", {"high_balls": 3})
    blue = _read(client, setup, "blue")
    assert (blue["done"], blue["done_by"]) == (False, None)


def test_the_admin_is_recorded_as_admin(client):
    setup = scoring_setup(client)
    body = patch_draft(client, setup, "red", {}, done=True).json()
    assert (body["done"], body["done_by"]) == (True, "Admin")


def test_edit_clears_done(client):
    setup = scoring_setup(client)
    first = paired_device(client, role="scorer", name="Tablet A")
    second = paired_device(client, role="scorer", name="Tablet B")
    patch_draft(client, setup, "red", {"high_balls": 3}, done=True, headers=first["headers"])
    assert _read(client, setup, "red")["done"] is True
    edited = patch_draft(client, setup, "red", {"low_balls": 1}, headers=second["headers"]).json()
    assert (edited["done"], edited["done_by"]) == (False, None)
    assert _read(client, setup, "red")["done"] is False


def test_an_edit_that_also_sends_done_true_stays_done(client):
    setup = scoring_setup(client)
    body = patch_draft(client, setup, "red", {"high_balls": 2}, done=True).json()
    assert (body["done"], body["data"]) == (True, {"high_balls": 2})


def test_flag_change_clears_done(client):
    setup = scoring_setup(client)
    team_id = setup["teams"][0]
    patch_draft(client, setup, "red", {}, done=True)
    flagged = patch_draft(client, setup, "red", teams=[{"team_id": team_id, "no_show": True}]).json()
    assert (flagged["done"], flagged["done_by"]) == (False, None)


def test_an_empty_patch_leaves_done_alone(client):
    setup = scoring_setup(client)
    patch_draft(client, setup, "red", {}, done=True)
    body = patch_draft(client, setup, "red", {}).json()
    assert (body["done"], body["version"]) == (True, 2)


def test_done_patch_alone_creates_draft(client):
    setup = scoring_setup(client)
    body = patch_draft(client, setup, "red", {}, done=True).json()
    assert (body["version"], body["done"], body["data"]) == (1, True, {})


def test_unmark_done(client):
    setup = scoring_setup(client)
    patch_draft(client, setup, "red", {"high_balls": 1}, done=True)
    body = patch_draft(client, setup, "red", {}, done=False).json()
    assert (body["done"], body["done_by"], body["data"]) == (False, None, {"high_balls": 1})


def test_done_in_event_payload(client):
    setup = scoring_setup(client)
    with listening(client, "admin") as heard:
        assert patch_draft(client, setup, "red", {}, done=True).status_code == 200
        settle(client, heard)
    [event] = heard["admin"].events("score_draft_changed")
    assert (event["alliance_id"], event["done"], event["done_by"]) == (setup["red"], True, "Admin")


def test_cooperative_refuses_done(cooperative_client):
    client = cooperative_client
    setup = cooperative_setup(client)
    refused = patch_draft(client, setup, "red", {"objects_scored": 1}, done=True)
    assert refused.status_code == 422
    assert refused.json()["detail"] == "Done marks are for split scoring only."
    assert patch_draft(client, setup, "red", {"objects_scored": 1}, done=False).status_code == 422


def test_done_on_a_submitted_match_is_refused(client):
    setup = scoring_setup(client)
    score_match(client, setup["match"])
    refused = patch_draft(client, setup, "red", {}, done=True)
    assert refused.status_code == 409
    assert refused.json()["detail"] == SCORE_ALREADY_SUBMITTED_DETAIL
