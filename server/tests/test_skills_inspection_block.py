from __future__ import annotations

from inspection_helpers import clear_field_fail, field_fail, pass_team
from skills_helpers import record_attempt
from skills_run_helpers import skills_event, start_run

NOT_INSPECTED = "This team hasn't passed inspection."


def _run_url(event) -> str:
    return f"/api/fields/{event['set']['field_ids'][0]}/skills-run"


def test_skills_run_refused_when_not_passed(client):
    event = skills_event(client, inspection=True)
    team = event["teams"][0]
    refused = client.post(_run_url(event), json={"team_id": team})
    assert (refused.status_code, refused.json()["detail"]) == (409, NOT_INSPECTED)
    # A partial team is refused too, and so is a field-fail team.
    client.put(
        f"/api/sessions/{event['session_id']}/inspections/{team}",
        json={"action": "partial", "checked_keys": ["size"], "notes": ""},
    )
    assert client.post(_run_url(event), json={"team_id": team}).json()["detail"] == NOT_INSPECTED
    pass_team(client, event["session_id"], team)
    field_fail(client, event["session_id"], team)
    assert client.post(_run_url(event), json={"team_id": team}).json()["detail"] == NOT_INSPECTED


def test_skills_run_allowed_when_passed_or_off(client):
    event = skills_event(client, inspection=True)
    pass_team(client, event["session_id"], event["teams"][0])
    start_run(client, event["set"]["field_ids"][0], event["teams"][0])
    assert client.put("/api/event/inspection", json={"mode": "off"}).status_code == 200
    start_run(client, event["set"]["field_ids"][1], event["teams"][1])


def test_run_created_while_passed_submits_after_field_fail(client):
    event = skills_event(client, inspection=True)
    team, field_id = event["teams"][0], event["set"]["field_ids"][0]
    pass_team(client, event["session_id"], team)
    start_run(client, field_id, team)
    assert field_fail(client, event["session_id"], team).status_code == 200
    submitted = client.post(f"/api/fields/{field_id}/skills-run/submit", json={})
    assert submitted.status_code == 200, submitted.text


def test_admin_manual_attempt_not_blocked(client):
    event = skills_event(client, inspection=True)
    response = record_attempt(client, event["session_id"], event["teams"][0])
    assert response.status_code == 201, response.text
