"""The event-copy API: listing files to copy from and `POST /api/event` with
`copy_from` (meet-day speed and power tools design, section 6)."""
from __future__ import annotations

import json
import os

from fastapi.testclient import TestClient

from device_helpers import paired_device
from auth_helpers import bearer, login_as
from conftest import _AutoAuthTestClient
from event_copy_helpers import DEST_ADMIN_PASSWORD, build_source, close_app, make_app


def _dest_app(tmp_path, source):
    """A new, empty event file beside `source`, with a config naming that folder."""
    base = tmp_path / "dest-app"
    base.mkdir(parents=True, exist_ok=True)
    (base / "server-config.json").write_text(
        json.dumps({"allowed_directories": [str(source.parent)], "last_opened_path": None})
    )
    return make_app(base, source.parent / "new-season.db")


def _body(source, **copy_from):
    return {
        "name": "New Season",
        "password": DEST_ADMIN_PASSWORD,
        "copy_from": {"path": str(source), **copy_from},
    }


def test_copy_sources_lists_other_files(tmp_path):
    source = build_source(tmp_path)
    app = _dest_app(tmp_path, source)
    with TestClient(app) as client:
        listed = client.get("/api/event/copy-sources")
        assert listed.status_code == 200, listed.text
        entries = listed.json()
        assert [e["filename"] for e in entries] == ["last-season.db"]
        assert entries[0]["event_name"] == "Last Season"
        assert entries[0]["start_date"] == "2026-11-07"
        assert entries[0]["path"] == str(source.resolve())
        assert entries[0]["modified_at"]
    close_app(app)


def test_copy_sources_skips_missing_directory(tmp_path):
    source = build_source(tmp_path)
    app = _dest_app(tmp_path, source)
    config = tmp_path / "dest-app" / "server-config.json"
    config.write_text(
        json.dumps({"allowed_directories": [str(tmp_path / "gone"), str(source.parent)]})
    )
    with TestClient(app) as client:
        listed = client.get("/api/event/copy-sources")
        assert listed.status_code == 200, listed.text
        assert [e["filename"] for e in listed.json()] == ["last-season.db"]
    close_app(app)


def test_copy_sources_after_event_is_409(tmp_path):
    source = build_source(tmp_path)
    app = _dest_app(tmp_path, source)
    with TestClient(app) as client:
        assert client.post("/api/event", json={"name": "N", "password": "pw"}).status_code == 201
        assert client.get("/api/event/copy-sources").status_code == 409
    close_app(app)


def test_create_with_copy_from(tmp_path):
    source = build_source(tmp_path)
    app = _dest_app(tmp_path, source)
    with TestClient(app) as client:
        created = client.post("/api/event", json=_body(source, start_date="2027-03-06"))
        assert created.status_code == 201, created.text
        assert created.json()["name"] == "New Season"
        assert created.json()["game_plugin_name"] == "example-game"
        headers = bearer(login_as(client, "admin", password=DEST_ADMIN_PASSWORD))
        sessions = client.get("/api/sessions", headers=headers).json()
        assert sorted(s["session_date"] for s in sessions) == ["2027-03-06", "2027-03-07"]
        divisions = client.get("/api/divisions", headers=headers).json()
        assert sorted(d["name"] for d in divisions) == ["Division 1", "Division 2"]
        assert client.get("/api/teams", headers=headers).json() == []
    close_app(app)


def test_copied_device_token_signs_in(tmp_path):
    source = tmp_path / "events" / "tokens.db"
    source.parent.mkdir(parents=True)
    source_app = make_app(tmp_path / "token-source", source)
    with _AutoAuthTestClient(source_app) as source_client:
        source_client.post("/api/event", json={"name": "Old"})
        display = paired_device(source_client, role="display_device", name="Lobby TV")
    close_app(source_app)
    app = _dest_app(tmp_path, source)
    with TestClient(app) as client:
        assert client.post("/api/event", json=_body(source)).status_code == 201
        signed_in = client.post("/api/auth/device", json={"device_token": display["device_token"]})
        # 200, or 403 while no session is active: either way the device is known.
        assert signed_in.status_code in (200, 403), signed_in.text
    close_app(app)


def test_copy_refuses_current_file(tmp_path):
    source = build_source(tmp_path)
    app = _dest_app(tmp_path, source)
    with TestClient(app) as client:
        response = client.post("/api/event", json=_body(source.parent / "new-season.db"))
        assert response.status_code == 422, response.text
        assert client.get("/api/event").status_code == 404
    close_app(app)


def test_copy_refuses_symlink_escape(tmp_path):
    source = build_source(tmp_path)
    app = _dest_app(tmp_path, source)
    link = source.parent / "link.db"
    os.symlink(source, link)
    outside = tmp_path / "elsewhere"
    outside.mkdir()
    with TestClient(app) as client:
        response = client.post("/api/event", json=_body(link))
        assert response.status_code == 403, response.text
        assert client.get("/api/event").status_code == 404
    close_app(app)


def test_failed_copy_leaves_event_uninitialised(tmp_path):
    source = build_source(tmp_path)
    app = _dest_app(tmp_path, source)
    with TestClient(app) as client:
        missing = client.post("/api/event", json=_body(source.parent / "nope.db"))
        assert missing.status_code == 404, missing.text
        junk = source.parent / "junk.db"
        junk.write_text("not a database")
        assert client.post("/api/event", json=_body(junk)).status_code == 422
        assert client.get("/api/event").status_code == 404
        assert client.post("/api/event", json=_body(source)).status_code == 201
        assert client.get("/api/event").status_code == 200
    close_app(app)
