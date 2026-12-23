"""The event-copy API: listing files to copy from and `POST /api/event` with
`copy_from` (meet-day speed and power tools design, section 6)."""
from __future__ import annotations

import hashlib
import json
import os
import shutil

from fastapi.testclient import TestClient

from device_helpers import paired_device
from auth_helpers import TEST_PASSWORD, bearer, login_as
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


def _source_id(client, filename="last-season.db"):
    entries = client.get("/api/event/copy-sources").json()
    return next(e["id"] for e in entries if e["filename"] == filename)


def _body(client, source_id, admin_password=TEST_PASSWORD, **copy_from):
    return {
        "name": "New Season",
        "password": DEST_ADMIN_PASSWORD,
        "copy_from": {"source_id": source_id, "admin_password": admin_password, **copy_from},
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
        assert entries[0]["modified_at"]
        assert len(entries[0]["id"]) == 16
        assert "path" not in entries[0]
        assert str(source.parent) not in listed.text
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
        created = client.post("/api/event", json={"name": "N", "password": "pw"})
        assert created.status_code == 201
        assert client.get("/api/event/copy-sources").status_code == 409
    close_app(app)


def test_create_with_copy_from(tmp_path):
    source = build_source(tmp_path)
    app = _dest_app(tmp_path, source)
    with TestClient(app) as client:
        created = client.post("/api/event", json=_body(client, _source_id(client), start_date="2027-03-06"))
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
        assert client.post("/api/event", json=_body(client, _source_id(client, "tokens.db"))).status_code == 201
        signed_in = client.post("/api/auth/device", json={"device_token": display["device_token"]})
        # 200, or 403 while no session is active: either way the device is known.
        assert signed_in.status_code in (200, 403), signed_in.text
    close_app(app)


def test_copy_refuses_current_file(tmp_path):
    source = build_source(tmp_path)
    app = _dest_app(tmp_path, source)
    with TestClient(app) as client:
        own_path = str((source.parent / "new-season.db").resolve())
        own_id = hashlib.sha256(own_path.encode()).hexdigest()[:16]
        response = client.post("/api/event", json=_body(client, own_id))
        assert response.status_code == 404, response.text
        assert client.get("/api/event").status_code == 404
    close_app(app)


def test_copy_unknown_source_id_is_404(tmp_path):
    source = build_source(tmp_path)
    app = _dest_app(tmp_path, source)
    with TestClient(app) as client:
        response = client.post("/api/event", json=_body(client, "0123456789abcdef"))
        assert response.status_code == 404, response.text
        assert response.json()["detail"] == "That file isn't available to copy from."
        assert client.get("/api/event").status_code == 404
    close_app(app)


def test_copy_sources_leave_out_junk(tmp_path):
    source = build_source(tmp_path)
    app = _dest_app(tmp_path, source)
    (source.parent / "junk.db").write_text("not a database")
    with TestClient(app) as client:
        listed = client.get("/api/event/copy-sources")
        assert [e["filename"] for e in listed.json()] == ["last-season.db"]
        assert str(source.parent) not in listed.text
    close_app(app)


def test_copy_sources_skip_symlink_to_outside_file(tmp_path):
    source = build_source(tmp_path)
    app = _dest_app(tmp_path, source)
    outside = tmp_path / "elsewhere"
    outside.mkdir()
    shutil.copyfile(source, outside / "outside.db")
    os.symlink(outside / "outside.db", source.parent / "link.db")
    with TestClient(app) as client:
        listed = client.get("/api/event/copy-sources")
        assert [e["filename"] for e in listed.json()] == ["last-season.db"]
        assert str(outside) not in listed.text
    close_app(app)


def test_wrong_source_admin_password_is_403_and_retry_works(tmp_path):
    source = build_source(tmp_path)
    app = _dest_app(tmp_path, source)
    with TestClient(app) as client:
        source_id = _source_id(client)
        wrong = client.post("/api/event", json=_body(client, source_id, "not-the-password"))
        assert wrong.status_code == 403, wrong.text
        assert wrong.json()["detail"] == (
            "That isn't the admin password for the event you're copying from."
        )
        assert client.get("/api/event").status_code == 404
        # The new event's own password is not the source's either.
        reused = client.post("/api/event", json=_body(client, source_id, DEST_ADMIN_PASSWORD))
        assert reused.status_code == 403, reused.text
        assert client.get("/api/event").status_code == 404
        retry = client.post("/api/event", json=_body(client, source_id))
        assert retry.status_code == 201, retry.text
        assert client.get("/api/event").status_code == 200
    close_app(app)


def test_new_admin_password_is_the_one_typed_for_the_new_event(tmp_path):
    source = build_source(tmp_path)
    app = _dest_app(tmp_path, source)
    with TestClient(app) as client:
        assert client.post("/api/event", json=_body(client, _source_id(client))).status_code == 201
        ok = client.post("/api/auth/login", json={"role": "admin", "password": DEST_ADMIN_PASSWORD})
        assert ok.status_code == 200, ok.text
        old = client.post("/api/auth/login", json={"role": "admin", "password": TEST_PASSWORD})
        assert old.status_code in (400, 401, 403), old.text
    close_app(app)


def test_copy_from_needs_a_source_admin_password(tmp_path):
    source = build_source(tmp_path)
    app = _dest_app(tmp_path, source)
    with TestClient(app) as client:
        source_id = _source_id(client)
        for copy_from in ({"source_id": source_id}, {"source_id": source_id, "admin_password": ""}):
            response = client.post(
                "/api/event",
                json={"name": "New Season", "password": DEST_ADMIN_PASSWORD, "copy_from": copy_from},
            )
            assert response.status_code == 422, response.text
        assert client.get("/api/event").status_code == 404
    close_app(app)


def test_blank_event_needs_no_source_password(tmp_path):
    source = build_source(tmp_path)
    app = _dest_app(tmp_path, source)
    with TestClient(app) as client:
        created = client.post("/api/event", json={"name": "Blank", "password": "pw"})
        assert created.status_code == 201, created.text
    close_app(app)


def test_copy_seeds_game_violation_types_missing_from_source(tmp_path):
    import sqlite3

    source = build_source(tmp_path)
    with sqlite3.connect(source) as conn:
        conn.execute("DELETE FROM violation_types")
    app = _dest_app(tmp_path, source)
    with TestClient(app) as client:
        created = client.post("/api/event", json=_body(client, _source_id(client)))
        assert created.status_code == 201, created.text
        headers = bearer(login_as(client, "admin", password=DEST_ADMIN_PASSWORD))
        types = client.get("/api/violation-types", headers=headers).json()
        assert sorted(t["label"] for t in types) == ["Crossing the line", "Pinning"]
        assert all(t["source"] == "game" for t in types)
    close_app(app)
