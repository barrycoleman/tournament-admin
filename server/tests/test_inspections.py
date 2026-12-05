from __future__ import annotations

from fastapi.testclient import TestClient
from sqlalchemy import func, select

from auth_helpers import bearer, login_as
from device_helpers import paired_device
from skills_helpers import admin_token, next_event
from tournament_server.models.inspection import InspectionChange, InspectionRecord

GAME_KEYS = ["size", "weight", "number"]


def _event(client, numbers=("1", "2", "3")) -> list[int]:
    assert client.post("/api/event", json={"name": "League"}).status_code == 201
    assert client.post("/api/event/game-plugin", json={"name": "example-game"}).status_code == 200
    return [
        client.post("/api/teams", json={"number": n, "name": f"Team {n}"}).json()["id"]
        for n in numbers
    ]


def _session(client, team_ids, label: str = "Saturday") -> int:
    session_id = client.post("/api/sessions", json={"label": label}).json()["id"]
    for team_id in team_ids:
        _check_in(client, session_id, team_id)
    return session_id


def _check_in(client, session_id, team_id, checked_in=True) -> None:
    response = client.post(
        f"/api/sessions/{session_id}/participants", json={"team_id": team_id, "checked_in": checked_in}
    )
    assert response.status_code == 201, response.text


def _url(session_id, team_id=None) -> str:
    base = f"/api/sessions/{session_id}/inspections"
    return base if team_id is None else f"{base}/{team_id}"


def _save(client, session_id, team_id, action, keys=(), notes="", headers=None):
    return client.put(
        _url(session_id, team_id),
        json={"action": action, "checked_keys": list(keys), "notes": notes},
        headers=headers or {},
    )


def _row(client, session_id, team_id) -> dict:
    rows = [t for t in client.get(_url(session_id)).json()["teams"] if t["team_id"] == team_id]
    assert len(rows) == 1
    return rows[0]


def _count(client, model) -> int:
    db = client.app.state.session_factory()
    try:
        return db.execute(select(func.count()).select_from(model)).scalar_one()
    finally:
        db.close()


def test_partial_then_complete(client):
    team_ids = _event(client)
    session_id = _session(client, team_ids)
    inspector = paired_device(client, role="inspector", name="Inspection 1")

    partial = _save(client, session_id, team_ids[0], "partial", ["size"], "bumper loose", inspector["headers"])
    assert partial.status_code == 200, partial.text
    body = partial.json()
    assert body["status"] == "partial"
    assert body["checked_keys"] == ["size"]
    assert body["notes"] == "bumper loose"
    assert body["updated_by"] == "Inspection 1"
    row = _row(client, session_id, team_ids[0])
    assert row["status"] == "partial"
    assert row["checked_count"] == 1
    assert row["updated_by"] == "Inspection 1"
    assert row["updated_at"] is not None

    done = _save(client, session_id, team_ids[0], "complete", GAME_KEYS, "bumper loose", inspector["headers"])
    assert done.status_code == 200, done.text
    detail = client.get(_url(session_id, team_ids[0])).json()
    assert detail["status"] == "passed"
    assert detail["checked_keys"] == GAME_KEYS
    assert [h["action"] for h in detail["history"]] == ["complete", "partial"]
    assert [h["status_after"] for h in detail["history"]] == ["passed", "partial"]
    assert all(h["actor"] == "Inspection 1" and h["reason"] is None for h in detail["history"])


def test_admin_saves_as_admin(client):
    team_ids = _event(client)
    session_id = _session(client, team_ids)
    body = _save(client, session_id, team_ids[0], "partial", ["weight"]).json()
    assert body["updated_by"] == "Admin"
    assert body["history"][0]["actor"] == "Admin"


def test_keys_are_filtered_deduplicated_and_in_checklist_order(client):
    team_ids = _event(client)
    session_id = _session(client, team_ids)
    body = _save(client, session_id, team_ids[0], "partial", ["number", "bogus", "size", "number"]).json()
    assert body["checked_keys"] == ["size", "number"]


