"""Shared calls for the inspection tests that need a passed or failed team."""
from __future__ import annotations

GAME_KEYS = ["size", "weight", "number"]


def url(session_id: int, team_id: int, tail: str = "") -> str:
    return f"/api/sessions/{session_id}/inspections/{team_id}{tail}"


def save(client, session_id, team_id, action, keys=(), notes="", headers=None):
    return client.put(
        url(session_id, team_id),
        json={"action": action, "checked_keys": list(keys), "notes": notes},
        headers=headers or {},
    )


def pass_team(client, session_id, team_id, headers=None) -> None:
    response = save(client, session_id, team_id, "complete", GAME_KEYS, headers=headers)
    assert response.status_code == 200, response.text


def field_fail(client, session_id, team_id, reason="over size", headers=None):
    return client.post(url(session_id, team_id, "/field-fail"), json={"reason": reason}, headers=headers or {})


def clear_field_fail(client, session_id, team_id, headers=None):
    return client.post(url(session_id, team_id, "/clear-field-fail"), headers=headers or {})
