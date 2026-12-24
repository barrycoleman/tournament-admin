from __future__ import annotations

import datetime as dt

import pytest
from sqlalchemy import select

from device_helpers import paired_device
from live_helpers import listening, scoring_setup, settle
from display_helpers import score_match
from tournament_server.db import utc_now
from tournament_server.models.violation import TeamNote, Violation


@pytest.fixture()
def setup(client):
    data = scoring_setup(client)
    types = {t["label"]: t for t in client.get("/api/violation-types").json()}
    data["crossing"] = types["Crossing the line"]  # threshold 3
    data["pinning"] = types["Pinning"]  # threshold 2
    data["ref"] = paired_device(client, "referee", "Ref One")
    data["ref2"] = paired_device(client, "referee", "Ref Two")
    data["scorer"] = paired_device(client, "scorer", "Scorer One")
    data["team"] = data["teams"][0]
    return data


def post(client, s, headers=None, **body):
    body.setdefault("team_id", s["team"])
    return client.post("/api/violations", json=body, headers=headers or s["ref"]["headers"])


def minor(client, s, kind="crossing", **extra):
    response = post(client, s, level="minor", type_id=s[kind]["id"], **extra)
    assert response.status_code == 201, response.text
    return response.json()


def summary(client, s, team=None):
    team = team or s["team"]
    body = client.get(f"/api/matches/{s['match_id']}/violations-summary").json()
    return next(t["summary"] for t in body["teams"] if t["team_id"] == team)


def test_referee_records_minor(client, setup):
    body = minor(client, setup, match_id=setup["match_id"], note="  pushed  ")
    v = body["violation"]
    assert v["recorded_by"] == "Ref One"
    assert v["session_id"] == setup["session_id"]
    assert v["match_id"] == setup["match_id"]
    assert v["type_label"] == "Crossing the line"
    assert v["note"] == "pushed" and v["can_edit"] is True
    assert body["escalation"] is None


def test_session_falls_back_to_active_session(client, setup):
    assert minor(client, setup)["violation"]["session_id"] == setup["session_id"]


def test_third_minor_prompts_escalation(client, setup):
    minor(client, setup)
    assert minor(client, setup)["escalation"] is None
    escalation = minor(client, setup)["escalation"]
    assert escalation == {
        "type_id": setup["crossing"]["id"],
        "type_label": "Crossing the line",
        "count": 3,
        "threshold": 3,
    }


def test_make_major_resets_count(client, setup):
    for _ in range(3):
        minor(client, setup)
    response = post(client, setup, level="major", type_id=setup["crossing"]["id"], escalated_from_count=3)
    assert response.status_code == 201 and response.json()["escalation"] is None
    s = summary(client, setup)
    assert s["minors"] == [
        {"type_id": setup["crossing"]["id"], "label": "Crossing the line", "count": 0, "total": 3, "threshold": 3}
    ]
    assert s["majors"] == [{"type_id": setup["crossing"]["id"], "label": "Crossing the line", "count": 1}]


def test_keep_as_minor_prompts_again(client, setup):
    for _ in range(3):
        minor(client, setup)
    assert minor(client, setup)["escalation"]["count"] == 4


def test_second_make_major_refused(client, setup):
    for _ in range(3):
        minor(client, setup)
    major = dict(level="major", type_id=setup["crossing"]["id"], escalated_from_count=3)
    assert post(client, setup, **major).status_code == 201
    second = post(client, setup, headers=setup["ref2"]["headers"], **major)
    assert second.status_code == 409
    assert second.json()["detail"] == "Already made a major."


def test_escalated_from_count_only_with_major(client, setup):
    response = post(client, setup, level="minor", type_id=setup["crossing"]["id"], escalated_from_count=3)
    assert response.status_code == 422


def test_yellow_card_without_type(client, setup):
    body = post(client, setup, level="yellow_card", note="unsafe").json()
    assert body["violation"]["type_id"] is None and body["violation"]["type_label"] is None
    assert body["escalation"] is None
    assert summary(client, setup)["yellow_cards"] == 1


def test_minor_requires_type(client, setup):
    assert post(client, setup, level="minor").status_code == 422
    assert post(client, setup, level="major").status_code == 422


