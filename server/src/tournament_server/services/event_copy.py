"""Start a new event from a previous event file's setup (meet-day speed and
power tools design, section 6).

The copy is an allow-list: every table is named in exactly one of
`COPIED_TABLES`, `OPTIONAL_TABLES` or `NEVER_COPIED_TABLES` (a test keeps the
three covering `Base.metadata`), so a table added later is never copied by
accident. Rows are read from the source with plain `select()`s and written
to the destination as new ORM rows, with every id they point at remapped to
the destination's own ids. Session and playing-window dates move by whole
days so the earliest one lands on the chosen start date.

The source file itself is never opened for writing: `open_copy_source`
copies it with SQLite's backup API into a private temporary folder,
migrates that copy if it is from an older build, and reads only the copy.
"""

from __future__ import annotations

import datetime as dt
import shutil
import sqlite3
import tempfile
from collections.abc import Callable, Iterator
from contextlib import contextmanager
from dataclasses import dataclass
from pathlib import Path
from typing import Any

from cryptography.fernet import InvalidToken
from sqlalchemy import create_engine, func, select
from sqlalchemy.orm import Session

from tournament_server.auth import (
    decrypt_password,
    encrypt_password,
    get_password_encryption_key,
    verify_password,
)
from tournament_server.db import Base, make_engine
from tournament_server.migrations import ensure_schema_current
from tournament_server.models.division import Division
from tournament_server.models.event import Event
from tournament_server.models.role_credential import RoleCredential
from tournament_server.picker_config import is_path_allowed

COPIED_TABLES: frozenset[str] = frozenset(
    {
        "events",
        "divisions",
        "event_sounds",
        "ranking_settings",
        "skills_settings",
        "role_credentials",
        "sessions",
        "session_playing_windows",
        "field_sets",
        "fields",
        "display_groups",
        "awards",
        "violation_types",
    }
)

OPTIONAL_TABLES: dict[str, frozenset[str]] = {
    "teams": frozenset({"teams"}),
    "devices": frozenset({"devices", "display_assignments", "scorer_bindings"}),
}

NEVER_COPIED_TABLES: frozenset[str] = frozenset(
    {
        "alliance_teams",
        "alliances",
        "audit_log",
        "auth_sessions",
        "award_winners",
        "bracket_alliance_teams",
        "bracket_alliances",
        "bracket_matchups",
        "finals_brackets",
        "finals_exclusions",
        "finals_picks",
        "finals_results",
        "inspection_changes",
        "inspection_records",
        "matches",
        "password_encryption_keys",
        "rankings",
        "schedule_generations",
        "score_drafts",
        "score_record_teams",
        "score_records",
        "session_participation",
        "signing_keys",
        "skills_attempts",
        "skills_runs",
        "skills_set_timers",
        "team_notes",
        "violations",
    }
)


class CopySourceError(Exception):
    """A source file that can't be copied from: 403 (not in an allowed
    folder), 404 (missing) or 422 (not a usable event file)."""

    def __init__(self, status_code: int, message: str) -> None:
        super().__init__(message)
        self.status_code = status_code
        self.message = message


@dataclass
class CopyOptions:
    start_date: dt.date | None
    copy_teams: bool
    copy_devices: bool


def _snapshot(source: Path, target: Path) -> None:
    """Copies `source` into `target` with SQLite's backup API without
    writing anything next to `source`.

    A plain read-only connection would still create `-wal`/`-shm` files
    beside a WAL-mode file, so a file with no `-wal` is read as immutable
    (it is complete on its own). A file that has a `-wal` (left by an
    unclean shutdown) has both copied into `target`'s folder first, and the
    backup reads that staged pair so the log's writes are included. The
    caller has already refused a `-wal` that is a symlink or lies outside
    the allowed folders; `-shm` is never read."""
    wal = source.with_name(source.name + "-wal")
    if wal.exists():
        staged = target.with_name("staged.db")
        shutil.copyfile(source, staged)
        shutil.copyfile(wal, staged.with_name(staged.name + "-wal"))
        reader = sqlite3.connect(staged)
    else:
        reader = sqlite3.connect(f"{source.as_uri()}?mode=ro&immutable=1", uri=True)
    try:
        writer = sqlite3.connect(target)
        try:
            reader.backup(writer)
        finally:
            writer.close()
    finally:
        reader.close()


def _read_only_engine(path: Path):
    uri = f"{path.as_uri()}?mode=ro"
    return create_engine(
        "sqlite://", creator=lambda: sqlite3.connect(uri, uri=True, check_same_thread=False)
    )


