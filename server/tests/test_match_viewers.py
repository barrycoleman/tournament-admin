from __future__ import annotations

from device_helpers import paired_device
from live_helpers import listening, patch_draft, scoring_setup, settle
from tournament_server.services.match_viewers import VIEWER_TTL_SECONDS, MatchViewers


def _viewing(client, setup, headers, method="post"):
    return getattr(client, method)(f"/api/matches/{setup['match_id']}/viewing", headers=headers)


def _status(client, setup, headers=None):
    response = client.get(f"/api/sessions/{setup['session_id']}/scoring-status", headers=headers)
    assert response.status_code == 200, response.text
    return response.json()


def test_viewing_records_device(client):
    setup = scoring_setup(client)
    tablet = paired_device(client, role="scorer")
    assert _viewing(client, setup, tablet["headers"]).status_code == 204
    assert _status(client, setup) == [
        {"match_id": setup["match_id"], "has_draft": False, "viewer_device_ids": [tablet["id"]]}
    ]


def test_repeat_viewing_no_event(client):
    setup = scoring_setup(client)
    tablet = paired_device(client, role="scorer")
    with listening(client, "admin") as heard:
        _viewing(client, setup, tablet["headers"])
        _viewing(client, setup, tablet["headers"])
        settle(client, heard)
    assert heard["admin"].events("match_viewers_changed") == [{"match_id": setup["match_id"]}]


def test_viewing_expires():
    viewers = MatchViewers()
    assert viewers.touch(1, 7, now=100.0) is True
    assert viewers.viewers(1, now=100.0 + VIEWER_TTL_SECONDS - 1) == [7]
    assert viewers.viewers(1, now=100.0 + 76) == []
    # An expired viewer coming back is a change again.
    assert viewers.touch(1, 7, now=200.0) is True


def test_touch_refreshes_expiry():
    viewers = MatchViewers()
    viewers.touch(1, 7, now=0.0)
    assert viewers.touch(1, 7, now=60.0) is False
    assert viewers.viewers(1, now=100.0) == [7]


def test_leave_removes():
    viewers = MatchViewers()
    viewers.touch(1, 7, now=0.0)
    viewers.touch(1, 8, now=0.0)
    assert viewers.leave(1, 7) is True
    assert viewers.leave(1, 7) is False
    assert viewers.viewers(1, now=1.0) == [8]
    assert viewers.clear(1) is True
    assert viewers.clear(1) is False


def test_leave_over_http(client):
    setup = scoring_setup(client)
    tablet = paired_device(client, role="referee")
    _viewing(client, setup, tablet["headers"])
    assert _viewing(client, setup, tablet["headers"], "delete").status_code == 204
    assert _status(client, setup)[0]["viewer_device_ids"] == []


def test_submit_clears_viewers(client):
    setup = scoring_setup(client)
    tablet = paired_device(client, role="scorer")
    _viewing(client, setup, tablet["headers"])
    patch_draft(client, setup, "red", {"high_balls": 1}, headers=tablet["headers"])
    patch_draft(client, setup, "blue", {"high_balls": 1}, headers=tablet["headers"])
    with listening(client, "scorer") as heard:
        submitted = client.post(
            f"/api/matches/{setup['match_id']}/submit", json={"force": True}, headers=tablet["headers"]
        )
        assert submitted.status_code == 200, submitted.text
        settle(client, heard)
    assert _status(client, setup)[0]["viewer_device_ids"] == []
    assert heard["scorer"].events("match_viewers_changed") == [{"match_id": setup["match_id"]}]


def test_status_lists_drafts_and_viewers(client):
    setup = scoring_setup(client)
    first = paired_device(client, role="scorer")
    second = paired_device(client, role="referee")
    _viewing(client, setup, first["headers"])
    _viewing(client, setup, second["headers"])
    patch_draft(client, setup, "red", {"high_balls": 1})
    for headers in (None, first["headers"], second["headers"]):
        rows = _status(client, setup, headers)
        assert len(rows) == 1
        assert rows[0]["match_id"] == setup["match_id"]
        assert rows[0]["has_draft"] is True
        assert sorted(rows[0]["viewer_device_ids"]) == sorted([first["id"], second["id"]])


def test_status_denied_to_a_display(client):
    setup = scoring_setup(client)
    display = paired_device(client, role="display_device")
    response = client.get(
        f"/api/sessions/{setup['session_id']}/scoring-status", headers=display["headers"]
    )
    assert response.status_code == 403


def test_viewing_roles(client):
    setup = scoring_setup(client)
    assert _viewing(client, setup, None).status_code == 403  # admin
    display = paired_device(client, role="display_device")
    assert _viewing(client, setup, display["headers"]).status_code == 403
    scorer = paired_device(client, role="scorer")
    assert _viewing(client, setup, scorer["headers"]).status_code == 204
    assert client.post("/api/matches/99999/viewing", headers=scorer["headers"]).status_code == 404


def test_event_sent_on_change_only(client):
    setup = scoring_setup(client)
    tablet = paired_device(client, role="scorer")
    other = paired_device(client, role="scorer")
    display_listener = "front_desk"
    with listening(client, "admin", "scorer", "referee", display_listener) as heard:
        _viewing(client, setup, tablet["headers"])  # change
        _viewing(client, setup, tablet["headers"])  # no change
        _viewing(client, setup, other["headers"])  # change
        _viewing(client, setup, tablet["headers"], "delete")  # change
        _viewing(client, setup, tablet["headers"], "delete")  # no change
        settle(client, heard)
    expected = [{"match_id": setup["match_id"]}] * 3
    for role in ("admin", "scorer", "referee"):
        assert heard[role].events("match_viewers_changed") == expected
    assert heard[display_listener].events("match_viewers_changed") == []
