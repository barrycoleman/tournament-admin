"""`tm reset-admin-password`: a new admin password for an event file, set on
the server machine (password attempts design)."""
from __future__ import annotations

import io
import json
import sqlite3

import pytest
from fastapi.testclient import TestClient

from auth_helpers import TEST_PASSWORD, bearer
from event_copy_helpers import close_app, make_app
from tournament_server import cli
from tournament_server.db import make_engine
from tournament_server.migrations import ensure_schema_current

NEW_PASSWORD = "remembered-at-last"


@pytest.fixture()
def config_path(tmp_path, monkeypatch):
    path = tmp_path / "server-config.json"
    path.write_text(json.dumps({"allowed_directories": [str(tmp_path)], "last_opened_path": None}))
    monkeypatch.setenv("TOURNAMENT_CONFIG_PATH", str(path))
    return path


def _event_file(tmp_path) -> tuple:
    """An event file with one signed-in admin; returns (path, refresh token)."""
    db_path = tmp_path / "old-event.db"
    app = make_app(tmp_path / "app", db_path)
    with TestClient(app) as client:
        assert client.post("/api/event", json={"name": "Old", "password": TEST_PASSWORD}).status_code == 201
        signed_in = client.post("/api/auth/login", json={"role": "admin", "password": TEST_PASSWORD})
        assert signed_in.status_code == 200
    close_app(app)
    return db_path, signed_in.json()["refresh_token"]


def _run(monkeypatch, args, stdin=f"{NEW_PASSWORD}\n"):
    monkeypatch.setattr("sys.stdin", io.StringIO(stdin))
    return cli.main(["reset-admin-password", *args])


def _login(client, password):
    return client.post("/api/auth/login", json={"role": "admin", "password": password})


def test_reset_sets_password_and_signs_out_admins(tmp_path, config_path, monkeypatch, capsys):
    db_path, refresh_token = _event_file(tmp_path)
    assert _run(monkeypatch, [str(db_path), "--password-stdin"]) == 0
    assert "1 admin session(s) signed out" in capsys.readouterr().out
    app = make_app(tmp_path / "app2", db_path)
    with TestClient(app) as client:
        assert _login(client, TEST_PASSWORD).status_code == 401
        assert _login(client, NEW_PASSWORD).status_code == 200
        assert client.post("/api/auth/refresh", json={"refresh_token": refresh_token}).status_code == 401
    close_app(app)


def test_reset_updates_revealable_copy(tmp_path, config_path, monkeypatch):
    db_path, _ = _event_file(tmp_path)
    assert _run(monkeypatch, [str(db_path), "--password-stdin"]) == 0
    app = make_app(tmp_path / "app2", db_path)
    with TestClient(app) as client:
        token = _login(client, NEW_PASSWORD).json()["access_token"]
        revealed = client.get("/api/auth/passwords/admin", headers=bearer(token))
        assert revealed.json()["password"] == NEW_PASSWORD
    close_app(app)


def test_reset_refuses_missing_file(tmp_path, config_path, monkeypatch, capsys):
    missing = tmp_path / "typo.db"
    assert _run(monkeypatch, [str(missing), "--password-stdin"]) == 1
    assert "does not exist" in capsys.readouterr().out
    assert not missing.exists()


def test_reset_refuses_open_event_without_flag(tmp_path, config_path, monkeypatch, capsys):
    db_path, _ = _event_file(tmp_path)
    config_path.write_text(
        json.dumps({"allowed_directories": [str(tmp_path)], "last_opened_path": str(db_path)})
    )
    assert _run(monkeypatch, [str(db_path), "--password-stdin"]) == 1
    assert "--server-stopped" in capsys.readouterr().out
    assert _run(monkeypatch, [str(db_path), "--password-stdin", "--server-stopped"]) == 0


def test_reset_refuses_mismatch_and_empty(tmp_path, config_path, monkeypatch, capsys):
    db_path, _ = _event_file(tmp_path)
    answers = iter(["a", "b"])
    monkeypatch.setattr("getpass.getpass", lambda prompt="": next(answers))
    assert cli.main(["reset-admin-password", str(db_path)]) == 1
    assert "don't match" in capsys.readouterr().out
    assert _run(monkeypatch, [str(db_path), "--password-stdin"], stdin="\n") == 1
    assert "can't be empty" in capsys.readouterr().out
    app = make_app(tmp_path / "app2", db_path)
    with TestClient(app) as client:
        assert _login(client, TEST_PASSWORD).status_code == 200
    close_app(app)


def test_reset_refuses_file_without_event(tmp_path, config_path, monkeypatch, capsys):
    db_path = tmp_path / "blank.db"
    engine = make_engine(str(db_path))
    ensure_schema_current(engine, str(db_path))
    engine.dispose()
    assert _run(monkeypatch, [str(db_path), "--password-stdin"]) == 1
    assert "no event set up yet" in capsys.readouterr().out


def test_reset_refuses_older_build_file(tmp_path, config_path, monkeypatch, capsys):
    db_path = tmp_path / "ancient.db"
    with sqlite3.connect(db_path) as conn:
        conn.execute("CREATE TABLE teams (id INTEGER)")
    assert _run(monkeypatch, [str(db_path), "--password-stdin"]) == 1
    assert capsys.readouterr().out.startswith("ERROR:")


def test_reset_refuses_file_named_by_tournament_db_path(tmp_path, config_path, monkeypatch, capsys):
    db_path, _ = _event_file(tmp_path)
    monkeypatch.setenv("TOURNAMENT_DB_PATH", str(db_path))
    assert _run(monkeypatch, [str(db_path), "--password-stdin"]) == 1
    assert "--server-stopped" in capsys.readouterr().out
    assert _run(monkeypatch, [str(db_path), "--password-stdin", "--server-stopped"]) == 0
