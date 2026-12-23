"""The event-copy service: a new event file starts from a previous one's setup
(meet-day speed and power tools design, section 6)."""
from __future__ import annotations

import datetime as dt
import hashlib
import sqlite3
import tempfile
from pathlib import Path

import pytest
from fastapi.testclient import TestClient

from conftest import _AutoAuthTestClient

from auth_helpers import TEST_PASSWORD
from device_helpers import paired_device
from event_copy_helpers import (
    DEST_ADMIN_PASSWORD,
    REFEREE_PASSWORD,
    START_SOUND,
    build_source,
    close_app,
    copy_into,
    dest_client,
    dest_db_path,
    make_app,
    rows,
)
from tournament_server.db import Base
from tournament_server.models.award import Award, AwardWinner
from tournament_server.models.auth_session import AuthSession
from tournament_server.models.device import Device
from tournament_server.models.display import DisplayAssignment, DisplayGroup
from tournament_server.models.division import Division
from tournament_server.models.event import Event
from tournament_server.models.event_sound import EventSound
from tournament_server.models.field import Field
from tournament_server.models.field_set import FieldSet
from tournament_server.models.inspection import InspectionRecord
from tournament_server.models.match import Match
from tournament_server.models.participation import SessionParticipation
from tournament_server.models.playing_window import SessionPlayingWindow
from tournament_server.models.ranking_settings import RankingSettings
from tournament_server.models.schedule_generation import ScheduleGeneration
from tournament_server.models.score_record import ScoreRecord
from tournament_server.models.scoring_draft import ScorerBinding
from tournament_server.models.session import TournamentSession
from tournament_server.models.skills import SkillsSettings
from tournament_server.models.team import Team
from tournament_server.models.violation import ViolationType
from tournament_server.services.event_copy import (
    COPIED_TABLES,
    NEVER_COPIED_TABLES,
    OPTIONAL_TABLES,
    CopyOptions,
    CopySourceError,
    open_copy_source,
    source_start_date,
    verify_source_admin_password,
)

DEFAULT = CopyOptions(start_date=dt.date(2027, 3, 6), copy_teams=False, copy_devices=True)


@pytest.fixture()
def source(tmp_path) -> Path:
    return build_source(tmp_path)


def _division_names(client) -> dict[int, str]:
    return {division.id: division.name for division in rows(client, Division)}


def test_every_table_is_classified():
    optional = set().union(*OPTIONAL_TABLES.values())
    assert set(Base.metadata.tables) == COPIED_TABLES | optional | NEVER_COPIED_TABLES
    assert not COPIED_TABLES & optional
    assert not COPIED_TABLES & NEVER_COPIED_TABLES
    assert not optional & NEVER_COPIED_TABLES
    assert OPTIONAL_TABLES == {
        "teams": frozenset({"teams"}),
        "devices": frozenset({"devices", "display_assignments", "scorer_bindings"}),
    }


def test_source_start_date_is_the_earliest_session_date(source, tmp_path):
    with dest_client(tmp_path) as client:
        with open_copy_source(str(source), [str(source.parent)], dest_db_path(client)) as db:
            assert source_start_date(db) == dt.date(2026, 11, 7)


