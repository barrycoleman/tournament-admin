from auth_helpers import TEST_PASSWORD, bearer, login_as


def test_create_event(client):
    response = client.post("/api/event", json={"name": "Regional Qualifier"})
    assert response.status_code == 201
    body = response.json()
    assert body["name"] == "Regional Qualifier"
    assert body["active_session_id"] is None


def test_create_event_twice_fails(client):
    client.post("/api/event", json={"name": "Regional Qualifier"})
    response = client.post("/api/event", json={"name": "Another Event"})
    assert response.status_code == 409


def test_get_event_before_creation_returns_404(client):
    response = client.get("/api/event")
    assert response.status_code == 404


def test_get_event_after_creation(client):
    client.post("/api/event", json={"name": "Regional Qualifier"})
    response = client.get("/api/event")
    assert response.status_code == 200
    assert response.json()["name"] == "Regional Qualifier"


def test_created_at_is_timezone_aware(client):
    import datetime as dt

    client.post("/api/event", json={"name": "Regional Qualifier"})
    response = client.get("/api/event")
    created_at = dt.datetime.fromisoformat(response.json()["created_at"])
    assert created_at.tzinfo is not None


def test_select_game_plugin(client):
    client.post("/api/event", json={"name": "Regional Qualifier"})

    response = client.post("/api/event/game-plugin", json={"name": "example-game"})
    assert response.status_code == 200
    assert response.json()["game_plugin_name"] == "example-game"


def test_select_game_plugin_requires_event(client):
    response = client.post("/api/event/game-plugin", json={"name": "example-game"})
    assert response.status_code == 401


def test_select_game_plugin_rejects_unknown_plugin(client):
    client.post("/api/event", json={"name": "Regional Qualifier"})

    response = client.post("/api/event/game-plugin", json={"name": "no-such-plugin"})
    assert response.status_code == 404


def test_selecting_the_same_game_plugin_again_changes_nothing(client):
    client.post("/api/event", json={"name": "Regional Qualifier"})
    client.post("/api/event/game-plugin", json={"name": "example-game"})

    response = client.post("/api/event/game-plugin", json={"name": "example-game"})
    assert response.status_code == 200
    assert response.json()["game_plugin_name"] == "example-game"


def test_create_event_requires_password(tmp_path):
    from fastapi.testclient import TestClient

    from tournament_server.app import create_app

    app = create_app(db_path=str(tmp_path / "test.db"), plugins_root=str(tmp_path / "plugins"))
    raw_client = TestClient(app)

    response = raw_client.post("/api/event", json={"name": "Regional Qualifier"})
    assert response.status_code == 422


def test_create_event_rejects_empty_password(tmp_path):
    from fastapi.testclient import TestClient

    from tournament_server.app import create_app

    app = create_app(db_path=str(tmp_path / "test.db"), plugins_root=str(tmp_path / "plugins"))
    raw_client = TestClient(app)

    response = raw_client.post(
        "/api/event", json={"name": "Regional Qualifier", "password": ""}
    )
    assert response.status_code == 422


def test_update_event_name_renames_it(client):
    client.post("/api/event", json={"name": "Regional Qualifier"})

    response = client.patch("/api/event", json={"name": "State Championship"})
    assert response.status_code == 200
    assert response.json()["name"] == "State Championship"

    assert client.get("/api/event").json()["name"] == "State Championship"


def test_update_event_name_strips_surrounding_whitespace(client):
    client.post("/api/event", json={"name": "Regional Qualifier"})

    response = client.patch("/api/event", json={"name": "  State Championship  "})
    assert response.status_code == 200
    assert response.json()["name"] == "State Championship"


def test_update_event_name_422s_on_an_empty_name(client):
    client.post("/api/event", json={"name": "Regional Qualifier"})

    response = client.patch("/api/event", json={"name": "   "})
    assert response.status_code == 422
    assert response.json()["detail"] == "Event name cannot be empty"


def test_update_event_name_requires_event(client):
    response = client.patch("/api/event", json={"name": "State Championship"})
    assert response.status_code == 401


def test_update_event_name_401s_without_a_token(client):
    client.post("/api/event", json={"name": "Regional Qualifier"})
    raw = client.__class__(client.app)
    response = raw.patch("/api/event", json={"name": "State Championship"})
    assert response.status_code == 401


def test_update_event_name_403s_for_non_admin(client):
    client.post("/api/event", json={"name": "Regional Qualifier"})
    raw = client.__class__(client.app)
    attendee_token = login_as(raw, "attendee")

    response = raw.patch(
        "/api/event", json={"name": "State Championship"}, headers=bearer(attendee_token)
    )
    assert response.status_code == 403


def test_create_event_seeds_a_viewable_password_for_every_role(client):
    # `client` auto-injects TEST_PASSWORD and logs in as admin on event
    # creation (see conftest.py's _AutoAuthTestClient) -- every role's
    # stored password should decrypt back to that same shared password.
    client.post("/api/event", json={"name": "Regional Qualifier"})

    for role in ("admin", "scorer", "judge", "referee", "attendee", "display_device"):
        response = client.get(f"/api/auth/passwords/{role}")
        assert response.status_code == 200
        assert response.json()["password"] == TEST_PASSWORD


