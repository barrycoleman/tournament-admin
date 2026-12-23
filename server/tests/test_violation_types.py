from __future__ import annotations

import logging

import pytest
from sqlalchemy import select

from device_helpers import paired_device
from plugin_helpers import make_plugin
from tournament_server.app import create_app
from tournament_server.models.violation import ViolationType
from tournament_server.services.violation_types import (
    ensure_game_types,
    find_active_by_label,
    game_types,
    types_problem,
)


def _event(client) -> None:
    assert client.post("/api/event", json={"name": "Cup"}).status_code == 201


def _select(client) -> None:
    _event(client)
    assert client.post("/api/event/game-plugin", json={"name": "example-game"}).status_code == 200


def _list(client, headers=None, **params):
    response = client.get("/api/violation-types", params=params, headers=headers)
    assert response.status_code == 200, response.text
    return response.json()


def test_game_types_seeded_on_select(client):
    _select(client)
    types = {t["label"]: t for t in _list(client)}
    assert set(types) == {"Crossing the line", "Pinning"}
    assert all(t["source"] == "game" for t in types.values())
    assert types["Pinning"]["threshold"] == 2
    assert types["Crossing the line"]["threshold"] == 3


def test_seeding_is_idempotent(client):
    _select(client)
    assert client.post("/api/event/game-plugin", json={"name": "example-game"}).status_code == 200
    plugin = client.app.state.game_plugins["example-game"]
    with client.app.state.session_factory() as db:
        ensure_game_types(db, plugin)
        db.commit()
    assert len(_list(client)) == 2


def test_startup_seeds_current_plugin(client, tmp_path):
    _select(client)
    with client.app.state.session_factory() as db:
        db.execute(ViolationType.__table__.delete())
        db.commit()
    assert _list(client) == []
    app = create_app(
        db_path=str(tmp_path / "test.db"),
        plugins_root=str(tmp_path / "plugins"),
        config_path=tmp_path / "server-config.json",
    )
    with app.state.session_factory() as db:
        rows = db.execute(select(ViolationType)).scalars().all()
    assert sorted(r.game_key for r in rows) == ["crossing", "pinning"]


def test_create_type_as_referee(client):
    _select(client)
    referee = paired_device(client, "referee", "Ref One")
    response = client.post("/api/violation-types", json={"label": "Late to field"}, headers=referee["headers"])
    assert response.status_code == 201, response.text
    body = response.json()
    assert body["source"] == "custom" and body["threshold"] == 3 and body["archived"] is False
    with client.app.state.session_factory() as db:
        assert db.get(ViolationType, body["id"]).created_by == "Ref One"


def test_create_type_as_admin_is_attributed_to_admin(client):
    _event(client)
    body = client.post("/api/violation-types", json={"label": "Rude", "threshold": 5}).json()
    assert body["threshold"] == 5
    with client.app.state.session_factory() as db:
        assert db.get(ViolationType, body["id"]).created_by == "Admin"


def test_create_type_duplicate_label_returns_existing(client):
    _select(client)
    existing = next(t for t in _list(client) if t["label"] == "Crossing the line")
    referee = paired_device(client, "referee")
    response = client.post(
        "/api/violation-types", json={"label": " crossing the LINE "}, headers=referee["headers"]
    )
    assert response.status_code == 409
    assert response.json()["detail"] == "That type already exists."
    assert response.json()["type"]["id"] == existing["id"]


def test_scorer_cannot_create_type(client):
    _event(client)
    scorer = paired_device(client, "scorer")
    response = client.post("/api/violation-types", json={"label": "X"}, headers=scorer["headers"])
    assert response.status_code == 403


def test_scorer_and_referee_can_read(client):
    _select(client)
    for role in ("scorer", "referee"):
        device = paired_device(client, role)
        assert len(_list(client, headers=device["headers"])) == 2


def test_unpaired_referee_cannot_read_or_create(client):
    from fastapi.testclient import TestClient

    from auth_helpers import bearer, login_as

    _event(client)
    headers = bearer(login_as(TestClient(client.app), "referee"))
    assert client.get("/api/violation-types", headers=headers).status_code == 403
    assert client.post("/api/violation-types", json={"label": "X"}, headers=headers).status_code == 403


def test_admin_archives_and_renames(client):
    _select(client)
    pinning = next(t for t in _list(client) if t["label"] == "Pinning")
    referee = paired_device(client, "referee")
    forbidden = client.patch(
        f"/api/violation-types/{pinning['id']}", json={"label": "Nope"}, headers=referee["headers"]
    )
    assert forbidden.status_code == 403
    renamed = client.patch(f"/api/violation-types/{pinning['id']}", json={"label": "Pinning a robot", "threshold": 4})
    assert renamed.status_code == 200 and renamed.json()["label"] == "Pinning a robot"
    assert renamed.json()["threshold"] == 4
    archived = client.patch(f"/api/violation-types/{pinning['id']}", json={"archived": True})
    assert archived.json()["archived"] is True
    assert [t["label"] for t in _list(client)] == ["Crossing the line"]
    assert len(_list(client, include_archived="true")) == 2
    restored = client.patch(f"/api/violation-types/{pinning['id']}", json={"archived": False})
    assert restored.json()["archived"] is False


def test_rename_to_duplicate_is_409_and_unknown_is_404(client):
    _select(client)
    pinning = next(t for t in _list(client) if t["label"] == "Pinning")
    clash = client.patch(f"/api/violation-types/{pinning['id']}", json={"label": "crossing the line"})
    assert clash.status_code == 409
    assert client.patch("/api/violation-types/9999", json={"label": "x"}).status_code == 404