@contextmanager
def open_copy_source(
    path: str, allowed_directories: list[str], current_db_path: str
) -> Iterator[Session]:
    """A read-only session on a migrated temporary copy of the event file at
    `path`. Raises CopySourceError before yielding when the file can't be used."""
    candidate = Path(path)
    if candidate.is_symlink() or not is_path_allowed(candidate, allowed_directories):
        raise CopySourceError(403, "That file isn't in a folder the server is allowed to use.")
    if candidate.resolve() == Path(current_db_path).resolve():
        raise CopySourceError(422, "That is the event file the server has open now.")
    if not candidate.exists():
        raise CopySourceError(404, "That file doesn't exist.")
    if not candidate.is_file():
        raise CopySourceError(422, "That file can't be used: it isn't an event file.")

    wal = candidate.with_name(candidate.name + "-wal")
    if wal.is_symlink() or (wal.exists() and not is_path_allowed(wal, allowed_directories)):
        raise CopySourceError(403, "That file's log file isn't in a folder the server is allowed to use.")
    current_wal = Path(current_db_path).with_name(Path(current_db_path).name + "-wal")
    if wal.exists() and wal.resolve() == current_wal.resolve():
        raise CopySourceError(422, "That is the event file the server has open now.")

    folder = Path(tempfile.mkdtemp(prefix="event-copy-"))
    copy_path = folder / "source.db"
    engine = None
    session: Session | None = None
    try:
        try:
            _snapshot(candidate, copy_path)
        except (sqlite3.Error, OSError) as exc:
            message = str(exc).replace(str(candidate), candidate.name).replace(str(folder), "")
            raise CopySourceError(422, f"That file can't be used: {message}.") from exc

        # Migrating writes only inside `folder` (an older file's
        # pre-migration backup lands next to the copy, not the source).
        writable = make_engine(str(copy_path))
        try:
            ensure_schema_current(writable, str(copy_path))
            with writable.connect() as connection:
                connection.exec_driver_sql("PRAGMA journal_mode=DELETE")
        except Exception as exc:  # noqa: BLE001 - any failure means the file can't be used
            message = str(exc).replace(str(copy_path), candidate.name)
            raise CopySourceError(422, f"That file can't be used: {message}") from exc
        finally:
            writable.dispose()

        engine = _read_only_engine(copy_path)
        session = Session(bind=engine)
        if session.execute(select(Event.id)).first() is None:
            raise CopySourceError(422, "That file can't be used: it has no event in it.")
        yield session
    finally:
        if session is not None:
            session.close()
        if engine is not None:
            engine.dispose()
        shutil.rmtree(folder, ignore_errors=True)


def source_start_date(source: Session) -> dt.date | None:
    """The earliest session date, else the earliest playing-window date."""
    sessions = Base.metadata.tables["sessions"]
    earliest = source.execute(select(func.min(sessions.c.session_date))).scalar()
    if earliest is not None:
        return earliest
    windows = Base.metadata.tables["session_playing_windows"]
    return source.execute(select(func.min(windows.c.date))).scalar()


IdMaps = dict[str, dict[int, int]]


def _models() -> dict[str, type]:
    return {
        mapper.class_.__tablename__: mapper.class_
        for mapper in Base.registry.mappers
        if hasattr(mapper.class_, "__tablename__")
    }


def _source_rows(source: Session, table_name: str) -> list[dict[str, Any]]:
    table = Base.metadata.tables[table_name]
    return [dict(row) for row in source.execute(select(table).order_by(table.c.id)).mappings()]


def _remap(id_maps: IdMaps, table_name: str, value: int | None) -> int | None:
    return None if value is None else id_maps[table_name][value]


def _copy_table(
    source: Session,
    dest: Session,
    table_name: str,
    id_maps: IdMaps,
    *,
    skip: tuple[str, ...] = (),
    refs: dict[str, str] | None = None,
    values: dict[str, Any] | None = None,
    change: Callable[[dict[str, Any]], None] | None = None,
) -> None:
    """Copies every source row of `table_name` into `dest`, leaving out the
    id and `skip` columns, remapping each `refs` column through the table it
    points at, then applying `values` and `change`."""
    model = _models()[table_name]
    mapping = id_maps.setdefault(table_name, {})
    for row in _source_rows(source, table_name):
        old_id = row.pop("id")
        for column in skip:
            row.pop(column)
        for column, target in (refs or {}).items():
            row[column] = _remap(id_maps, target, row[column])
        row.update(values or {})
        if change is not None:
            change(row)
        copy = model(**row)
        dest.add(copy)
        dest.flush()
        mapping[old_id] = copy.id


def _copy_event_settings(source: Session, dest_event: Event) -> None:
    events = Base.metadata.tables["events"]
    row = source.execute(select(events).order_by(events.c.id)).mappings().first()
    dest_event.game_plugin_name = row["game_plugin_name"]
    dest_event.inspection_mode = row["inspection_mode"]
    dest_event.inspection_items = row["inspection_items"]
    dest_event.device_idle_minutes = row["device_idle_minutes"]


