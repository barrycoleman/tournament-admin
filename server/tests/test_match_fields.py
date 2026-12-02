"""Match-scope scoresheet fields hold one shared value per match: kept
identical in every alliance's draft and score record (autonomous winner
spec §1), and left at their defaults on a score-chase finals run (§2)."""
from __future__ import annotations

import json
import shutil

import pytest
from sqlalchemy import select

from conftest import (
    BALANCED_SCHEDULER_PLUGIN,
    FIXTURE_EXAMPLE_PLUGIN,
    SIMPLE_RANDOM_SCHEDULER_PLUGIN,
    _AutoAuthTestClient,
)
from device_helpers import paired_device
from live_helpers import listening, patch_draft, scoring_setup, settle
from test_finals import _rank_teams_directly_head_to_head, _setup_ranked_teams_for_example_game
from tournament_server.app import create_app
from tournament_server.models.score_record import ScoreRecord
from tournament_server.services.score_submission import SCORE_ALREADY_SUBMITTED_DETAIL

SHEET = {"high_balls": 3, "low_balls": 0, "parked": False, "awp": False}


def _drafts(client, setup) -> dict[str, dict]:
    alliances = client.get(f"/api/matches/{setup['match_id']}/draft").json()["alliances"]
    by_id = {entry["alliance_id"]: entry for entry in alliances}
    return {"red": by_id[setup["red"]], "blue": by_id[setup["blue"]]}


def _record(client, alliance_id: int) -> ScoreRecord | None:
    with client.app.state.session_factory() as db:
        return db.execute(select(ScoreRecord).where(ScoreRecord.alliance_id == alliance_id)).scalars().first()


def _record_data(client, alliance_id: int) -> dict:
    return json.loads(_record(client, alliance_id).data_json)


def _scores(client, setup) -> dict[str, int]:
    rows = client.get("/api/scores", params={"session_id": setup["session_id"]}).json()
    by_id = {row["alliance_id"]: row["score"] for row in rows if row["match_id"] == setup["match_id"]}
    return {"red": by_id.get(setup["red"]), "blue": by_id.get(setup["blue"])}


def _post_score(client, setup, side, data, headers=None):
    return client.post(
        f"/api/matches/{setup['match_id']}/alliances/{setup[side]}/score",
        json={"data": data},
        headers=headers,
    )


def test_patch_match_item_reaches_both_drafts(client):
    setup = scoring_setup(client)
    patch_draft(client, setup, "red", {"high_balls": 3})
    patch_draft(client, setup, "blue", {"high_balls": 2})
    before = _drafts(client, setup)
    with listening(client, "scorer") as heard:
        patched = patch_draft(client, setup, "red", {"auto_winner": "blue"})
        assert patched.status_code == 200, patched.text
        settle(client, heard)
    after = _drafts(client, setup)
    assert after["red"]["data"]["auto_winner"] == "blue"
    assert after["blue"]["data"]["auto_winner"] == "blue"
    assert after["red"]["version"] == before["red"]["version"] + 1
    assert after["blue"]["version"] == before["blue"]["version"] + 1
    assert "auto_winner" in after["blue"]["item_meta"]
    changed = heard["scorer"].events("score_draft_changed")
    assert sorted(event["alliance_id"] for event in changed) == sorted([setup["red"], setup["blue"]])
    assert (after["red"]["score"], after["blue"]["score"]) == (9, 6 + 10)


def test_patch_match_item_creates_the_other_draft(client):
    setup = scoring_setup(client)
    patch_draft(client, setup, "red", {"auto_winner": "red"})
    after = _drafts(client, setup)
    assert after["blue"]["data"] == {"auto_winner": "red"}
    assert after["blue"]["version"] == 1


def test_match_item_keeps_done_marks(client):
    setup = scoring_setup(client)
    patch_draft(client, setup, "red", {"high_balls": 3}, done=True)
    patch_draft(client, setup, "blue", {"high_balls": 2}, done=True)
    patch_draft(client, setup, "red", {"auto_winner": "red"})
    after = _drafts(client, setup)
    assert (after["red"]["done"], after["blue"]["done"]) == (True, True)
    patch_draft(client, setup, "red", {"high_balls": 4})
    after = _drafts(client, setup)
    assert (after["red"]["done"], after["blue"]["done"]) == (False, True)