@pytest.mark.parametrize("threshold", [0, 21])
def test_threshold_bounds(client, threshold):
    _event(client)
    assert client.post("/api/violation-types", json={"label": "X", "threshold": threshold}).status_code == 422
    created = client.post("/api/violation-types", json={"label": "Y"}).json()
    assert client.patch(f"/api/violation-types/{created['id']}", json={"threshold": threshold}).status_code == 422


def test_label_length_and_blank(client):
    _event(client)
    assert client.post("/api/violation-types", json={"label": "x" * 61}).status_code == 422
    assert client.post("/api/violation-types", json={"label": "   "}).status_code == 422


# ---- service helpers ----


def test_game_types_reads_plugin(tmp_path):
    plugin = make_plugin(tmp_path)
    types = game_types(plugin)
    assert [t["key"] for t in types] == ["crossing", "pinning"]
    assert types[0]["threshold"] == 3 and types[1]["threshold"] == 2


def test_game_types_none_cases(tmp_path, caplog):
    assert game_types(None) is None
    assert game_types(make_plugin(tmp_path, "del violation_types")) is None
    with caplog.at_level(logging.WARNING):
        bad = make_plugin(tmp_path / "b", "def violation_types(): return 'x'")
        assert game_types(bad) is None
    assert "violation_types" in caplog.text


@pytest.mark.parametrize(
    "value",
    [
        "x",
        [{"key": "a", "label": "A"}, {"key": "a", "label": "B"}],
        [{"key": "a", "label": "x" * 61}],
        [{"key": "a b", "label": "A"}],
        [{"key": "Crossing", "label": "A"}],
        [{"key": "a-b", "label": "A"}],
        [{"key": "a", "label": "A", "threshold": 0}],
        [{"key": "a", "label": "A", "extra": 1}],
        [{"key": "a", "label": "A"}, {"key": "b", "label": " a "}],
    ],
)
def test_types_problem_rejects(value):
    assert types_problem(value)


def test_types_problem_accepts():
    assert types_problem([]) is None
    assert types_problem([{"key": "a", "label": "A", "threshold": 20}]) is None


def test_find_active_by_label(client):
    _select(client)
    with client.app.state.session_factory() as db:
        assert find_active_by_label(db, "  PINNING ").game_key == "pinning"
        assert find_active_by_label(db, "nothing") is None


def test_seeding_adopts_custom_type_with_same_label(client):
    _event(client)
    custom = client.post("/api/violation-types", json={"label": " pinning ", "threshold": 5}).json()
    assert client.post("/api/event/game-plugin", json={"name": "example-game"}).status_code == 200
    types = _list(client)
    pinning = [t for t in types if t["label"].strip().casefold() == "pinning"]
    assert len(pinning) == 1
    assert pinning[0]["id"] == custom["id"]
    assert pinning[0]["threshold"] == 5 and pinning[0]["source"] == "game"
    with client.app.state.session_factory() as db:
        assert db.get(ViolationType, custom["id"]).game_key == "pinning"
    assert len(types) == 2


def test_seeding_skips_label_held_by_another_game_key(client, caplog):
    _event(client)
    with client.app.state.session_factory() as db:
        db.add(ViolationType(label="Pinning", threshold=4, source="game", game_key="old_pin", created_by="Game"))
        db.commit()
    with caplog.at_level(logging.WARNING):
        assert client.post("/api/event/game-plugin", json={"name": "example-game"}).status_code == 200
    labels = sorted(t["label"] for t in _list(client))
    assert labels == ["Crossing the line", "Pinning"]
    with client.app.state.session_factory() as db:
        keys = sorted(r.game_key for r in db.execute(select(ViolationType)).scalars())
    assert keys == ["crossing", "old_pin"]
    assert "pinning" in caplog.text


def test_unarchive_with_active_duplicate_label_is_409(client):
    _event(client)
    first = client.post("/api/violation-types", json={"label": "Rude"}).json()
    assert client.patch(f"/api/violation-types/{first['id']}", json={"archived": True}).status_code == 200
    second = client.post("/api/violation-types", json={"label": "rude"}).json()
    response = client.patch(f"/api/violation-types/{first['id']}", json={"archived": False})
    assert response.status_code == 409
    assert response.json()["type"]["id"] == second["id"]
    assert len(_list(client)) == 1


def test_types_carry_use_count(client):
    from device_helpers import paired_device
    from live_helpers import scoring_setup

    data = scoring_setup(client)
    ref = paired_device(client, "referee", "Ref One")["headers"]
    types = {t["label"]: t for t in client.get("/api/violation-types").json()}
    crossing = types["Crossing the line"]["id"]
    team = data["teams"][0]
    for level, type_id in (("minor", crossing), ("minor", crossing), ("major", crossing), ("yellow_card", None)):
        body = {"team_id": data["teams"][1] if level == "major" else team, "level": level, "type_id": type_id}
        assert client.post("/api/violations", json=body, headers=ref).status_code == 201
    types = {t["label"]: t for t in client.get("/api/violation-types").json()}
    assert types["Crossing the line"]["use_count"] == 3
    assert types["Pinning"]["use_count"] == 0
    created = client.post("/api/violation-types", json={"label": "Starting early"}, headers=ref).json()
    assert created["use_count"] == 0
    patched = client.patch(f"/api/violation-types/{crossing}", json={"threshold": 4}).json()
    assert patched["use_count"] == 3
