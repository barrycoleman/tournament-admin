"""The example game declares an autonomous winner and win point."""

from __future__ import annotations

import importlib.util
from pathlib import Path

from tournament_server.cli import main

EXAMPLE = Path(__file__).parent / "fixtures" / "plugins" / "games" / "example-game"


def _plugin():
    spec = importlib.util.spec_from_file_location("example_game_fixture", EXAMPLE / "plugin.py")
    module = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(module)
    return module


def _sheet(**values):
    return {"high_balls": 2, "low_balls": 1, **values}  # base score 7


def test_conformance_passes_on_the_fixture(capsys):
    assert main(["test-plugin", str(EXAMPLE)]) == 0
    assert "All checks passed" in capsys.readouterr().out


def test_match_format_declares_the_autonomous_fields():
    assert _plugin().match_format()["autonomous"] == {
        "winner_field": "auto_winner",
        "win_point_field": "awp",
    }


def test_schema_has_match_scoped_winner_and_alliance_awp():
    fields = {f["name"]: f for f in _plugin().scoresheet_schema()}
    winner = fields["auto_winner"]
    assert winner["scope"] == "match"
    assert winner["options"] == ["red", "blue", "tie"]
    assert winner["default"] == "tie"
    assert winner["label"] == "Autonomous Winner"
    awp = fields["awp"]
    assert awp["label"] == "Autonomous Win Point"
    assert awp["data_type"] == "boolean"
    assert awp["widget"] == "toggle"
    assert awp["scope"] == "alliance"
    assert awp["default"] is False
    assert awp["min"] is None and awp["max"] is None and awp["step"] is None
    assert awp["options"] is None and awp["icon"] is None


def test_winning_side_gets_the_bonus_and_the_other_side_does_not():
    plugin = _plugin()
    red, blue = _sheet(auto_winner="red"), _sheet(auto_winner="red")
    assert plugin.calculate_score(red, "red") == 17
    assert plugin.calculate_score(blue, "blue") == 7


def test_tie_gives_no_bonus_to_either_side_or_solo():
    plugin = _plugin()
    sheet = _sheet(auto_winner="tie")
    assert plugin.calculate_score(sheet, "red") == 7
    assert plugin.calculate_score(sheet, "blue") == 7
    assert plugin.calculate_score(sheet, "solo") == 7


def test_solo_never_gets_the_bonus():
    assert _plugin().calculate_score(_sheet(auto_winner="red"), "solo") == 7


def test_win_point_changes_no_score():
    plugin = _plugin()
    for station in ("red", "blue"):
        assert plugin.calculate_score(_sheet(auto_winner="red", awp=True), station) == plugin.calculate_score(
            _sheet(auto_winner="red", awp=False), station
        )
