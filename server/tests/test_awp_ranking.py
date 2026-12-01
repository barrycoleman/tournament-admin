"""The autonomous win point adds one qualification win point, never match points."""

from finals_helpers import pick_partners
from ranking_helpers import finalize_qualification
from test_finals import _rank_teams_directly_head_to_head, _setup_ranked_teams_for_example_game
from test_match_format_autonomous import FIXTURES, _client


def _event(client, count=4, game="example-game"):
    client.post("/api/event", json={"name": "League"})
    client.post("/api/event/game-plugin", json={"name": game})
    session_id = client.post("/api/sessions", json={"label": "Session 1"}).json()["id"]
    teams = [
        client.post("/api/teams", json={"number": str(n), "name": f"Team {n}"}).json()["id"]
        for n in range(1, count + 1)
    ]
    return session_id, teams


def _match(client, session_id, number, red, blue, round_type="qualification"):
    match = client.post(
        "/api/matches",
        json={
            "session_id": session_id,
            "round_type": round_type,
            "match_number": number,
            "field_id": None,
            "alliances": [{"station": "red", "team_ids": red}, {"station": "blue", "team_ids": blue}],
        },
    ).json()
    return {"id": match["id"], **{a["station"]: a["id"] for a in match["alliances"]}}


def _score(client, match, station, high_balls, awp=None, teams=()):
    data = {"high_balls": high_balls, "low_balls": 0, "auto_winner": "tie"}
    if awp is not None:
        data["awp"] = awp
    response = client.post(
        f"/api/matches/{match['id']}/alliances/{match[station]}/score",
        json={"data": data, "teams": list(teams)},
    )
    assert response.status_code == 200, response.text


def _rows(client, **params):
    return {
        row["team_id"]: (row["win_points"], row["strength_of_schedule"])
        for row in client.get("/api/rankings", params=params).json()
    }


def test_a_winning_side_with_the_awp_gets_three_and_the_loser_none(client):
    session_id, (t1, t2, t3, t4) = _event(client)
    match = _match(client, session_id, 1, [t1, t2], [t3, t4])
    _score(client, match, "red", 10, awp=True)
    _score(client, match, "blue", 5, awp=False)
    rows = _rows(client, session_id=session_id)
    assert rows[t1][0] == 3 and rows[t2][0] == 3
    assert rows[t3][0] == 0 and rows[t4][0] == 0


def test_a_tie_with_both_awps_gives_everyone_two(client):
    session_id, (t1, t2, t3, t4) = _event(client)
    match = _match(client, session_id, 1, [t1, t2], [t3, t4])
    _score(client, match, "red", 5, awp=True)
    _score(client, match, "blue", 5, awp=True)
    assert {w for w, _ in _rows(client, session_id=session_id).values()} == {2}


def test_a_losing_side_with_the_awp_gets_one(client):
    session_id, (t1, t2, t3, t4) = _event(client)
    match = _match(client, session_id, 1, [t1, t2], [t3, t4])
    _score(client, match, "red", 10)
    _score(client, match, "blue", 5, awp=True)
    rows = _rows(client, session_id=session_id)
    assert (rows[t1][0], rows[t3][0]) == (2, 1)


def test_the_awp_never_changes_the_match_points(client):
    session_id, (t1, t2, t3, t4) = _event(client)
    match = _match(client, session_id, 1, [t1, t2], [t3, t4])
    scored = {}
    for station in ("red", "blue"):
        response = client.post(
            f"/api/matches/{match['id']}/alliances/{match[station]}/score",
            json={"data": {"high_balls": 10, "low_balls": 0, "auto_winner": "tie", "awp": True}},
        )
        assert response.status_code == 200, response.text
        scored[station] = response.json()
    assert scored["red"]["computed_score"] == scored["blue"]["computed_score"] == 30


def test_a_flagged_team_gets_no_awp_but_its_partner_does(client):
    session_id, (t1, t2, t3, t4) = _event(client)
    match = _match(client, session_id, 1, [t1, t2], [t3, t4])
    _score(client, match, "red", 10, awp=True, teams=[{"team_id": t2, "dq": True}])
    _score(client, match, "blue", 5)
    rows = _rows(client, session_id=session_id)
    assert rows[t1][0] == 3
    assert rows[t2][0] == 0


def test_a_no_show_team_gets_no_awp_but_its_partner_does(client):
    session_id, (t1, t2, t3, t4) = _event(client)
    match = _match(client, session_id, 1, [t1, t2], [t3, t4])
    _score(client, match, "red", 10, awp=True, teams=[{"team_id": t2, "no_show": True}])
    _score(client, match, "blue", 5)
    rows = _rows(client, session_id=session_id)
    assert rows[t1][0] == 3
    assert rows[t2][0] == 0


