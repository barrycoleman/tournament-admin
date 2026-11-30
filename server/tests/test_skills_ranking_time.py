from test_skills_ranking import ORDER, NUMBERS, rank

from tournament_server.services.skills_ranking import OVERALL, AttemptScore

DRIVER = frozenset({"driver"})


def a(team, skills_type, score, seconds_left=None):
    return AttemptScore(1, team, skills_type, score, seconds_left)


def ranks(attempts, tab, time_types):
    from tournament_server.services.skills_ranking import rank_skills

    rows = rank_skills(attempts, ["autonomous", "driver"], tab, 3, ORDER, NUMBERS, time_types)
    return [(r.rank, r.team_id) for r in rows]


def test_type_tab_time_breaks_full_tie_only():
    attempts = [a(1, "driver", 50, 7), a(1, "driver", 40), a(2, "driver", 50, 2), a(2, "driver", 40)]
    assert ranks(attempts, "driver", DRIVER) == [(1, 1), (2, 2)]
    assert ranks(attempts, "driver", frozenset()) == [(1, 1), (1, 2)]


def test_time_never_beats_deeper_attempts():
    attempts = [a(1, "driver", 50, 0), a(1, "driver", 45), a(2, "driver", 50, 9), a(2, "driver", 40)]
    assert ranks(attempts, "driver", DRIVER) == [(1, 1), (2, 2)]


def test_best_attempt_is_highest_time_among_equal_scores():
    attempts = [a(1, "driver", 50, 1), a(1, "driver", 50, 6), a(2, "driver", 50, 3), a(2, "driver", 50, 2)]
    assert ranks(attempts, "driver", DRIVER) == [(1, 1), (2, 2)]
    # Team 1's best time is 6, not 1: it beats a team whose best time is 5.
    attempts = [a(1, "driver", 50, 1), a(1, "driver", 50, 6), a(2, "driver", 50, 5), a(2, "driver", 50, 0)]
    assert ranks(attempts, "driver", DRIVER) == [(1, 1), (2, 2)]


def test_overall_sums_time_of_opted_in_bests():
    attempts = [
        a(1, "autonomous", 10, 1), a(1, "driver", 20, 5),
        a(2, "autonomous", 10, 9), a(2, "driver", 20, 3),
    ]
    # autonomous is not opted in, so team 2's extra autonomous time is ignored.
    assert ranks(attempts, OVERALL, DRIVER) == [(1, 1), (2, 2)]
    assert ranks(attempts, OVERALL, frozenset()) == [(1, 1), (1, 2)]


def test_missing_time_counts_zero():
    attempts = [a(1, "driver", 50, None), a(2, "driver", 50, 3)]
    assert ranks(attempts, "driver", DRIVER) == [(1, 2), (2, 1)]


def test_no_opt_in_leaves_keys_unchanged():
    from tournament_server.services.skills_ranking import rank_skills

    attempts = [a(1, "driver", 50, 7), a(2, "driver", 50, 2)]
    with_time = rank_skills(attempts, ["autonomous", "driver"], "driver", 3, ORDER, NUMBERS)
    assert [(r.rank, r.team_id) for r in with_time] == [(1, 1), (1, 2)]


def test_time_is_compared_after_all_scores_even_with_different_attempt_counts():
    attempts = [a(1, "driver", 50, 45), a(1, "driver", 40), a(2, "driver", 50), a(2, "driver", 40), a(2, "driver", 30)]
    assert ranks(attempts, "driver", DRIVER) == [(1, 2), (2, 1)]
