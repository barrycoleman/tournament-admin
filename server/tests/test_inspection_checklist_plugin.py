import logging

import pytest

from plugin_helpers import FIXTURE_EXAMPLE_GAME, make_plugin
from tournament_server.plugin_registry.loader import GAME_PLUGIN_KIND, load_plugin
from tournament_server.services.inspection_checklist import game_checklist


def test_game_checklist_reads_plugin_list():
    items = game_checklist(load_plugin(FIXTURE_EXAMPLE_GAME, GAME_PLUGIN_KIND))
    assert [i["key"] for i in items] == ["size", "weight", "number"]
    assert items[0] == {"key": "size", "text": "Robot fits inside the sizing box"}


def test_game_checklist_none_without_plugin():
    assert game_checklist(None) is None


def test_game_checklist_none_without_function(tmp_path):
    plugin = make_plugin(tmp_path, "del inspection_checklist")
    assert not hasattr(plugin.module, "inspection_checklist")
    assert game_checklist(plugin) is None


def test_game_checklist_none_for_empty_list(tmp_path):
    assert game_checklist(make_plugin(tmp_path, "def inspection_checklist(): return []")) is None


@pytest.mark.parametrize(
    "literal",
    [
        "[{'key': 'a b', 'text': 'x'}]",
        "[{'key': 'a', 'text': ''}]",
        "[{'key': 'a', 'text': 'x'}, {'key': 'a', 'text': 'y'}]",
        "[{'key': 'a', 'text': 'x', 'extra': 1}]",
        "'not a list'",
    ],
)
def test_game_checklist_none_for_malformed_list_and_warns(tmp_path, caplog, literal):
    plugin = make_plugin(tmp_path, f"def inspection_checklist(): return {literal}")
    with caplog.at_level(logging.WARNING):
        assert game_checklist(plugin) is None
    assert "inspection_checklist" in caplog.text


def test_game_checklist_none_when_function_raises(tmp_path):
    plugin = make_plugin(tmp_path, "def inspection_checklist(): raise RuntimeError('boom')")
    assert game_checklist(plugin) is None