def test_the_awp_counts_in_the_opponents_strength_of_schedule(client):
    session_id, (t1, t2, t3, t4) = _event(client)
    match = _match(client, session_id, 1, [t1, t2], [t3, t4])
    _score(client, match, "red", 10, awp=True)
    _score(client, match, "blue", 5)
    rows = _rows(client, session_id=session_id)
    # Blue's opponents (t1, t2) each have 3 win points.
    assert rows[t3][1] == 6.0 and rows[t4][1] == 6.0
    assert rows[t1][1] == 0.0


def test_the_season_standings_sum_awps_across_sessions(client):
    first, (t1, t2, t3, t4) = _event(client)
    second = client.post("/api/sessions", json={"label": "Session 2"}).json()["id"]
    one = _match(client, first, 1, [t1, t2], [t3, t4])
    _score(client, one, "red", 10, awp=True)
    _score(client, one, "blue", 5)
    two = _match(client, second, 1, [t1, t2], [t3, t4])
    _score(client, two, "red", 5)
    _score(client, two, "blue", 10, awp=True)
    rows = _rows(client, event_wide="true")
    # t1: 3 then 0; t3: 0 then 3.
    assert rows[t1][0] == 3 and rows[t3][0] == 3


def test_a_not_played_match_gives_no_awp(client):
    session_id, (t1, t2, t3, t4) = _event(client)
    match = _match(client, session_id, 1, [t1, t2], [t3, t4])
    _score(client, match, "red", 10, awp=True)
    _score(client, match, "blue", 5)
    other = _match(client, session_id, 2, [t1, t2], [t3, t4])
    finalize_qualification(client, session_id)
    listed = {m["id"]: m for m in client.get(f"/api/matches?session_id={session_id}").json()}
    assert listed[other["id"]]["status"] == "not_played"
    rows = _rows(client, session_id=session_id)
    assert (rows[t1][0], rows[t2][0], rows[t3][0], rows[t4][0]) == (3, 3, 0, 0)


def test_finals_matches_never_give_the_awp(client):
    session_id, team_ids = _setup_ranked_teams_for_example_game(client, 8)
    _rank_teams_directly_head_to_head(client, session_id, team_ids)
    before = _rows(client, session_id=session_id)
    bracket = client.post(
        "/api/finals/start",
        json={"session_id": session_id, "bracket_size": 4, "wins_to_advance": 1},
    ).json()
    pick_partners(client, bracket)
    game = next(
        m for m in client.get(f"/api/matches?session_id={session_id}").json()
        if m["round_type"] == "elimination"
    )
    for station, balls in (("red", 10), ("blue", 5)):
        alliance_id = next(a["id"] for a in game["alliances"] if a["station"] == station)
        response = client.post(
            f"/api/matches/{game['id']}/alliances/{alliance_id}/score",
            json={"data": {"high_balls": balls, "low_balls": 0, "auto_winner": "tie", "awp": True}},
        )
        assert response.status_code == 200, response.text
    finished = next(m for m in client.get(f"/api/matches?session_id={session_id}").json() if m["id"] == game["id"])
    assert finished["status"] == "completed"
    # Re-saving a qualification score recomputes the rankings with the finals match on file.
    qualification = next(
        m for m in client.get(f"/api/matches?session_id={session_id}").json()
        if m["round_type"] == "qualification"
    )
    for alliance in qualification["alliances"]:
        balls = 10 if alliance["station"] == "red" else 0
        response = client.post(
            f"/api/matches/{qualification['id']}/alliances/{alliance['id']}/score",
            json={"data": {"high_balls": balls, "low_balls": 0, "auto_winner": "tie"}},
        )
        assert response.status_code == 200, response.text
    assert _rows(client, session_id=session_id) == before


def test_a_game_without_a_win_point_field_ranks_as_before(tmp_path):
    with _client(tmp_path, FIXTURES / "no-autonomous-game", "no-autonomous-game") as client:
        client.post("/api/event", json={"name": "League"})
        client.post("/api/event/game-plugin", json={"name": "no-autonomous-game"})
        session_id = client.post("/api/sessions", json={"label": "Session 1"}).json()["id"]
        t1, t2, t3, t4 = [
            client.post("/api/teams", json={"number": str(n), "name": f"Team {n}"}).json()["id"]
            for n in range(1, 5)
        ]
        match = _match(client, session_id, 1, [t1, t2], [t3, t4])
        for station, balls in (("red", 10), ("blue", 5)):
            response = client.post(
                f"/api/matches/{match['id']}/alliances/{match[station]}/score",
                json={"data": {"high_balls": balls, "low_balls": 0, "auto_winner": "tie"}},
            )
            assert response.status_code == 200, response.text
        rows = _rows(client, session_id=session_id)
    assert (rows[t1], rows[t2], rows[t3], rows[t4]) == ((2, 0.0), (2, 0.0), (0, 4.0), (0, 4.0))