def test_submit_stores_same_match_value(client):
    setup = scoring_setup(client)
    patch_draft(client, setup, "red", SHEET)
    patch_draft(client, setup, "blue", SHEET)
    patch_draft(client, setup, "blue", {"auto_winner": "red"})
    submitted = client.post(f"/api/matches/{setup['match_id']}/submit", json={})
    assert submitted.status_code == 200, submitted.text
    assert _record_data(client, setup["red"])["auto_winner"] == "red"
    assert _record_data(client, setup["blue"])["auto_winner"] == "red"
    assert _scores(client, setup) == {"red": 19, "blue": 9}


def test_submit_takes_the_other_sides_record_value_when_a_draft_never_set_it(client):
    setup = scoring_setup(client)
    tablet = paired_device(client, role="scorer")
    assert _post_score(client, setup, "red", {**SHEET, "auto_winner": "blue"}, tablet["headers"]).status_code == 200
    patch_draft(client, setup, "blue", {"high_balls": 1}, headers=tablet["headers"])
    submitted = client.post(f"/api/matches/{setup['match_id']}/submit", json={}, headers=tablet["headers"])
    assert submitted.status_code == 200, submitted.text
    assert _record_data(client, setup["blue"])["auto_winner"] == "blue"


def test_scorer_submit_refused_when_drafts_change_a_submitted_match_value(client):
    setup = scoring_setup(client)
    tablet = paired_device(client, role="scorer")
    assert _post_score(client, setup, "red", {**SHEET, "auto_winner": "red"}, tablet["headers"]).status_code == 200
    patch_draft(client, setup, "blue", {**SHEET, "auto_winner": "blue"}, headers=tablet["headers"])
    refused = client.post(f"/api/matches/{setup['match_id']}/submit", json={}, headers=tablet["headers"])
    assert refused.status_code == 409, refused.text
    assert refused.json()["detail"] == SCORE_ALREADY_SUBMITTED_DETAIL
    assert _record(client, setup["blue"]) is None
    assert _record_data(client, setup["red"])["auto_winner"] == "red"


def test_admin_correction_copies_to_other_side(client):
    setup = scoring_setup(client)
    assert _post_score(client, setup, "red", {**SHEET, "auto_winner": "blue"}).status_code == 200
    assert _post_score(client, setup, "blue", {**SHEET, "auto_winner": "blue"}).status_code == 200
    assert _scores(client, setup) == {"red": 9, "blue": 19}
    with listening(client, "admin") as heard:
        corrected = _post_score(client, setup, "red", {**SHEET, "auto_winner": "red"})
        assert corrected.status_code == 200, corrected.text
        settle(client, heard)
    blue = _record_data(client, setup["blue"])
    assert blue["auto_winner"] == "red"
    assert blue["high_balls"] == 3
    assert _scores(client, setup) == {"red": 19, "blue": 9}
    assert heard["admin"].events("ranking_updated")
    saved = {event["alliance_id"] for event in heard["admin"].events("score_saved")}
    assert saved == {setup["red"], setup["blue"]}


def test_default_sent_to_a_record_missing_the_key_rewrites_nothing(client):
    setup = scoring_setup(client)
    assert _post_score(client, setup, "red", {**SHEET, "auto_winner": "blue"}).status_code == 200
    assert _post_score(client, setup, "blue", {**SHEET, "auto_winner": "blue"}).status_code == 200
    with client.app.state.session_factory() as db:
        record = db.execute(select(ScoreRecord).where(ScoreRecord.alliance_id == setup["blue"])).scalars().first()
        record.data_json = json.dumps({key: value for key, value in json.loads(record.data_json).items() if key != "auto_winner"})
        db.commit()
    before = _record(client, setup["blue"]).data_json
    with listening(client, "admin") as heard:
        # "tie" is the default, so the blue record (no key, so holding the default) already agrees.
        assert _post_score(client, setup, "red", {**SHEET, "auto_winner": "tie"}).status_code == 200
        settle(client, heard)
    assert _record(client, setup["blue"]).data_json == before
    assert {event["alliance_id"] for event in heard["admin"].events("score_saved")} == {setup["red"]}


def test_scorer_cannot_change_other_sides_submitted_match_value(client):
    setup = scoring_setup(client)
    tablet = paired_device(client, role="scorer")
    headers = tablet["headers"]
    assert _post_score(client, setup, "red", {**SHEET, "auto_winner": "red"}, headers).status_code == 200
    refused = _post_score(client, setup, "blue", {**SHEET, "auto_winner": "blue"}, headers)
    assert refused.status_code == 409, refused.text
    assert refused.json()["detail"] == SCORE_ALREADY_SUBMITTED_DETAIL
    assert _record(client, setup["blue"]) is None
    assert _record_data(client, setup["red"])["auto_winner"] == "red"
    accepted = _post_score(client, setup, "blue", {**SHEET, "auto_winner": "red"}, headers)
    assert accepted.status_code == 200, accepted.text