def test_create_event_seeds_a_default_division(client):
    client.post("/api/event", json={"name": "Regional Qualifier"})

    response = client.get("/api/divisions")
    assert response.status_code == 200
    assert [d["name"] for d in response.json()] == ["Division 1"]
    assert response.json()[0]["target_team_count"] is None


def test_match_format_reports_the_selected_game_plugin(client):
    client.post("/api/event", json={"name": "Regional Qualifier"})
    client.post("/api/event/game-plugin", json={"name": "example-game"})

    response = client.get("/api/event/match-format")
    assert response.status_code == 200
    assert response.json() == {
        "round_types": ["practice", "qualification", "elimination"],
        "teams_per_alliance": 2,
        "alliance_count": 2,
        "match_duration_seconds": 120,
        "default_cycle_time_seconds": None,
        "game_model": "head_to_head",
        "finals_format": "single_elimination",
        "alliance_selection": "captain_pick",
        "autonomous_seconds": 15,
        "driver_seconds": 105,
        "autonomous": {"winner_field": "auto_winner", "win_point_field": "awp"},
        "moments": [
            {
                "key": "driver_change",
                "label": "Driver change",
                "period": "driver",
                "at_remaining": 35,
                "until_remaining": 25,
            }
        ],
    }


def _fixture_game_client(tmp_path, name):
    import shutil
    from pathlib import Path

    from conftest import _AutoAuthTestClient
    from tournament_server.app import create_app

    source = Path(__file__).parent / "fixtures" / "plugins" / "games" / name
    plugins_root = tmp_path / "plugins"
    shutil.copytree(source, plugins_root / "games" / name)
    app = create_app(
        db_path=str(tmp_path / "test.db"),
        plugins_root=str(plugins_root),
        config_path=tmp_path / "server-config.json",
    )
    return _AutoAuthTestClient(app)


def test_match_format_moments_are_empty_without_a_plugin_list(tmp_path):
    with _fixture_game_client(tmp_path, "fast-timer-game") as client:
        client.post("/api/event", json={"name": "Regional Qualifier"})
        client.post("/api/event/game-plugin", json={"name": "fast-timer-game"})
        assert client.get("/api/event/match-format").json()["moments"] == []


def test_match_format_fills_null_until_for_instant_moments(tmp_path):
    with _fixture_game_client(tmp_path, "cue-game") as client:
        client.post("/api/event", json={"name": "Regional Qualifier"})
        client.post("/api/event/game-plugin", json={"name": "cue-game"})
        moments = client.get("/api/event/match-format").json()["moments"]
    assert moments == [
        {"key": "driver_change", "label": "Driver change", "period": "driver",
         "at_remaining": 8, "until_remaining": 6},
        {"key": "endgame", "label": "Endgame", "period": "driver",
         "at_remaining": 4, "until_remaining": None},
    ]


def test_match_format_without_a_game_plugin_is_422(client):
    client.post("/api/event", json={"name": "Regional Qualifier"})

    response = client.get("/api/event/match-format")
    assert response.status_code == 422
    assert response.json()["detail"] == "No game plugin has been selected for this event"


def test_match_format_is_readable_by_non_admin_roles(client):
    from tests.auth_helpers import bearer, login_as

    client.post("/api/event", json={"name": "Regional Qualifier"})
    client.post("/api/event/game-plugin", json={"name": "example-game"})

    token = login_as(client, "front_desk")
    response = client.get("/api/event/match-format", headers=bearer(token))
    assert response.status_code == 200


def test_match_format_skips_malformed_moments(tmp_path, caplog):
    """An uploaded plugin that never passed the conformance tool can declare a
    broken moment; the endpoint still answers with the good ones."""
    import logging

    with _fixture_game_client(tmp_path, "cue-game") as client:
        client.post("/api/event", json={"name": "Regional Qualifier"})
        client.post("/api/event/game-plugin", json={"name": "cue-game"})
        module = client.app.state.game_plugins["cue-game"].module
        original = module.match_format

        def broken_format():
            match_format = dict(original())
            match_format["moments"] = [
                {"key": "no_period", "label": "No period", "at_remaining": 5},
                {"key": "bad_period", "label": "Bad", "period": "halftime", "at_remaining": 5},
                "not a moment",
                {"key": "endgame", "label": "Endgame", "period": "driver", "at_remaining": 4},
            ]
            return match_format

        module.match_format = broken_format
        try:
            with caplog.at_level(logging.WARNING, logger="tournament_server.routers.event"):
                response = client.get("/api/event/match-format")
        finally:
            module.match_format = original
    assert response.status_code == 200
    assert response.json()["moments"] == [
        {"key": "endgame", "label": "Endgame", "period": "driver", "at_remaining": 4, "until_remaining": None},
    ]
    assert sum("malformed game plugin moment" in record.getMessage() for record in caplog.records) == 3