def test_complete_needs_every_item(client):
    team_ids = _event(client)
    session_id = _session(client, team_ids)
    response = _save(client, session_id, team_ids[0], "complete", ["size", "weight", "bogus"])
    assert response.status_code == 422
    assert response.json()["detail"] == "Tick every item before completing."
    assert client.get(_url(session_id, team_ids[0])).json()["status"] == "not_started"


def test_cancel_clears(client):
    team_ids = _event(client)
    session_id = _session(client, team_ids)
    _save(client, session_id, team_ids[0], "complete", GAME_KEYS, "fine")
    cancelled = _save(client, session_id, team_ids[0], "cancel", GAME_KEYS, "ignored")
    assert cancelled.status_code == 200
    body = cancelled.json()
    assert body["status"] == "not_started"
    assert body["checked_keys"] == []
    assert body["notes"] == ""
    assert [h["action"] for h in body["history"]] == ["cancel", "complete"]
    assert body["history"][0]["status_after"] == "not_started"


def test_empty_partial_on_new_team_writes_nothing(client):
    team_ids = _event(client)
    session_id = _session(client, team_ids)
    response = _save(client, session_id, team_ids[0], "partial", [], "   ")
    assert response.status_code == 200
    body = response.json()
    assert body["status"] == "not_started"
    assert body["history"] == []
    assert body["updated_at"] is None and body["updated_by"] is None
    # A cancel of a team that was never inspected writes nothing either.
    assert _save(client, session_id, team_ids[0], "cancel").json()["history"] == []
    assert _count(client, InspectionRecord) == 0
    assert _count(client, InspectionChange) == 0


def test_notes_only_partial_is_partial(client):
    team_ids = _event(client)
    session_id = _session(client, team_ids)
    body = _save(client, session_id, team_ids[0], "partial", [], "come back after lunch").json()
    assert body["status"] == "partial"
    assert body["checked_keys"] == []


def test_emptied_partial_after_partial_is_recorded(client):
    team_ids = _event(client)
    session_id = _session(client, team_ids)
    _save(client, session_id, team_ids[0], "partial", ["size"])
    body = _save(client, session_id, team_ids[0], "partial", []).json()
    assert body["status"] == "not_started"
    assert [h["action"] for h in body["history"]] == ["partial", "partial"]
    assert body["history"][0]["status_after"] == "not_started"


def test_refusals(client):
    team_ids = _event(client)
    session_id = _session(client, team_ids[:2])

    not_checked_in = _save(client, session_id, team_ids[2], "partial", ["size"])
    assert not_checked_in.status_code == 409
    assert not_checked_in.json()["detail"] == "This team isn't checked in for this session."

    scorer = paired_device(client, role="scorer")
    assert _save(client, session_id, team_ids[0], "partial", ["size"], headers=scorer["headers"]).status_code == 403
    raw = TestClient(client.app)
    front_desk = bearer(login_as(raw, "front_desk"))
    assert _save(client, session_id, team_ids[0], "partial", ["size"], headers=front_desk).status_code == 403

    assert client.put("/api/event/inspection", json={"mode": "off"}).status_code == 200
    off = _save(client, session_id, team_ids[0], "partial", ["size"])
    assert off.status_code == 409
    assert off.json()["detail"] == "Inspection is off."


def test_unknown_session_or_team_is_404(client):
    team_ids = _event(client)
    session_id = _session(client, team_ids)
    assert _save(client, 9999, team_ids[0], "partial", ["size"]).status_code == 404
    assert _save(client, session_id, 9999, "partial", ["size"]).status_code == 404
    assert client.get(_url(9999)).status_code == 404
    assert client.get(_url(session_id, 9999)).status_code == 404
    assert client.get(_url(9999, team_ids[0])).status_code == 404


def test_bad_body_is_422(client):
    team_ids = _event(client)
    session_id = _session(client, team_ids)
    url = _url(session_id, team_ids[0])
    assert client.put(url, json={"action": "pass", "checked_keys": [], "notes": ""}).status_code == 422
    assert client.put(url, json={"action": "partial", "checked_keys": [], "notes": "", "x": 1}).status_code == 422
    assert client.put(url, json={"action": "partial", "checked_keys": [], "notes": "x" * 2001}).status_code == 422


