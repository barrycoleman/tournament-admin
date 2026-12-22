"""Wrong passwords slow down after five tries, on sign-in and on the old-event
password check when copying (password attempts design)."""
from __future__ import annotations

import json

from fastapi.testclient import TestClient

from auth_helpers import TEST_PASSWORD
from event_copy_helpers import DEST_ADMIN_PASSWORD, build_source, close_app, make_app
from tournament_server.services.attempt_limiter import AttemptLimiter

WAIT_DETAIL = "Too many tries. Try again in 30 seconds."


def _fake_clock(app):
    now = [0.0]
    app.state.attempt_limiter = AttemptLimiter(clock=lambda: now[0])
    return now


def _login(client, password, role="admin"):
    return client.post("/api/auth/login", json={"role": role, "password": password})


def _event_client(client):
    assert client.post("/api/event", json={"name": "Spring"}).status_code == 201
    return _fake_clock(client.app)


def assert_wait(response, seconds=30):
    assert response.status_code == 429, response.text
    assert response.headers["Retry-After"] == str(seconds)
    body = response.json()
    assert body["retry_after"] == seconds
    assert body["detail"] == f"Too many tries. Try again in {seconds} seconds."


def test_login_sixth_wrong_try_gets_429(client):
    _event_client(client)
    for _ in range(5):
        assert _login(client, "wrong").status_code == 401
    assert_wait(_login(client, "wrong"))


def test_login_correct_password_refused_during_wait(client):
    now = _event_client(client)
    for _ in range(5):
        _login(client, "wrong")
    assert_wait(_login(client, TEST_PASSWORD))
    now[0] = 30.0
    assert _login(client, TEST_PASSWORD).status_code == 200


def test_login_success_clears_count(client):
    _event_client(client)
    for _ in range(4):
        assert _login(client, "wrong").status_code == 401
    assert _login(client, TEST_PASSWORD).status_code == 200
    for _ in range(4):
        assert _login(client, "wrong").status_code == 401


def test_login_roles_counted_separately(client):
    _event_client(client)
    for _ in range(5):
        _login(client, "wrong", role="scorer")
    assert_wait(_login(client, "wrong", role="scorer"))
    assert _login(client, TEST_PASSWORD).status_code == 200


def test_login_unknown_role_not_counted(client):
    _event_client(client)
    for _ in range(6):
        assert _login(client, "wrong", role="nobody").status_code == 422
    assert _login(client, "wrong").status_code == 401


def _dest_app(tmp_path, source):
    base = tmp_path / "dest-app"
    base.mkdir(parents=True, exist_ok=True)
    (base / "server-config.json").write_text(
        json.dumps({"allowed_directories": [str(source.parent)], "last_opened_path": None})
    )
    return make_app(base, source.parent / "new-season.db")


def _copy(client, source_id, admin_password):
    return client.post(
        "/api/event",
        json={
            "name": "New Season",
            "password": DEST_ADMIN_PASSWORD,
            "copy_from": {"source_id": source_id, "admin_password": admin_password},
        },
    )


def test_copy_sixth_wrong_source_password_gets_429(tmp_path):
    source = build_source(tmp_path)
    app = _dest_app(tmp_path, source)
    with TestClient(app) as client:
        _fake_clock(app)
        source_id = client.get("/api/event/copy-sources").json()[0]["id"]
        for _ in range(5):
            assert _copy(client, source_id, "wrong").status_code == 403
        assert_wait(_copy(client, source_id, "wrong"))
        assert_wait(_copy(client, source_id, TEST_PASSWORD))
        assert client.get("/api/event").status_code == 404
    close_app(app)


def test_copy_unknown_source_not_counted(tmp_path):
    source = build_source(tmp_path)
    app = _dest_app(tmp_path, source)
    with TestClient(app) as client:
        _fake_clock(app)
        source_id = client.get("/api/event/copy-sources").json()[0]["id"]
        for _ in range(6):
            assert _copy(client, "0" * 16, "wrong").status_code == 404
        assert _copy(client, source_id, "wrong").status_code == 403
    close_app(app)
