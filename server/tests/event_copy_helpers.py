"""Shared setup for the event-copy tests: a finished "last season" event file
built through the real app, and a fresh destination event to copy it into."""
from __future__ import annotations

import shutil
from contextlib import contextmanager
from pathlib import Path

from fastapi.testclient import TestClient
from sqlalchemy import select

from auth_helpers import bearer, login_as
from award_helpers import enter
from conftest import (
    FIXTURE_EXAMPLE_PLUGIN,
    SIMPLE_RANDOM_SCHEDULER_PLUGIN,
    _AutoAuthTestClient,
)
from device_helpers import paired_device
from display_helpers import add_field_set, score_match
from inspection_helpers import pass_team
from schedule_helpers import schedule, set_playing_windows
from tournament_server.app import create_app
from tournament_server.models.event import Event
from tournament_server.services.event_copy import CopyOptions, copy_setup, open_copy_source

REFEREE_PASSWORD = "whistle-blower"
DEST_ADMIN_PASSWORD = "new-season-admin"
START_SOUND = b"ID3\x03\x00\x00\x00\x00\x00\x00" + b"\x00" * 20
SOURCE_WINDOWS = {
    "2026-11-07": [{"date": "2026-11-07", "start_time": "08:00", "end_time": "17:00"}],
    "2026-11-08": [{"date": "2026-11-08", "start_time": "09:30", "end_time": "15:00"}],
}


def _plugins_root(base: Path) -> Path:
    root = base / "plugins"
    shutil.copytree(FIXTURE_EXAMPLE_PLUGIN, root / "games" / "example-game")
    shutil.copytree(SIMPLE_RANDOM_SCHEDULER_PLUGIN, root / "schedulers" / "simple_random")
    return root


def make_app(base: Path, db_path: Path):
    base.mkdir(parents=True, exist_ok=True)
    return create_app(
        db_path=str(db_path),
        plugins_root=str(_plugins_root(base)),
        config_path=base / "server-config.json",
    )


def close_app(app) -> None:
    """Releases the app's file so nothing touches it after the test client ends."""
    app.state.session_factory.kw["bind"].dispose()


def build_source(tmp_path: Path, *, dated: bool = True) -> Path:
    """A used event file: settings, five teams (four in Division 1),  paired devices, a scored
    schedule, check-ins and an inspection. `dated=False` leaves the sessions
    without dates or playing windows (and so without a schedule)."""
    base = tmp_path / "source-app"
    db_path = tmp_path / "events" / "last-season.db"
    db_path.parent.mkdir(parents=True)
    app = make_app(base, db_path)
    with _AutoAuthTestClient(app) as client:
        assert client.post("/api/event", json={"name": "Last Season"}).status_code == 201
        assert client.post("/api/event/game-plugin", json={"name": "example-game"}).status_code == 200
        assert client.put("/api/event/inspection", json={"mode": "custom"}).status_code == 200
        first = client.get("/api/divisions").json()[0]["id"]
        second = client.post("/api/divisions", json={"name": "Division 2"}).json()["id"]
        team_ids = [
            client.post(
                "/api/teams", json={"number": number, "name": f"Team {number}", "division_id": division}
            ).json()["id"]
            for number, division in (("11A", first), ("12A", first), ("13A", first), ("14A", first), ("21B", second))
        ]
        ranking = client.get("/api/ranking-settings").json()
        assert client.put("/api/ranking-settings", json={**ranking, "season_minimum": 2}).status_code == 200
        assert client.put(
            "/api/skills/settings", json={"enabled": True, "attempts": {"driver": 5}}
        ).status_code == 200
        sound = client.put(
            "/api/sounds/start", files={"file": ("horn.mp3", START_SOUND, "application/octet-stream")}
        )
        assert sound.status_code == 200, sound.text

        sessions = []
        for label, day in (("Saturday", "2026-11-07"), ("Sunday", "2026-11-08")):
            body = {"label": label, "live_scores_finals": True}
            if dated:
                body["session_date"] = day
            session_id = client.post("/api/sessions", json=body).json()["id"]
            if dated:
                set_playing_windows(client, session_id, SOURCE_WINDOWS[day])
            sessions.append(session_id)
        saturday = sessions[0]
        assert client.post("/api/event/active-session", json={"session_id": saturday}).status_code == 200

        teamwork = add_field_set(client, saturday, name="Main Fields")
        assert client.patch(f"/api/field-sets/{teamwork['id']}", json={"division_id": first}).status_code == 200
        skills = client.post(
            "/api/field-sets", json={"session_id": saturday, "name": "Skills", "purpose": "skills"}
        ).json()
        client.post(
            "/api/fields", json={"session_id": saturday, "field_set_id": skills["id"], "name": "Skills Field"}
        )
        pit = client.post(
            "/api/displays/pit-groups", json={"session_id": saturday, "name": "Pit TV", "division_id": second}
        )
        assert pit.status_code == 201, pit.text
        award = client.post(
            f"/api/sessions/{saturday}/awards",
            json={"name": "Design Award", "kind": "judged", "scope": "division", "division_ids": [second]},
        )
        assert award.status_code == 201, award.text

        raw = TestClient(app)
        changed = raw.patch(
            "/api/auth/passwords/referee",
            json={"password": REFEREE_PASSWORD},
            headers=bearer(login_as(raw, "admin")),
        )
        assert changed.status_code == 204, changed.text

        display = paired_device(client, role="display_device", name="Hall TV")
        assigned = client.put(
            "/api/displays/assignments",
            json={"session_id": saturday, "device_id": display["id"], "group_id": pit.json()["id"]},
        )
        assert assigned.status_code == 200, assigned.text
        scorer = paired_device(client, role="scorer", name="Field Tablet")
        bound = client.put(
            "/api/devices/me/binding", json={"field_id": teamwork["field_ids"][0]}, headers=scorer["headers"]
        )
        assert bound.status_code == 200, bound.text

        enter(client, saturday, *team_ids)
        pass_team(client, saturday, team_ids[0])
        if dated:
            generated = schedule(client, saturday, [("qualification", 1)], division_id=first)
            assert generated.status_code in (200, 201), generated.text
            matches = client.get(f"/api/matches?session_id={saturday}").json()
            score_match(client, matches[0])
    close_app(app)
    return db_path


@contextmanager
def dest_client(tmp_path: Path):
    """A brand-new event (admin password DEST_ADMIN_PASSWORD) on its own file."""
    base = tmp_path / "dest-app"
    app = make_app(base, base / "new-season.db")
    with TestClient(app) as client:
        created = client.post("/api/event", json={"name": "New Season", "password": DEST_ADMIN_PASSWORD})
        assert created.status_code == 201, created.text
        yield client
    close_app(app)


def dest_db_path(client) -> str:
    return str(client.app.state.session_factory.kw["bind"].url.database)


def copy_into(client, source_path: Path, options: CopyOptions) -> None:
    """Runs the copy service from `source_path` into `client`'s event and commits."""
    with client.app.state.session_factory() as dest:
        event = dest.execute(select(Event)).scalars().one()
        with open_copy_source(str(source_path), [str(source_path.parent)], dest_db_path(client)) as source:
            copy_setup(source, dest, event, options)
        dest.commit()


def rows(client, model, *where) -> list:
    with client.app.state.session_factory() as db:
        query = select(model)
        for condition in where:
            query = query.where(condition)
        return list(db.execute(query.order_by(model.id)).scalars().all())
