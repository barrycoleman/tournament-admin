from __future__ import annotations

import pytest
from fastapi.testclient import TestClient

from auth_helpers import bearer, login_as
from plugin_helpers import zip_fixture_plugin
from skills_helpers import SECOND_GAME, admin_token, next_event
from tournament_server.models.event import Event
from tournament_server.services.inspection_checklist import KEY_RE

URL = "/api/event/inspection"
GAME_KEYS = ["size", "weight", "number"]


def _event(client, game: str | None = "example-game") -> None:
    assert client.post("/api/event", json={"name": "League"}).status_code == 201
    if game is not None:
        assert client.post("/api/event/game-plugin", json={"name": game}).status_code == 200


@pytest.fixture()
def client_without_list(client):
    """An event whose selected game has no inspection checklist."""
    _event(client, game=None)
    uploaded = client.post(
        "/api/plugins/games",
        files={"file": ("second-game.zip", zip_fixture_plugin(SECOND_GAME), "application/zip")},
    )
    assert uploaded.status_code == 201, uploaded.text
    assert client.post("/api/event/game-plugin", json={"name": "second-game"}).status_code == 200
    return client


def test_default_mode_follows_game_list(client):
    _event(client, game=None)
    before = client.get(URL).json()
    assert before == {"mode": "off", "game_items": None, "items": []}
    assert client.post("/api/event/game-plugin", json={"name": "example-game"}).status_code == 200
    body = client.get(URL).json()
    assert body["mode"] == "game"
    assert [i["key"] for i in body["game_items"]] == GAME_KEYS
    assert body["items"] == body["game_items"]


def test_customise_copies_game_list_then_keeps_edits(client):
    _event(client)
    game_items = client.get(URL).json()["game_items"]
    copied = client.put(URL, json={"mode": "custom"}).json()
    assert copied["mode"] == "custom"
    assert copied["items"] == game_items

    edited = client.put(URL, json={
        "mode": "custom",
        "items": [{"key": "size", "text": "Fits the box"}, {"text": "New item"}],
    }).json()
    assert edited["items"][0] == {"key": "size", "text": "Fits the box"}
    new_key = edited["items"][1]["key"]
    assert KEY_RE.match(new_key) and new_key != "size"
    assert edited["items"][1]["text"] == "New item"
    assert edited["game_items"] == game_items

    assert client.put(URL, json={"mode": "game"}).json()["items"] == game_items
    assert client.put(URL, json={"mode": "custom"}).json()["items"] == edited["items"]
    assert client.put(URL, json={"mode": "custom", "reset": True}).json()["items"] == game_items


def test_off_keeps_stored_list(client):
    _event(client)
    edited = client.put(URL, json={"mode": "custom", "items": [{"text": "Only one"}]}).json()
    off = client.put(URL, json={"mode": "off"}).json()
    assert off["mode"] == "off" and off["items"] == []
    assert client.put(URL, json={"mode": "custom"}).json()["items"] == edited["items"]


@pytest.mark.parametrize(
    "items, detail",
    [
        ([{"text": "   "}], None),
        ([{"text": "x" * 201}], None),
        ([{"key": "a", "text": "One"}, {"key": "a", "text": "Two"}], None),
        ([{"text": f"Item {n}"} for n in range(101)], None),
        ([{"key": "bad key", "text": "One"}], None),
        ([], "Add at least one item."),
    ],
)
def test_custom_validation(client, items, detail):
    _event(client)
    response = client.put(URL, json={"mode": "custom", "items": items})
    assert response.status_code == 422, response.text
    if detail is not None:
        assert response.json()["detail"] == detail
    # Nothing was stored.
    assert client.get(URL).json()["mode"] == "game"


def test_custom_accepts_exactly_the_limits(client):
    _event(client)
    items = [{"text": "x" * 200}] + [{"text": f"Item {n}"} for n in range(99)]
    response = client.put(URL, json={"mode": "custom", "items": items})
    assert response.status_code == 200, response.text
    assert len(response.json()["items"]) == 100


def test_game_mode_without_game_list_is_422(client_without_list):
    assert client_without_list.get(URL).json() == {"mode": "off", "game_items": None, "items": []}
    response = client_without_list.put(URL, json={"mode": "game"})
    assert response.status_code == 422
    assert response.json()["detail"] == "This game has no inspection checklist."


def test_custom_without_items_or_game_list_is_422(client_without_list):
    response = client_without_list.put(URL, json={"mode": "custom"})
    assert response.status_code == 422
    assert response.json()["detail"] == "Add at least one item."


def test_unknown_field_is_rejected(client):
    _event(client)
    assert client.put(URL, json={"mode": "off", "nope": 1}).status_code == 422


def test_settings_put_is_admin_only(client):
    _event(client)
    raw = TestClient(client.app)
    scorer = bearer(login_as(raw, "scorer"))
    assert client.get(URL, headers=scorer).status_code == 200
    assert client.put(URL, json={"mode": "off"}, headers=scorer).status_code == 403
    assert TestClient(client.app).get(URL).status_code == 401


def test_settings_change_broadcasts(client):
    _event(client)
    with client.websocket_connect(f"/ws/active-session?token={admin_token(client)}") as socket:
        assert client.put(URL, json={"mode": "off"}).status_code == 200
        assert next_event(socket, "inspection_checklist_changed")["data"] == {}


def _stored(client) -> tuple[str | None, list | None]:
    with client.app.state.session_factory() as db:
        event = db.query(Event).one()
        return event.inspection_mode, event.inspection_items


def test_plugin_change_resets_inspection_settings(client):
    _event(client)
    uploaded = client.post(
        "/api/plugins/games",
        files={"file": ("second-game.zip", zip_fixture_plugin(SECOND_GAME), "application/zip")},
    )
    assert uploaded.status_code == 201, uploaded.text
    client.put(URL, json={"mode": "custom", "items": [{"text": "Mine"}]})
    assert _stored(client)[0] == "custom"
    assert client.post("/api/event/game-plugin", json={"name": "second-game"}).status_code == 200
    assert _stored(client) == (None, None)
