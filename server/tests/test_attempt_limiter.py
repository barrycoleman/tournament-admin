import threading

import pytest

from tournament_server.services.attempt_limiter import AttemptLimiter, TooManyAttempts


def make_limiter():
    now = [0.0]
    return AttemptLimiter(clock=lambda: now[0]), now


def fail(limiter, key, times=1):
    for _ in range(times):
        limiter.admit(key)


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


def test_admit_raises_with_retry_after_during_wait():
    limiter, _ = make_limiter()
    fail(limiter, "k", 5)
    with pytest.raises(TooManyAttempts) as caught:
        limiter.admit("k")
    assert caught.value.retry_after == 30


def test_release_gives_a_try_back():
    limiter, _ = make_limiter()
    fail(limiter, "k", 4)
    previous = limiter.admit("k")
    limiter.release("k", previous)
    assert limiter.wait_seconds("k") == 0
    limiter.admit("k")
    assert limiter.wait_seconds("k") == 30


def test_simultaneous_tries_admit_at_most_five():
    limiter, _ = make_limiter()
    barrier = threading.Barrier(20)
    admitted = []

    def attempt():
        barrier.wait()
        try:
            limiter.admit("k")
            admitted.append(1)
        except TooManyAttempts:
            pass

    threads = [threading.Thread(target=attempt) for _ in range(20)]
    for thread in threads:
        thread.start()
    for thread in threads:
        thread.join()
    assert len(admitted) == 5


def test_old_keys_are_pruned():
    limiter, now = make_limiter()
    fail(limiter, "x", 5)
    now[0] = 4000.0
    fail(limiter, "y")
    assert limiter.wait_seconds("x") == 0
    fail(limiter, "x")
    assert limiter.wait_seconds("x") == 0


def test_release_after_a_wait_starts_no_new_wait():
    limiter, now = make_limiter()
    fail(limiter, "k", 5)
    now[0] = 31.0
    previous = limiter.admit("k")
    limiter.release("k", previous)
    assert limiter.wait_seconds("k") == 0


def test_release_of_a_first_try_forgets_the_key():
    limiter, _ = make_limiter()
    previous = limiter.admit("k")
    limiter.release("k", previous)
    fail(limiter, "k", 4)
    assert limiter.wait_seconds("k") == 0