def test_list_totals_and_order(client):
    team_ids = _event(client, numbers=("10", "9A", "9", "11"))
    session_id = _session(client, team_ids[:3])
    _save(client, session_id, team_ids[0], "complete", GAME_KEYS)
    _save(client, session_id, team_ids[1], "partial", ["size"])

    body = client.get(_url(session_id)).json()
    assert body["enabled"] is True
    assert body["item_count"] == 3
    assert [t["team_id"] for t in body["teams"]] == [team_ids[2], team_ids[1], team_ids[0]]
    assert [t["status"] for t in body["teams"]] == ["not_started", "partial", "passed"]
    assert body["teams"][0] == {
        "team_id": team_ids[2], "status": "not_started", "checked_count": 0,
        "updated_at": None, "updated_by": None,
    }
    assert body["totals"] == {"checked_in": 3, "passed": 1, "partial": 1, "not_started": 1, "field_fail": 0}

    # Turned off: still listed, with statuses and totals.
    client.put("/api/event/inspection", json={"mode": "off"})
    off = client.get(_url(session_id)).json()
    assert off["enabled"] is False
    assert off["item_count"] == 0
    assert [t["status"] for t in off["teams"]] == ["not_started", "partial", "passed"]
    assert off["totals"]["passed"] == 1


def test_list_is_readable_by_every_role(client):
    team_ids = _event(client)
    session_id = _session(client, team_ids)
    display = paired_device(client, role="display_device")
    assert client.get(_url(session_id), headers=display["headers"]).status_code == 200


def test_detail_roles(client):
    team_ids = _event(client)
    session_id = _session(client, team_ids)
    url = _url(session_id, team_ids[0])
    display = paired_device(client, role="display_device")
    assert client.get(url, headers=display["headers"]).status_code == 403
    raw = TestClient(client.app)
    assert client.get(url, headers=bearer(login_as(raw, "judge"))).status_code == 403
    assert client.get(url, headers=bearer(login_as(raw, "front_desk"))).status_code == 200
    for role in ("inspector", "scorer", "referee"):
        device = paired_device(client, role=role)
        assert client.get(url, headers=device["headers"]).status_code == 200, role


def test_checklist_edit_keeps_status_and_drops_stale_keys(client):
    team_ids = _event(client)
    session_id = _session(client, team_ids)
    _save(client, session_id, team_ids[0], "complete", GAME_KEYS)
    _save(client, session_id, team_ids[1], "partial", ["weight", "number"])

    edited = client.put("/api/event/inspection", json={
        "mode": "custom",
        "items": [{"key": "size", "text": "Fits the box"}, {"key": "weight", "text": "Light"}, {"text": "New"}],
    })
    assert edited.status_code == 200, edited.text

    passed = _row(client, session_id, team_ids[0])
    assert passed["status"] == "passed"
    assert passed["checked_count"] == 2
    partial = _row(client, session_id, team_ids[1])
    assert partial["status"] == "partial"
    assert partial["checked_count"] == 1
    assert client.get(_url(session_id, team_ids[1])).json()["checked_keys"] == ["weight"]
    assert client.get(_url(session_id)).json()["item_count"] == 3

    # The next save drops the stale key from storage.
    _save(client, session_id, team_ids[1], "partial", ["weight", "number"])
    db = client.app.state.session_factory()
    try:
        record = db.execute(
            select(InspectionRecord).where(InspectionRecord.team_id == team_ids[1])
        ).scalar_one()
        assert record.checked_keys == ["weight"]
    finally:
        db.close()


def test_unchecked_team_hidden_and_refused_but_kept(client):
    team_ids = _event(client)
    session_id = _session(client, team_ids)
    _save(client, session_id, team_ids[0], "complete", GAME_KEYS)

    _check_in(client, session_id, team_ids[0], checked_in=False)
    listed = client.get(_url(session_id)).json()
    assert team_ids[0] not in [t["team_id"] for t in listed["teams"]]
    assert listed["totals"]["checked_in"] == 2
    assert _save(client, session_id, team_ids[0], "cancel").status_code == 409

    _check_in(client, session_id, team_ids[0])
    assert _row(client, session_id, team_ids[0])["status"] == "passed"