def test_default_copy_contents(source, tmp_path):
    with dest_client(tmp_path) as client:
        copy_into(client, source, DEFAULT)

        event = rows(client, Event)[0]
        assert event.name == "New Season"
        assert event.game_plugin_name == "example-game"
        assert event.inspection_mode == "custom"
        assert event.inspection_items
        assert event.active_session_id is None

        assert sorted(_division_names(client).values()) == ["Division 1", "Division 2"]
        assert [sound.slot for sound in rows(client, EventSound)] == ["start"]
        assert rows(client, EventSound)[0].data == START_SOUND
        assert [r.season_minimum for r in rows(client, RankingSettings)] == [2]
        skills = rows(client, SkillsSettings)
        assert [(s.enabled, s.attempts) for s in skills] == [(True, {"driver": 5})]

        sessions = rows(client, TournamentSession)
        assert [(s.label, s.session_date) for s in sessions] == [
            ("Saturday", dt.date(2027, 3, 6)),
            ("Sunday", dt.date(2027, 3, 7)),
        ]
        assert all(s.event_id == event.id for s in sessions)
        assert all(s.live_scores_finals for s in sessions)
        assert all(s.qualification_finalized_at is None for s in sessions)
        windows = rows(client, SessionPlayingWindow)
        assert [(w.session_id, w.date, w.start_time, w.end_time) for w in windows] == [
            (sessions[0].id, dt.date(2027, 3, 6), "08:00", "17:00"),
            (sessions[1].id, dt.date(2027, 3, 7), "09:30", "15:00"),
        ]

        field_sets = rows(client, FieldSet)
        assert [(f.name, f.purpose, f.session_id) for f in field_sets] == [
            ("Main Fields", "teamwork", sessions[0].id),
            ("Skills", "skills", sessions[0].id),
        ]
        assert all(f.queued_match_id is None for f in field_sets)
        fields = rows(client, Field)
        assert [(f.name, f.field_set_id) for f in fields] == [
            ("Field 1", field_sets[0].id),
            ("Field 2", field_sets[0].id),
            ("Skills Field", field_sets[1].id),
        ]
        groups = rows(client, DisplayGroup)
        field_ids = {f.id for f in fields}
        assert sorted(g.kind for g in groups) == ["audience", "audience", "field", "field", "field", "pit"]
        assert all(g.session_id == sessions[0].id for g in groups)
        assert {g.field_id for g in groups if g.kind == "field"} == field_ids
        assert {g.field_set_id for g in groups if g.kind == "audience"} == {f.id for f in field_sets}
        pit = next(g for g in groups if g.kind == "pit")
        assert pit.name == "Pit TV"
        assert _division_names(client)[pit.division_id] == "Division 2"

        awards = rows(client, Award)
        assert [(a.name, a.session_id) for a in awards] == [("Design Award", sessions[0].id)]
        assert sessions[0].awards_finalized_at is None

        assert rows(client, Team) == []
        devices = rows(client, Device)
        assert sorted((d.name, d.role) for d in devices) == [("Field Tablet", "scorer"), ("Hall TV", "display_device")]
        hall_tv = next(d for d in devices if d.name == "Hall TV")
        tablet = next(d for d in devices if d.name == "Field Tablet")
        assert [(a.session_id, a.device_id, a.group_id) for a in rows(client, DisplayAssignment)] == [
            (sessions[0].id, hall_tv.id, pit.id)
        ]
        assert [(b.session_id, b.device_id, b.field_id) for b in rows(client, ScorerBinding)] == [
            (sessions[0].id, tablet.id, fields[0].id)
        ]

        for model in (Match, ScoreRecord, SessionParticipation, InspectionRecord, ScheduleGeneration,
                      AwardWinner, AuthSession):
            assert rows(client, model) == [], model.__tablename__


def test_copy_teams_option(source, tmp_path):
    options = CopyOptions(start_date=None, copy_teams=True, copy_devices=True)
    with dest_client(tmp_path) as client:
        copy_into(client, source, options)
        names = _division_names(client)
        teams = rows(client, Team)
        assert [(t.number, names[t.division_id]) for t in teams] == [
            ("11A", "Division 1"),
            ("12A", "Division 1"),
            ("13A", "Division 1"),
            ("14A", "Division 1"),
            ("21B", "Division 2"),
        ]
        event_id = rows(client, Event)[0].id
        assert all(t.event_id == event_id and t.tiebreaker_seed is not None for t in teams)
        assert rows(client, SessionParticipation) == []


def test_no_devices_option(source, tmp_path):
    options = CopyOptions(start_date=None, copy_teams=False, copy_devices=False)
    with dest_client(tmp_path) as client:
        copy_into(client, source, options)
        assert rows(client, Device) == []
        assert rows(client, DisplayAssignment) == []
        assert rows(client, ScorerBinding) == []
        assert [g.name for g in rows(client, DisplayGroup) if g.kind == "pit"] == ["Pit TV"]


