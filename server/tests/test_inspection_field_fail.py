from __future__ import annotations

from device_helpers import paired_device
from inspection_helpers import GAME_KEYS, clear_field_fail, field_fail, pass_team, save, url
from skills_helpers import admin_token, create_event, create_session, next_event


def _setup(client):
    teams = create_event(client)
    return create_session(client, checked_in=teams[:2]), teams


def _detail(client, session_id, team_id) -> dict:
    return client.get(url(session_id, team_id)).json()


def test_referee_field_fail_and_clear(client):
    session_id, teams = _setup(client)
    referee = paired_device(client, role="referee", name="Ref 1")
    pass_team(client, session_id, teams[0])
    client.put(url(session_id, teams[0]), json={"action": "complete", "checked_keys": GAME_KEYS, "notes": "tidy"})

    failed = field_fail(client, session_id, teams[0], "over size", referee["headers"])
    assert failed.status_code == 200, failed.text
    body = failed.json()
    assert body["status"] == "field_fail"
    assert body["checked_keys"] == GAME_KEYS
    assert body["notes"] == "tidy\nField fail: over size"
    assert body["updated_by"] == "Ref 1"
    assert (body["history"][0]["action"], body["history"][0]["reason"]) == ("field_fail", "over size")
    assert body["history"][0]["status_after"] == "field_fail"

    cleared = clear_field_fail(client, session_id, teams[0], referee["headers"])
    assert cleared.status_code == 200, cleared.text
    assert cleared.json()["status"] == "passed"
    assert cleared.json()["history"][0]["action"] == "clear_field_fail"
    assert cleared.json()["history"][0]["reason"] is None


def test_field_fail_notes_start_clean_when_empty(client):
    session_id, teams = _setup(client)
    pass_team(client, session_id, teams[0])
    assert field_fail(client, session_id, teams[0], "  bent  ").json()["notes"] == "Field fail: bent"


def test_field_fail_keeps_notes_within_the_save_limit(client):
    session_id, teams = _setup(client)
    old = "a" * 1000 + "b" * 990
    saved = save(client, session_id, teams[0], "complete", GAME_KEYS, notes=old)
    assert saved.status_code == 200, saved.text
    reason = "r" * 200

    notes = field_fail(client, session_id, teams[0], reason).json()["notes"]

    line = f"Field fail: {reason}"
    assert len(notes) == 2000
    assert notes.endswith("\n" + line)
    assert notes == (old + "\n" + line)[-2000:]
    # The inspector can save the clamped notes back as they are.
    assert clear_field_fail(client, session_id, teams[0]).status_code == 200
    again = save(client, session_id, teams[0], "complete", GAME_KEYS, notes=notes)
    assert again.status_code == 200, again.text


def test_scorer_and_admin_can_field_fail(client):
    session_id, teams = _setup(client)
    scorer = paired_device(client, role="scorer", name="Scorer 1")
    pass_team(client, session_id, teams[0])
    pass_team(client, session_id, teams[1])
    by_scorer = field_fail(client, session_id, teams[0], "loose", scorer["headers"])
    assert (by_scorer.status_code, by_scorer.json()["updated_by"]) == (200, "Scorer 1")
    by_admin = field_fail(client, session_id, teams[1], "wide")
    assert (by_admin.status_code, by_admin.json()["updated_by"]) == (200, "Admin")
    assert clear_field_fail(client, session_id, teams[1]).status_code == 200


def test_field_fail_refusals(client):
    session_id, teams = _setup(client)
    inspector = paired_device(client, role="inspector")
    save(client, session_id, teams[0], "partial", ["size"])
    refused = field_fail(client, session_id, teams[0])
    assert (refused.status_code, refused.json()["detail"]) == (409, "Only a passed team can be marked field fail.")
    never = field_fail(client, session_id, teams[1])
    assert never.status_code == 409

    pass_team(client, session_id, teams[1])
    for reason in ("", "   ", "x" * 201):
        assert field_fail(client, session_id, teams[1], reason).status_code == 422
    assert client.post(url(session_id, teams[1], "/field-fail"), json={"reason": "a", "extra": 1}).status_code == 422
    assert field_fail(client, session_id, teams[1], headers=inspector["headers"]).status_code == 403
    assert clear_field_fail(client, session_id, teams[1], inspector["headers"]).status_code == 403

    cleared = clear_field_fail(client, session_id, teams[1])
    assert (cleared.status_code, cleared.json()["detail"]) == (409, "This team isn't marked field fail.")
    assert clear_field_fail(client, session_id, teams[0]).status_code == 409


def test_field_fail_needs_check_in_and_inspection_on(client):
    session_id, teams = _setup(client)
    assert field_fail(client, session_id, teams[2]).json()["detail"] == "This team isn't checked in for this session."
    assert clear_field_fail(client, session_id, teams[2]).json()["detail"] == "This team isn't checked in for this session."
    assert field_fail(client, session_id, 999).status_code == 404
    assert field_fail(client, 999, teams[0]).status_code == 404
    assert client.put("/api/event/inspection", json={"mode": "off"}).status_code == 200
    assert field_fail(client, session_id, teams[0]).json()["detail"] == "Inspection is off."
    assert clear_field_fail(client, session_id, teams[0]).json()["detail"] == "Inspection is off."


def test_reinspect_after_field_fail(client):
    session_id, teams = _setup(client)
    inspector = paired_device(client, role="inspector")
    pass_team(client, session_id, teams[0])
    field_fail(client, session_id, teams[0])
    done = save(client, session_id, teams[0], "complete", GAME_KEYS, headers=inspector["headers"])
    assert done.json()["status"] == "passed"
    field_fail(client, session_id, teams[0])
    part = save(client, session_id, teams[0], "partial", ["size"], headers=inspector["headers"])
    assert part.json()["status"] == "partial"


def test_field_fail_broadcasts(client):
    session_id, teams = _setup(client)
    pass_team(client, session_id, teams[0])
    with client.websocket_connect(f"/ws/session/{session_id}?token={admin_token(client)}") as socket:
        assert field_fail(client, session_id, teams[0]).status_code == 200
        message = next_event(socket, "inspection_changed")
        assert message["data"] == {"session_id": session_id, "team_id": teams[0]}