def test_score_without_partner_record_writes_partner_draft(client):
    setup = scoring_setup(client)
    tablet = paired_device(client, role="scorer")
    patch_draft(client, setup, "blue", {"high_balls": 2}, headers=tablet["headers"])
    version = _drafts(client, setup)["blue"]["version"]
    with listening(client, "scorer") as heard:
        scored = _post_score(client, setup, "red", {**SHEET, "auto_winner": "blue"}, tablet["headers"])
        assert scored.status_code == 200, scored.text
        settle(client, heard)
    blue = _drafts(client, setup)["blue"]
    assert blue["data"] == {"high_balls": 2, "auto_winner": "blue"}
    assert blue["version"] == version + 1
    assert _record(client, setup["blue"]) is None
    assert setup["blue"] in [event["alliance_id"] for event in heard["scorer"].events("score_draft_changed")]


def test_score_without_partner_draft_creates_nothing(client):
    setup = scoring_setup(client)
    scored = _post_score(client, setup, "red", {**SHEET, "auto_winner": "blue"})
    assert scored.status_code == 200, scored.text
    assert _drafts(client, setup)["blue"]["version"] == 0
    assert _record(client, setup["blue"]) is None


@pytest.fixture()
def score_chase_client(tmp_path):
    """The example game as a seed-paired score-chase finals game."""
    plugins_root = tmp_path / "plugins"
    game = plugins_root / "games" / "example-game"
    shutil.copytree(FIXTURE_EXAMPLE_PLUGIN, game, ignore=shutil.ignore_patterns("__pycache__"))
    source = (game / "plugin.py").read_text()
    source = source.replace('"finals_format": "single_elimination"', '"finals_format": "score_chase"')
    source = source.replace('"alliance_selection": "captain_pick"', '"alliance_selection": "seed_pairing"')
    assert '"score_chase"' in source and '"seed_pairing"' in source
    (game / "plugin.py").write_text(source)
    shutil.copytree(SIMPLE_RANDOM_SCHEDULER_PLUGIN, plugins_root / "schedulers" / "simple_random")
    shutil.copytree(BALANCED_SCHEDULER_PLUGIN, plugins_root / "schedulers" / "balanced")
    app = create_app(
        db_path=str(tmp_path / "test.db"),
        plugins_root=str(plugins_root),
        config_path=tmp_path / "server-config.json",
    )
    with _AutoAuthTestClient(app) as test_client:
        yield test_client


def _solo_run(client) -> dict:
    session_id, team_ids = _setup_ranked_teams_for_example_game(client, 4)
    _rank_teams_directly_head_to_head(client, session_id, team_ids)
    assert client.post("/api/event/active-session", json={"session_id": session_id}).status_code == 200
    started = client.post("/api/finals/start", json={"session_id": session_id, "bracket_size": 2})
    assert started.status_code == 201, started.text
    match_id = started.json()["runs"][0]["match_id"]
    alliances = client.get(f"/api/matches/{match_id}").json()["alliances"]
    assert [alliance["station"] for alliance in alliances] == ["solo"]
    return {"match_id": match_id, "solo": alliances[0]["id"]}


def test_solo_run_refuses_match_item(score_chase_client):
    client = score_chase_client
    run = _solo_run(client)
    refused = patch_draft(client, run, "solo", {"auto_winner": "red"})
    assert refused.status_code == 422, refused.text
    assert refused.json()["detail"] == {"violations": ["auto_winner: This match has one side."]}
    assert patch_draft(client, run, "solo", {"auto_winner": "tie"}).status_code == 200
    assert patch_draft(client, run, "solo", {"high_balls": 4}).status_code == 200
    scored = client.post(
        f"/api/matches/{run['match_id']}/alliances/{run['solo']}/score",
        json={"data": {**SHEET, "auto_winner": "blue"}},
    )
    assert scored.status_code == 422, scored.text
    assert scored.json()["detail"] == {"violations": ["auto_winner: This match has one side."]}
    submitted = client.post(f"/api/matches/{run['match_id']}/submit", json={})
    assert submitted.status_code == 200, submitted.text
    assert _record_data(client, run["solo"])["auto_winner"] == "tie"