def test_unknown_ids_are_404_and_archived_type_422(client, setup):
    assert post(client, setup, level="minor", type_id=9999).status_code == 404
    assert post(client, setup, level="minor", type_id=setup["crossing"]["id"], team_id=9999).status_code == 404
    assert post(client, setup, level="minor", type_id=setup["crossing"]["id"], match_id=9999).status_code == 404
    kept = minor(client, setup)["violation"]
    client.patch(f"/api/violation-types/{setup['crossing']['id']}", json={"archived": True})
    archived = post(client, setup, level="minor", type_id=setup["crossing"]["id"])
    assert archived.status_code == 422 and archived.json()["detail"] == "That type is archived."
    listed = client.get("/api/violations", params={"team_id": setup["team"]}).json()
    assert listed[0]["id"] == kept["id"] and listed[0]["type_label"] == "Crossing the line"
    # an existing entry keeps its archived type when only the note changes
    assert client.patch(f"/api/violations/{kept['id']}", json={"note": "x"}).status_code == 200


def test_list_filters_newest_first(client, setup):
    first = minor(client, setup)["violation"]
    second = minor(client, setup, "pinning")["violation"]
    other = post(client, setup, team_id=setup["teams"][1], level="yellow_card").json()["violation"]
    rows = client.get("/api/violations").json()
    assert [r["id"] for r in rows] == [other["id"], second["id"], first["id"]]
    only = client.get("/api/violations", params={"type_id": setup["pinning"]["id"]}).json()
    assert [r["id"] for r in only] == [second["id"]]
    by_level = client.get("/api/violations", params={"level": "yellow_card"}).json()
    assert [r["id"] for r in by_level] == [other["id"]]


def test_patch_changes_level_type_note(client, setup):
    v = minor(client, setup)["violation"]
    r = client.patch(
        f"/api/violations/{v['id']}", json={"type_id": setup["pinning"]["id"], "note": ""}
    )
    assert r.status_code == 200
    assert r.json()["type_label"] == "Pinning" and r.json()["note"] is None
    assert client.patch(f"/api/violations/{v['id']}", json={"level": "yellow_card", "type_id": None}).status_code == 200
    assert client.patch(f"/api/violations/{v['id']}", json={"level": "major"}).status_code == 422
    assert client.patch("/api/violations/9999", json={"note": "x"}).status_code == 404


def test_edit_window(client, setup, monkeypatch):
    v = minor(client, setup)["violation"]
    start = utc_now()
    url = f"/api/violations/{v['id']}"

    def at(minutes):
        monkeypatch.setattr(
            "tournament_server.routers.violations.utc_now", lambda: start + dt.timedelta(minutes=minutes)
        )

    at(9)
    assert client.patch(url, json={"note": "a"}, headers=setup["ref"]["headers"]).status_code == 200
    at(11)
    late = client.patch(url, json={"note": "b"}, headers=setup["ref"]["headers"])
    assert late.status_code == 403 and late.json()["detail"] == "Only an admin can change this now."
    assert client.delete(url, headers=setup["ref"]["headers"]).status_code == 403
    at(1)
    other = client.patch(url, json={"note": "c"}, headers=setup["ref2"]["headers"])
    assert other.status_code == 403
    at(11)
    assert client.patch(url, json={"note": "d"}).status_code == 200
    assert client.delete(url).status_code == 204


def test_delete_lowers_count(client, setup):
    ids = [minor(client, setup)["violation"]["id"] for _ in range(2)]
    assert client.delete(f"/api/violations/{ids[0]}", headers=setup["ref"]["headers"]).status_code == 204
    assert summary(client, setup)["minors"][0]["count"] == 1


def test_scorer_cannot_write_anything(client, setup):
    h = setup["scorer"]["headers"]
    v = minor(client, setup)["violation"]
    n = client.post(f"/api/teams/{setup['team']}/notes", json={"text": "hi"}).json()
    assert post(client, setup, headers=h, level="yellow_card").status_code == 403
    assert client.patch(f"/api/violations/{v['id']}", json={"note": "x"}, headers=h).status_code == 403
    assert client.delete(f"/api/violations/{v['id']}", headers=h).status_code == 403
    assert client.post(f"/api/teams/{setup['team']}/notes", json={"text": "x"}, headers=h).status_code == 403
    assert client.patch(f"/api/team-notes/{n['id']}", json={"text": "x"}, headers=h).status_code == 403
    assert client.delete(f"/api/team-notes/{n['id']}", headers=h).status_code == 403
    assert client.post("/api/violation-types", json={"label": "Z"}, headers=h).status_code == 403
    assert client.get("/api/violations", headers=h).status_code == 200
    assert client.get(f"/api/teams/{setup['team']}/notes", headers=h).status_code == 200
    assert client.get(f"/api/matches/{setup['match_id']}/violations-summary", headers=h).status_code == 200
    listed = client.get("/api/violations", headers=h).json()
    assert listed[0]["can_edit"] is False


