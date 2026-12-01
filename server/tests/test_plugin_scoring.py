from __future__ import annotations

from types import ModuleType, SimpleNamespace

from live_helpers import DRAFT, patch_draft, scoring_setup
from tournament_server.services import plugin_scoring


def _plugin(fn) -> SimpleNamespace:
    module = ModuleType("fake_plugin")
    module.calculate_score = fn
    return SimpleNamespace(module=module)


def test_one_argument_plugin_is_called_with_the_sheet_only():
    def calculate_score(sheet):
        return 1

    assert plugin_scoring.calculate_score(_plugin(calculate_score), {}, "red") == 1


def test_two_argument_plugin_gets_the_station():
    def calculate_score(sheet, alliance):
        return 2 if alliance == "red" else 3

    plugin = _plugin(calculate_score)
    assert plugin_scoring.calculate_score(plugin, {}, "red") == 2
    assert plugin_scoring.calculate_score(plugin, {}, "blue") == 3


def test_a_defaulted_second_parameter_counts_as_two_argument():
    def calculate_score(sheet, alliance="red"):
        return 2 if alliance == "red" else 3

    assert plugin_scoring.takes_station(calculate_score)
    assert plugin_scoring.calculate_score(_plugin(calculate_score), {}, "blue") == 3


def test_the_result_is_cast_to_int():
    result = plugin_scoring.calculate_score(_plugin(lambda sheet: 5.0), {}, "red")
    assert result == 5 and type(result) is int


def test_scores_and_drafts_use_each_alliances_station(client):
    module = client.app.state.game_plugins["example-game"].module
    module.calculate_score = lambda sheet, alliance: 100 if alliance == "red" else 7
    setup = scoring_setup(client)

    assert patch_draft(client, setup, "red", DRAFT).status_code == 200
    assert patch_draft(client, setup, "blue", DRAFT).status_code == 200
    draft = client.get(f"/api/matches/{setup['match_id']}/draft").json()
    scores = {a["alliance_id"]: a["score"] for a in draft["alliances"]}
    assert scores == {setup["red"]: 100, setup["blue"]: 7}

    for side in ("red", "blue"):
        response = client.post(
            f"/api/matches/{setup['match_id']}/alliances/{setup[side]}/score", json={"data": DRAFT}
        )
        assert response.status_code == 200
    rows = client.get(f"/api/scores?session_id={setup['session_id']}").json()
    assert {row["alliance_id"]: row["score"] for row in rows} == {setup["red"]: 100, setup["blue"]: 7}