def test_award_division_ids_remapped(source, tmp_path):
    with dest_client(tmp_path) as client:
        copy_into(client, source, DEFAULT)
        names = _division_names(client)
        [award] = rows(client, Award)
        assert [names[i] for i in award.division_ids] == ["Division 2"]


def test_violation_types_copied_with_archived_at(source, tmp_path):
    with sqlite3.connect(source) as conn:
        conn.execute(
            "INSERT INTO violation_types (label, threshold, source, game_key, archived_at,"
            " created_by, created_at) VALUES ('Crossing', 2, 'custom', NULL,"
            " '2026-11-01 10:00:00', 'Admin', '2026-10-01 10:00:00')"
        )
    with dest_client(tmp_path) as client:
        copy_into(client, source, DEFAULT)
        # Selecting the game plugin also seeded its two game types.
        [vt] = [r for r in rows(client, ViolationType) if r.source == "custom"]
        assert (vt.label, vt.threshold, vt.source) == ("Crossing", 2, "custom")
        assert vt.archived_at is not None


def test_no_start_date_keeps_dates(source, tmp_path):
    options = CopyOptions(start_date=None, copy_teams=False, copy_devices=True)
    with dest_client(tmp_path) as client:
        copy_into(client, source, options)
        assert [s.session_date for s in rows(client, TournamentSession)] == [
            dt.date(2026, 11, 7),
            dt.date(2026, 11, 8),
        ]


def test_no_dates_means_no_shift(tmp_path):
    source = build_source(tmp_path, dated=False)
    with dest_client(tmp_path) as client:
        with open_copy_source(str(source), [str(source.parent)], dest_db_path(client)) as db:
            assert source_start_date(db) is None
        copy_into(client, source, DEFAULT)
        assert [s.session_date for s in rows(client, TournamentSession)] == [None, None]
        assert rows(client, SessionPlayingWindow) == []


def test_role_password_carries_over(source, tmp_path):
    with dest_client(tmp_path) as client:
        copy_into(client, source, DEFAULT)
        raw = TestClient(client.app)
        referee = raw.post("/api/auth/login", json={"role": "referee", "password": REFEREE_PASSWORD})
        assert referee.status_code == 200, referee.text
        admin = raw.post("/api/auth/login", json={"role": "admin", "password": DEST_ADMIN_PASSWORD})
        assert admin.status_code == 200, admin.text
        token = admin.json()["access_token"]
        revealed = raw.get("/api/auth/passwords/referee", headers={"Authorization": f"Bearer {token}"})
        assert revealed.status_code == 200, revealed.text
        assert revealed.json()["password"] == REFEREE_PASSWORD


def test_copied_device_token_signs_in(tmp_path):
    """The device token hash is all a paired device needs in the new file."""
    base = tmp_path / "token-source"
    db_path = tmp_path / "events" / "tokens.db"
    db_path.parent.mkdir(parents=True)
    app = make_app(base, db_path)
    with _AutoAuthTestClient(app) as source_client:
        source_client.post("/api/event", json={"name": "Old"})
        display = paired_device(source_client, role="display_device", name="Lobby TV")
    close_app(app)
    with dest_client(tmp_path) as client:
        copy_into(client, db_path, DEFAULT)
        signed_in = TestClient(client.app).post("/api/auth/device", json={"device_token": display["device_token"]})
        assert signed_in.status_code == 200, signed_in.text
        assert signed_in.json()["device"]["name"] == "Lobby TV"


def test_source_file_unchanged(source, tmp_path):
    before = hashlib.sha256(source.read_bytes()).hexdigest()
    siblings = sorted(p.name for p in source.parent.iterdir())
    with dest_client(tmp_path) as client:
        copy_into(client, source, CopyOptions(start_date=dt.date(2027, 3, 6), copy_teams=True, copy_devices=True))
    assert hashlib.sha256(source.read_bytes()).hexdigest() == before
    assert sorted(p.name for p in source.parent.iterdir()) == siblings


def _refusal(path, allowed, current) -> CopySourceError:
    with pytest.raises(CopySourceError) as caught:
        with open_copy_source(str(path), [str(a) for a in allowed], str(current)):
            pass
    return caught.value