def test_judge_cannot_read(client, setup):
    judge = paired_device(client, "judge", "Judge")["headers"]
    assert client.get("/api/violations", headers=judge).status_code == 403
    assert client.get("/api/violations/summary", headers=judge).status_code == 403
    assert client.get(f"/api/teams/{setup['team']}/notes", headers=judge).status_code == 403
    assert client.get(f"/api/matches/{setup['match_id']}/violations-summary", headers=judge).status_code == 403


def test_display_reads_summary_only(client, setup):
    display = paired_device(client, "display_device", "TV")["headers"]
    minor(client, setup)
    post(client, setup, level="yellow_card")
    ids = ",".join(str(t) for t in setup["teams"][:2])
    response = client.get("/api/violations/summary", params={"team_ids": ids}, headers=display)
    assert response.status_code == 200
    assert response.json() == [
        {"team_id": setup["teams"][0], "yellow_cards": 1, "majors": 0, "minors": 1, "current_minors": 1, "at_limit": False},
        {"team_id": setup["teams"][1], "yellow_cards": 0, "majors": 0, "minors": 0, "current_minors": 0, "at_limit": False},
    ]
    assert client.get("/api/violations", headers=display).status_code == 403
    assert client.get(f"/api/matches/{setup['match_id']}/violations-summary", headers=display).status_code == 403
    assert client.get("/api/violations/summary", params={"team_ids": "x"}).status_code == 422


def test_totals_carry_current_minors(client, setup):
    minor(client, setup); minor(client, setup); minor(client, setup, "pinning")
    post(client, setup, level="major", type_id=setup["crossing"]["id"])
    minor(client, setup)
    row = client.get("/api/violations/summary", params={"team_ids": str(setup["team"])}).json()[0]
    assert row == {
        "team_id": setup["team"], "yellow_cards": 0, "majors": 1, "minors": 4, "current_minors": 2, "at_limit": False,
    }


def test_totals_carry_at_limit(client, setup):
    def at_limit():
        return client.get("/api/violations/summary", params={"team_ids": str(setup["team"])}).json()[0]["at_limit"]

    pinning = setup["pinning"]["id"]  # threshold 2
    minor(client, setup, "pinning")
    assert at_limit() is False
    minor(client, setup, "pinning")
    assert at_limit() is True
    # over the threshold still counts as at the limit
    minor(client, setup, "pinning")
    assert at_limit() is True
    post(client, setup, level="major", type_id=pinning)
    assert at_limit() is False
    # an archived type no longer counts, even when its minors reached the threshold
    minor(client, setup, "pinning")
    minor(client, setup, "pinning")
    assert at_limit() is True
    client.patch(f"/api/violation-types/{pinning}", json={"archived": True})
    assert at_limit() is False


def test_match_summary_shape(client, setup):
    minor(client, setup)
    minor(client, setup, "pinning")
    client.post(f"/api/teams/{setup['team']}/notes", json={"text": "first"})
    latest = client.post(f"/api/teams/{setup['team']}/notes", json={"text": "second"}).json()
    body = client.get(f"/api/matches/{setup['match_id']}/violations-summary").json()
    assert body["match_id"] == setup["match_id"]
    assert [t["team_id"] for t in body["teams"]] == setup["teams"]
    assert [t["alliance_id"] for t in body["teams"]] == [setup["red"]] * 2 + [setup["blue"]] * 2
    first = body["teams"][0]["summary"]
    assert [m["label"] for m in first["minors"]] == ["Crossing the line", "Pinning"]
    assert first["minors"][1] == {
        "type_id": setup["pinning"]["id"], "label": "Pinning", "count": 1, "total": 1, "threshold": 2,
    }
    assert first["note_count"] == 2 and first["latest_note"]["id"] == latest["id"]
    empty = body["teams"][1]["summary"]
    assert empty["minors"] == [] and empty["majors"] == [] and empty["yellow_cards"] == 0
    assert empty["latest_note"] is None and empty["note_count"] == 0
    assert client.get("/api/matches/9999/violations-summary").status_code == 404