def test_two_saves_both_in_history_last_wins(client):
    team_ids = _event(client)
    session_id = _session(client, team_ids)
    first = paired_device(client, role="inspector", name="Inspection 1")
    second = paired_device(client, role="inspector", name="Inspection 2")
    _save(client, session_id, team_ids[0], "partial", ["size"], "one", first["headers"])
    _save(client, session_id, team_ids[0], "partial", ["weight"], "two", second["headers"])

    detail = client.get(_url(session_id, team_ids[0])).json()
    assert detail["checked_keys"] == ["weight"]
    assert detail["notes"] == "two"
    assert detail["updated_by"] == "Inspection 2"
    assert [h["actor"] for h in detail["history"]] == ["Inspection 2", "Inspection 1"]


def test_racing_first_saves_update_the_one_record(client, monkeypatch):
    """Two first saves at once: the second insert hits the unique constraint,
    so it applies itself to the record the first one made."""
    from tournament_server.services import inspections as service

    team_ids = _event(client)
    session_id = _session(client, team_ids[:1])
    assert _save(client, session_id, team_ids[0], "partial", ["size"]).status_code == 200
    real_record = service._record
    calls = {"n": 0}

    def stale_record(db, sid, tid):
        calls["n"] += 1
        # The racing request read "no record" before the first insert landed.
        return None if calls["n"] == 1 else real_record(db, sid, tid)

    monkeypatch.setattr(service, "_record", stale_record)
    response = _save(client, session_id, team_ids[0], "partial", ["size", "weight"], notes="second")
    assert response.status_code == 200, response.text
    body = response.json()
    assert (body["status"], body["checked_keys"], body["notes"]) == ("partial", ["size", "weight"], "second")
    assert [entry["action"] for entry in body["history"]] == ["partial", "partial"]
    assert _count(client, InspectionRecord) == 1


def test_records_are_per_session(client):
    team_ids = _event(client)
    saturday = _session(client, team_ids)
    sunday = _session(client, team_ids, "Sunday")
    _save(client, saturday, team_ids[0], "complete", GAME_KEYS)
    assert _row(client, sunday, team_ids[0])["status"] == "not_started"


def test_save_broadcasts_inspection_changed(client):
    team_ids = _event(client)
    session_id = _session(client, team_ids)
    with client.websocket_connect(f"/ws/session/{session_id}?token={admin_token(client)}") as socket:
        assert _save(client, session_id, team_ids[0], "partial", ["size"]).status_code == 200
        message = next_event(socket, "inspection_changed")
        assert message["data"] == {"session_id": session_id, "team_id": team_ids[0]}


def test_save_is_audited(client):
    team_ids = _event(client)
    session_id = _session(client, team_ids)
    _save(client, session_id, team_ids[0], "partial", ["size"], "loose")
    entries = client.get("/api/audit-log").json()
    tables = {e["table_name"] for e in entries}
    assert "inspection_records" in tables
    assert "inspection_changes" in tables


def test_deleting_a_session_with_inspections_removes_them(client):
    team_ids = _event(client)
    session_id = _session(client, team_ids)
    other = _session(client, team_ids, "Sunday")
    _save(client, session_id, team_ids[0], "partial", ["size"])
    _save(client, session_id, team_ids[0], "complete", GAME_KEYS)
    _save(client, other, team_ids[0], "partial", ["size"])

    assert client.delete(f"/api/sessions/{session_id}").status_code == 204

    db = client.app.state.session_factory()
    try:
        records = db.execute(select(InspectionRecord)).scalars().all()
        assert [r.session_id for r in records] == [other]
        changes = db.execute(select(InspectionChange)).scalars().all()
        assert [c.record_id for c in changes] == [records[0].id]
    finally:
        db.close()
