import datetime as dt

from tournament_server.services.violation_rules import (
    Entry,
    can_edit,
    count_since_major,
    escalation_due,
)

T0 = dt.datetime(2026, 1, 1, 12, 0, tzinfo=dt.timezone.utc)


def e(level, type_id, minutes, id_):
    return Entry(level, type_id, T0 + dt.timedelta(minutes=minutes), id_)


def test_count_all_minors_without_major():
    entries = [e("minor", 1, 0, 1), e("minor", 1, 1, 2), e("minor", 1, 2, 3), e("minor", 2, 3, 4)]
    assert count_since_major(entries, 1) == 3


def test_count_resets_after_major():
    entries = [e("minor", 1, 0, 1), e("minor", 1, 1, 2), e("major", 1, 2, 3), e("minor", 1, 3, 4)]
    assert count_since_major(entries, 1) == 1


def test_major_of_other_type_does_not_reset():
    entries = [e("minor", 1, 0, 1), e("minor", 1, 1, 2), e("major", 2, 2, 3)]
    assert count_since_major(entries, 1) == 2


def test_yellow_card_does_not_count():
    entries = [e("minor", 1, 0, 1), e("yellow_card", 1, 1, 2)]
    assert count_since_major(entries, 1) == 1


def test_ties_broken_by_id():
    entries = [e("minor", 1, 0, 3), e("major", 1, 0, 2), e("minor", 1, 0, 1)]
    # order by id: minor(1), major(2), minor(3) -> 1
    assert count_since_major(entries, 1) == 1


def test_escalation_due_at_threshold():
    assert not escalation_due(2, 3)
    assert escalation_due(3, 3)
    assert escalation_due(4, 3)


def test_can_edit_window():
    def edit(**kw):
        args = dict(
            is_admin=False, caller_device_id=5, recorded_by_device_id=5,
            recorded_at=T0, now=T0 + dt.timedelta(minutes=9, seconds=59),
        )
        args.update(kw)
        return can_edit(**args)

    assert edit()
    assert not edit(now=T0 + dt.timedelta(minutes=10, seconds=1))
    assert not edit(caller_device_id=6)
    assert edit(is_admin=True, caller_device_id=None, now=T0 + dt.timedelta(days=1))
    assert not edit(recorded_by_device_id=None)