def verify_source_admin_password(source: Session, password: str) -> bool:
    """True when `password` is the source event's admin password. A source
    with no admin credential row never verifies."""
    for row in _source_rows(source, "role_credentials"):
        if row["role"] == "admin":
            return verify_password(password, row["password_hash"])
    return False


def _copy_role_credentials(source: Session, dest: Session) -> None:
    """Every role but admin keeps its password. The reversible copy is
    re-encrypted under the new file's key, since each file has its own."""
    keys = Base.metadata.tables["password_encryption_keys"]
    source_key = source.execute(select(keys.c.key).order_by(keys.c.id)).scalar()
    dest_key = get_password_encryption_key(dest)
    for row in _source_rows(source, "role_credentials"):
        if row["role"] == "admin":
            continue
        encrypted = None
        if row["password_encrypted"] is not None and source_key is not None:
            try:
                plain = decrypt_password(row["password_encrypted"], source_key.encode("utf-8"))
                encrypted = encrypt_password(plain, dest_key)
            except InvalidToken:
                encrypted = None
        credential = dest.execute(
            select(RoleCredential).where(RoleCredential.role == row["role"])
        ).scalar_one_or_none()
        if credential is None:
            credential = RoleCredential(role=row["role"])
            dest.add(credential)
        credential.password_hash = row["password_hash"]
        credential.password_encrypted = encrypted
    dest.flush()


def copy_setup(source: Session, dest: Session, dest_event: Event, options: CopyOptions) -> None:
    """Adds the source event's setup to `dest` (no commit). `dest_event` is
    the new event, created with its own name, admin password and division."""
    start = source_start_date(source)
    offset = (
        dt.timedelta(days=(options.start_date - start).days)
        if options.start_date is not None and start is not None
        else dt.timedelta(0)
    )
    event_values = {"event_id": dest_event.id}
    id_maps: IdMaps = {}

    _copy_event_settings(source, dest_event)
    for division in dest.execute(
        select(Division).where(Division.event_id == dest_event.id)
    ).scalars():
        dest.delete(division)
    dest.flush()
    _copy_table(source, dest, "divisions", id_maps, values=event_values)
    _copy_table(source, dest, "event_sounds", id_maps)
    _copy_table(source, dest, "ranking_settings", id_maps, values=event_values)
    _copy_table(source, dest, "skills_settings", id_maps, values=event_values)
    _copy_role_credentials(source, dest)

    def shift_session(row: dict[str, Any]) -> None:
        if row["session_date"] is not None:
            row["session_date"] += offset

    def shift_window(row: dict[str, Any]) -> None:
        row["date"] += offset

    _copy_table(
        source,
        dest,
        "sessions",
        id_maps,
        skip=("qualification_finalized_at", "qualification_drops", "awards_finalized_at"),
        values=event_values,
        change=shift_session,
    )
    _copy_table(
        source, dest, "session_playing_windows", id_maps,
        refs={"session_id": "sessions"}, change=shift_window,
    )
    _copy_table(
        source, dest, "field_sets", id_maps,
        skip=("queued_match_id", "timeout_deadline"),
        refs={"session_id": "sessions", "division_id": "divisions"},
    )
    _copy_table(source, dest, "fields", id_maps, refs={"field_set_id": "field_sets"})
    _copy_table(
        source, dest, "display_groups", id_maps,
        refs={
            "session_id": "sessions",
            "field_set_id": "field_sets",
            "field_id": "fields",
            "division_id": "divisions",
        },
    )

    divisions = id_maps["divisions"]

    def remap_award_divisions(row: dict[str, Any]) -> None:
        # A JSON list, not a foreign key, so a stale id is dropped.
        row["division_ids"] = [divisions[i] for i in row["division_ids"] or [] if i in divisions]

    _copy_table(
        source, dest, "awards", id_maps,
        refs={"session_id": "sessions"}, change=remap_award_divisions,
    )

    _copy_table(source, dest, "violation_types", id_maps)

    if options.copy_teams:
        _copy_table(
            source, dest, "teams", id_maps,
            refs={"division_id": "divisions"}, values=event_values,
        )
    if options.copy_devices:
        _copy_table(source, dest, "devices", id_maps)
        _copy_table(
            source, dest, "display_assignments", id_maps,
            refs={"session_id": "sessions", "device_id": "devices", "group_id": "display_groups"},
        )
        _copy_table(
            source, dest, "scorer_bindings", id_maps,
            refs={"session_id": "sessions", "device_id": "devices", "field_id": "fields"},
        )
