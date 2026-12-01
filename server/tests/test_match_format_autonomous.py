from __future__ import annotations

import json
import shutil
from pathlib import Path

from conftest import _AutoAuthTestClient
from tournament_server.app import create_app

FIXTURES = Path(__file__).parent / "fixtures" / "plugins" / "games"


def _client(tmp_path, source: Path, name: str):
    plugins_root = tmp_path / "plugins"
    shutil.copytree(source, plugins_root / "games" / name)
    app = create_app(
        db_path=str(tmp_path / "test.db"),
        plugins_root=str(plugins_root),
        config_path=tmp_path / "server-config.json",
    )
    return _AutoAuthTestClient(app)


def _select(client, name):
    client.post("/api/event", json={"name": "Regional Qualifier"})
    client.post("/api/event/game-plugin", json={"name": name})
    return client.get("/api/event/match-format")


def test_match_format_reports_the_autonomous_declaration(tmp_path):
    source = tmp_path / "src" / "auto-game"
    source.mkdir(parents=True)
    shutil.copy(FIXTURES / "fast-timer-game" / "plugin.py", source / "plugin.py")
    (source / "manifest.json").write_text(
        json.dumps({"name": "auto-game", "version": "1.0.0", "kind": "game", "display_name": "Auto"})
    )
    with (source / "plugin.py").open("a") as handle:
        handle.write(
            "\n_base_match_format = match_format\n\n"
            "def match_format():\n"
            "    return {**_base_match_format(), 'autonomous': "
            "{'winner_field': 'auto_winner', 'win_point_field': 'awp'}}\n"
        )
    with _client(tmp_path, source, "auto-game") as client:
        response = _select(client, "auto-game")
    assert response.status_code == 200
    assert response.json()["autonomous"] == {"winner_field": "auto_winner", "win_point_field": "awp"}


def test_match_format_autonomous_is_null_for_a_game_without_it(tmp_path):
    with _client(tmp_path, FIXTURES / "fast-timer-game", "fast-timer-game") as client:
        response = _select(client, "fast-timer-game")
    assert response.status_code == 200
    assert response.json()["autonomous"] is None