def test_open_copy_source_refusals(source, tmp_path):
    allowed = source.parent
    with dest_client(tmp_path) as client:
        current = Path(dest_db_path(client))

        outside = tmp_path / "elsewhere"
        outside.mkdir()
        stray = outside / "stray.db"
        stray.write_bytes(source.read_bytes())
        assert _refusal(stray, [allowed], current).status_code == 403

        link = allowed / "link.db"
        link.symlink_to(stray)
        assert _refusal(link, [allowed], current).status_code == 403

        error = _refusal(current, [allowed, current.parent], current)
        assert error.status_code == 422

        assert _refusal(allowed / "missing.db", [allowed], current).status_code == 404

        junk = allowed / "junk.db"
        junk.write_bytes(b"this is not a database at all" * 100)
        error = _refusal(junk, [allowed], current)
        assert error.status_code == 422
        assert str(error).startswith("That file can't be used")

        empty = allowed / "empty.db"
        sqlite3.connect(empty).close()
        assert _refusal(empty, [allowed], current).status_code == 422

        no_event = allowed / "no-event.db"
        close_app(make_app(tmp_path / "no-event-app", no_event))
        assert _refusal(no_event, [allowed], current).status_code == 422


def test_open_copy_source_leaves_no_temp_files(source, tmp_path, monkeypatch):
    scratch = tmp_path / "scratch"
    scratch.mkdir()
    monkeypatch.setattr(tempfile, "tempdir", str(scratch))
    with dest_client(tmp_path) as client:
        with open_copy_source(str(source), [str(source.parent)], dest_db_path(client)):
            assert list(scratch.iterdir())
    assert list(scratch.iterdir()) == []


def test_writes_still_in_the_log_are_copied(source, tmp_path):
    """A file left with a `-wal` (an unclean shutdown) is read with its log,
    and the source's own files are left exactly as they were."""
    writer = sqlite3.connect(source)
    writer.execute("PRAGMA journal_mode=WAL")
    writer.execute("PRAGMA wal_autocheckpoint=0")
    writer.execute("UPDATE events SET device_idle_minutes = 99")
    writer.commit()
    try:
        wal = source.with_name(source.name + "-wal")
        assert wal.exists()
        before = {p.name: hashlib.sha256(p.read_bytes()).hexdigest() for p in source.parent.iterdir() if p.is_file()}
        with dest_client(tmp_path) as client:
            copy_into(client, source, DEFAULT)
            assert rows(client, Event)[0].device_idle_minutes == 99
        after = {p.name: hashlib.sha256(p.read_bytes()).hexdigest() for p in source.parent.iterdir() if p.is_file()}
        assert after == before
    finally:
        writer.close()


def test_open_copy_source_refuses_symlinked_wal(source, tmp_path):
    outside = tmp_path / "elsewhere"
    outside.mkdir()
    secret = outside / "secret.db-wal"
    secret.write_bytes(b"not for copying" * 64)
    before = hashlib.sha256(secret.read_bytes()).hexdigest()
    source.with_name(source.name + "-wal").symlink_to(secret)
    with dest_client(tmp_path) as client:
        error = _refusal(source, [source.parent], Path(dest_db_path(client)))
    assert error.status_code == 403
    assert hashlib.sha256(secret.read_bytes()).hexdigest() == before


def test_verify_source_admin_password(source):
    allowed = [str(source.parent)]
    with open_copy_source(str(source), allowed, "/nowhere/current.db") as opened:
        assert verify_source_admin_password(opened, TEST_PASSWORD) is True
        assert verify_source_admin_password(opened, "wrong") is False
        assert verify_source_admin_password(opened, DEST_ADMIN_PASSWORD) is False


def test_verify_source_admin_password_without_admin_row(source, tmp_path):
    copy = tmp_path / "no-admin.db"
    original = sqlite3.connect(source)
    target = sqlite3.connect(copy)
    original.backup(target)
    original.close()
    target.execute("DELETE FROM role_credentials WHERE role = 'admin'")
    target.commit()
    target.close()
    with open_copy_source(str(copy), [str(tmp_path)], "/nowhere/x.db") as opened:
        assert verify_source_admin_password(opened, TEST_PASSWORD) is False
