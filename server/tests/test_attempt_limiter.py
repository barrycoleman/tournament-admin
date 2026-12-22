import pytest

from tournament_server.services.attempt_limiter import AttemptLimiter, TooManyAttempts


def make_limiter():
    now = [0.0]
    return AttemptLimiter(clock=lambda: now[0]), now


def fail(limiter, key, times=1):
    for _ in range(times):
        limiter.record_failure(key)


def test_five_misses_then_thirty_second_wait():
    limiter, now = make_limiter()
    fail(limiter, "k", 4)
    assert limiter.wait_seconds("k") == 0
    fail(limiter, "k")
    assert limiter.wait_seconds("k") == 30
    now[0] = 29.5
    assert limiter.wait_seconds("k") == 1
    now[0] = 30.0
    assert limiter.wait_seconds("k") == 0


def test_doubles_after_each_further_miss():
    limiter, now = make_limiter()
    fail(limiter, "k", 5)
    expected_waits = [60, 120, 240, 300, 300]
    wait = 30
    for expected in expected_waits:
        now[0] += wait
        assert limiter.wait_seconds("k") == 0
        fail(limiter, "k")
        assert limiter.wait_seconds("k") == expected
        wait = expected


def test_success_clears_count():
    limiter, _ = make_limiter()
    fail(limiter, "k", 5)
    limiter.record_success("k")
    assert limiter.wait_seconds("k") == 0
    fail(limiter, "k", 4)
    assert limiter.wait_seconds("k") == 0


def test_keys_are_independent():
    limiter, _ = make_limiter()
    fail(limiter, "a|login:admin", 5)
    assert limiter.wait_seconds("a|login:admin") == 30
    assert limiter.wait_seconds("a|login:scorer") == 0
    assert limiter.wait_seconds("b|login:admin") == 0


def test_check_raises_with_retry_after():
    limiter, _ = make_limiter()
    limiter.check("k")  # no failures: allowed
    fail(limiter, "k", 5)
    with pytest.raises(TooManyAttempts) as caught:
        limiter.check("k")
    assert caught.value.retry_after == 30


def test_old_keys_are_pruned():
    limiter, now = make_limiter()
    fail(limiter, "x", 5)
    now[0] = 4000.0
    fail(limiter, "y")
    assert limiter.wait_seconds("x") == 0
    fail(limiter, "x")
    assert limiter.wait_seconds("x") == 0
