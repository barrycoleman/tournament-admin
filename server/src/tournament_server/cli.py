from __future__ import annotations

import argparse
import os
import sys
from pathlib import Path

from tournament_server.plugin_registry.conformance import run_conformance_checks


def main(argv: list[str] | None = None) -> int:
    parser = argparse.ArgumentParser(prog="tm")
    subparsers = parser.add_subparsers(dest="command", required=True)

    test_plugin_parser = subparsers.add_parser(
        "test-plugin", help="Run conformance checks against a plugin folder"
    )
    test_plugin_parser.add_argument("path", type=str)

    migrate_parser = subparsers.add_parser(
        "migrate", help="Apply any pending database schema migrations"
    )
    migrate_parser.add_argument(
        "--db-path", type=str, default=None, help="Path to the SQLite database file"
    )

    reset_parser = subparsers.add_parser(
        "reset-admin-password",
        help="Set a new admin password for an event file (run on the server machine)",
    )
    reset_parser.add_argument("path", type=str, help="The event file (.db)")
    reset_parser.add_argument(
        "--password-stdin",
        action="store_true",
        help="Read the new password from standard input instead of asking twice",
    )
    reset_parser.add_argument(
        "--server-stopped",
        action="store_true",
        help="Allow the event the server opens; only once the server is stopped",
    )

    args = parser.parse_args(argv)

    if args.command == "test-plugin":
        return _run_test_plugin(Path(args.path))
    if args.command == "migrate":
        return _run_migrate(args.db_path)
    if args.command == "reset-admin-password":
        return _run_reset_admin_password(Path(args.path), args.password_stdin, args.server_stopped)

    return 1


def _run_test_plugin(plugin_dir: Path) -> int:
    report = run_conformance_checks(plugin_dir)
    for check in report.checks:
        status = "PASS" if check.passed else "FAIL"
        line = f"[{status}] {check.name}"
        if check.message:
            line += f": {check.message}"
        print(line)

    if report.passed:
        print(f"\nAll checks passed for {report.plugin_name!r}.")
        return 0

    print(f"\nConformance checks FAILED for {plugin_dir}.")
    return 1


def _run_migrate(db_path: str | None) -> int:
    from tournament_server.db import make_engine
    from tournament_server.migrations import (
        MigrationOutcome,
        SchemaMismatchError,
        ensure_schema_current,
    )
    from tournament_server.picker_config import resolve_active_db_path

    resolved_db_path = resolve_active_db_path(db_path)
    if resolved_db_path is None:
        print(
            "ERROR: no database path given. Pass --db-path, set "
            "TOURNAMENT_DB_PATH, or open a tournament through the server first."
        )
        return 1

    engine = make_engine(resolved_db_path)

    try:
        outcome = ensure_schema_current(engine, resolved_db_path)
    except SchemaMismatchError as exc:
        print(f"ERROR: {exc}")
        return 1

    messages = {
        MigrationOutcome.ALREADY_CURRENT: f"{resolved_db_path}: schema already up to date.",
        MigrationOutcome.FRESH_INSTALL: f"{resolved_db_path}: created fresh with the current schema.",
        MigrationOutcome.STAMPED_BASELINE: (
            f"{resolved_db_path}: matched the current baseline schema; stamped as up to date."
        ),
        MigrationOutcome.UPGRADED: (
            f"{resolved_db_path}: applied pending migrations; a pre-migration backup was created."
        ),
    }
    print(messages[outcome])
    return 0


def _read_new_password(from_stdin: bool) -> str | None:
    """The new password, or None after printing why it was refused."""
    if from_stdin:
        password = sys.stdin.readline().rstrip("\r\n")
    else:
        import getpass

        password = getpass.getpass("New admin password: ")
        if password != getpass.getpass("Type it again: "):
            print("ERROR: The two passwords don't match.")
            return None
    if not password:
        print("ERROR: The password can't be empty.")
        return None
    return password


def _run_reset_admin_password(path: Path, password_stdin: bool, server_stopped: bool) -> int:
    from sqlalchemy.orm import sessionmaker

    from tournament_server.db import make_engine
    from tournament_server.migrations import SchemaMismatchError, ensure_schema_current
    from tournament_server.picker_config import load_config, resolve_config_path
    from tournament_server.services.role_passwords import set_role_password

    # Checked before anything opens the path: opening a missing file would
    # create an empty database there.
    if not path.is_file():
        print(f"ERROR: {path} does not exist.")
        return 1
    # The server opens TOURNAMENT_DB_PATH first, else the config's
    # last_opened_path (see resolve_active_db_path).
    open_paths = [os.environ.get("TOURNAMENT_DB_PATH"), load_config(resolve_config_path()).last_opened_path]
    if not server_stopped and any(p and Path(p).resolve() == path.resolve() for p in open_paths):
        print(
            f"ERROR: {path} is the event the server opens. Stop the server (or switch it "
            "to another event), then run again with --server-stopped."
        )
        return 1

    engine = make_engine(str(path))
    try:
        try:
            ensure_schema_current(engine, str(path))
        except SchemaMismatchError as exc:
            print(f"ERROR: {exc}")
            return 1
        password = _read_new_password(password_stdin)
        if password is None:
            return 1
        with sessionmaker(bind=engine)() as db:
            try:
                signed_out = set_role_password(db, "admin", password)
            except LookupError:
                print(f"ERROR: {path} has no event set up yet, so it has no admin password.")
                return 1
    finally:
        engine.dispose()
    print(f"Admin password changed for {path}. {signed_out} admin session(s) signed out.")
    return 0


def run() -> None:
    sys.exit(main())


if __name__ == "__main__":
    run()
