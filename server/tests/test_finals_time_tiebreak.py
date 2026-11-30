from sqlalchemy import select

from test_finals import _setup_and_start_score_chase
from tournament_server.models import Match
from tournament_server.services.finals import recompute_finals_results


def _play_two_equal_runs(client):
    bracket = _setup_and_start_score_chase(client, [1, 2])
    for index in range(2):
        current = client.get(f"/api/finals/{bracket['id']}").json()
        match_id = current["runs"][index]["match_id"]
        alliance_id = client.get(f"/api/matches/{match_id}").json()["alliances"][0]["id"]
        response = client.post(
            f"/api/matches/{match_id}/alliances/{alliance_id}/score",
            json={"data": {"objects_scored": 5}},
        )
        assert response.status_code in (200, 201), response.text
    return bracket["id"]


def _set_times(client, times):
    with client.app.state.session_factory() as db:
        matches = db.execute(select(Match).where(Match.finals_bracket_id.is_not(None)).order_by(Match.id)).scalars().all()
        for match, seconds in zip(matches, times):
            match.seconds_left_at_finish = seconds
        db.commit()


def _recompute(client, bracket_id):
    from tournament_server.models import FinalsBracket

    with client.app.state.session_factory() as db:
        bracket = db.get(FinalsBracket, bracket_id)
        recompute_finals_results(db, bracket, client.app.state.game_plugins["cooperative-game"])


def _first_run_alliance(client, bracket_id):
    return client.get(f"/api/finals/{bracket_id}").json()["runs"][0]["bracket_alliance_id"]


def _result_order(client, bracket_id):
    results = client.get(f"/api/finals/{bracket_id}").json()["results"]
    return [r["bracket_alliance_id"] for r in sorted(results, key=lambda r: r["rank"])]


def test_score_chase_tie_ordered_by_time_left(cooperative_client):
    client = cooperative_client
    bracket_id = _play_two_equal_runs(client)
    plugin = client.app.state.game_plugins["cooperative-game"]
    original = plugin.module.match_format
    plugin.module.match_format = lambda: {**original(), "finals_time_left_breaks_ties": True}
    try:
        _set_times(client, [9, 4])  # first run (worst seed) has more time left
        _recompute(client, bracket_id)
    finally:
        plugin.module.match_format = original
    assert _result_order(client, bracket_id)[0] == _first_run_alliance(client, bracket_id)


def test_score_chase_tie_ignores_time_without_flag(cooperative_client):
    client = cooperative_client
    bracket_id = _play_two_equal_runs(client)
    _set_times(client, [9, 4])
    _recompute(client, bracket_id)
    seeds = {a["id"]: a["seed"] for a in client.get(f"/api/finals/{bracket_id}").json()["alliances"]}
    order = _result_order(client, bracket_id)
    assert order == sorted(order, key=lambda i: seeds[i])