def test_notes_crud_and_permissions(client, setup, monkeypatch):
    team = setup["team"]
    created = client.post(
        f"/api/teams/{team}/notes",
        json={"text": " arm loose ", "match_id": setup["match_id"]},
        headers=setup["ref"]["headers"],
    )
    assert created.status_code == 201, created.text
    note = created.json()
    assert note["text"] == "arm loose" and note["recorded_by"] == "Ref One" and note["can_edit"] is True
    assert client.post(f"/api/teams/{team}/notes", json={"text": ""}).status_code == 422
    assert client.post(f"/api/teams/{team}/notes", json={"text": "x" * 1001}).status_code == 422
    assert client.post("/api/teams/9999/notes", json={"text": "x"}).status_code == 404
    assert client.get(f"/api/teams/{team}/notes").json()[0]["id"] == note["id"]
    url = f"/api/team-notes/{note['id']}"
    assert client.patch(url, json={"text": "ok"}, headers=setup["ref2"]["headers"]).status_code == 403
    edited = client.patch(url, json={"text": "ok"}, headers=setup["ref"]["headers"])
    assert edited.status_code == 200 and edited.json()["text"] == "ok"
    monkeypatch.setattr(
        "tournament_server.routers.violations.utc_now", lambda: utc_now() + dt.timedelta(minutes=11)
    )
    late = client.delete(url, headers=setup["ref"]["headers"])
    assert late.status_code == 403 and late.json()["detail"] == "Only an admin can change this now."
    assert client.delete(url).status_code == 204
    assert client.delete(url).status_code == 404
    assert client.patch("/api/team-notes/9999", json={"text": "x"}).status_code == 404


def test_writes_broadcast_violations_changed(client, setup):
    team = setup["team"]
    with listening(client, "scorer", "display_device", "judge") as recorders:
        v = minor(client, setup)["violation"]
        client.patch(f"/api/violations/{v['id']}", json={"note": "x"})
        client.post(f"/api/teams/{team}/notes", json={"text": "n"})
        client.delete(f"/api/violations/{v['id']}")
        settle(client, recorders)
    for role in ("scorer", "display_device"):
        assert recorders[role].events("violations_changed") == [{"team_ids": [team]}] * 4
    assert recorders["judge"].events("violations_changed") == []


def test_schedule_clear_keeps_violations_without_match(client, setup):
    v = minor(client, setup, match_id=setup["match_id"])["violation"]
    client.post(f"/api/teams/{setup['team']}/notes", json={"text": "n", "match_id": setup["match_id"]})
    response = client.delete(
        "/api/schedule", params={"session_id": setup["session_id"], "round_type": "qualification"}
    )
    assert response.status_code == 200, response.text
    row = client.get("/api/violations").json()[0]
    assert row["id"] == v["id"] and row["match_id"] is None
    assert client.get(f"/api/teams/{setup['team']}/notes").json()[0]["match_id"] is None


def test_session_delete_keeps_violations_without_session(client, setup):
    v = minor(client, setup, match_id=setup["match_id"])["violation"]
    response = client.delete(f"/api/sessions/{setup['session_id']}")
    assert response.status_code in (200, 204), response.text
    row = client.get("/api/violations").json()[0]
    assert row["id"] == v["id"] and row["session_id"] is None and row["match_id"] is None


def test_team_delete_removes_violations_and_notes(client, setup):
    team = client.post("/api/teams", json={"number": "999Z", "name": "Spare"}).json()["id"]
    post(client, setup, team_id=team, level="yellow_card")
    client.post(f"/api/teams/{team}/notes", json={"text": "n"})
    response = client.delete(f"/api/teams/{team}")
    assert response.status_code == 204, response.text
    with client.app.state.session_factory() as db:
        assert db.execute(select(Violation).where(Violation.team_id == team)).first() is None
        assert db.execute(select(TeamNote).where(TeamNote.team_id == team)).first() is None


def test_violations_never_change_rankings(client, setup):
    match = setup["match"]
    score_match(client, match)
    before = client.get("/api/rankings", params={"session_id": setup["session_id"]})
    assert before.status_code == 200, before.text
    post(client, setup, level="major", type_id=setup["crossing"]["id"], match_id=setup["match_id"])
    post(client, setup, level="yellow_card", match_id=setup["match_id"])
    after = client.get("/api/rankings", params={"session_id": setup["session_id"]})
    assert after.json() == before.json()
