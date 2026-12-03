# Skills timers: 3-second count-in

Status: approved in chat, 2026-12-03. Branch `skills-count-in`.

## Why

A teamwork match starts with a fixed 3-second count-in (`COUNTDOWN_SECONDS`),
with a beep each second, a big 3-2-1 on the TV and the start sound when the
period begins. A skills run starts its clock the instant someone presses
Start, so the driver gets no warning and the field TV jumps straight into the
countdown. The owner noticed the difference at a demo and wants skills runs to
count in the same way. This supersedes the 2026-11-23 in-match cues spec's line
"Skills timers have no count-in".

## Goals

- Every skills timer start (a field set's shared timer, or one field's own
  timer) begins with a 3-second count-in; the run's own clock (the type's
  `run_seconds`) starts only when the count-in ends.
- The count-in looks and sounds like a match's: a beep on each of 3, 2, 1, the
  start sound when the run clock starts (no longer when Start is pressed), and
  the full-screen 3-2-1 on skills TVs.
- Every place that shows a skills timer shows the count-in.

## Non-goals

- Configurable count-in length: it is the same fixed 3 s as matches.
- Changing teamwork matches, live-score rules, attempt limits, or the
  time-left tie-breaker.

## Behaviour (owner approved, 2026-12-03)

- **Start** (ready only, as today): the timer enters the count-in for 3 s,
  then runs for the type's `run_seconds`. The run's deadline is therefore
  start + 3 s + `run_seconds`.
- **Controls during a count-in** work as they do during a match's count-in
  (*my call*, approved):
  - **Pause** freezes the count-in where it is; **Resume** continues the
    count-in from there, then the full run.
  - **End** is an early end with the full run time as the time left
    (`remaining_seconds` = `run_seconds`, `ended_early` true).
  - **Reset** goes back to ready.
- A run that follows its set follows the set's count-in too. A field taking
  its own timer during the set's count-in copies the set's state, count-in
  included (as it copies any other state today).
- Live scores, Submit, attempt limits, "time left" and the next-batch rule
  treat a count-in as running, exactly as today's running state. Nothing new
  is scored during it; it simply comes first.

## Server

- Internally a count-in is the `running` phase with a count-in end time; every
  rule that checks `RUNNING` today (live scores, run creation following a
  running set, field timer copying, Submit's time left) keeps working
  unchanged.
- New columns on both `skills_set_timers` and `skills_runs` (edit the Alembic
  baseline in place, as every pre-release schema change does):
  - `count_in_until` (UTC datetime, nullable): when the count-in ends while it
    runs.
  - `count_in_seconds_at_pause` (float, nullable): count-in seconds left while
    paused in it.
- `COUNT_IN_SECONDS = 3` in `services/skills_runs.py`, equal to
  `match_control.COUNTDOWN_SECONDS` (import it, don't repeat the number).
- Start sets `count_in_until = now + 3` and `deadline = count_in_until +
  run_seconds`. Pause in a count-in stores the count-in left and keeps
  `remaining_seconds_at_pause = run_seconds`; Resume sets `count_in_until =
  now + that` and `deadline = count_in_until + remaining`. Pause after the
  count-in, End, Reset and the expiry rule behave as today and clear the
  count-in fields.
- **Reads.** `SkillsRunRead` and `SkillsSetTimerRead` report:
  - `phase: "countdown"` while the count-in has not ended (running or paused
    in it), else the existing `ready` / `running` / `ended`;
  - `count_in_until` (the count-in end, while it runs; null otherwise);
  - `count_in_remaining` (seconds of count-in left while paused in it; null
    otherwise);
  - `remaining_seconds` = `run_seconds` throughout the count-in (the clock
    shows the full run time under the 3-2-1);
  - `deadline` = the run deadline, as now.
  A client that doesn't know `countdown` sees a timer with a deadline 3 s
  further away; nothing breaks.
- The expiry announcement (`schedule_expiry`) also fires once at the count-in
  end, so screens that only refetch on events move from count-in to running.

## Clients

- **Shared clock rules** (`packages/shared/src/display/skillsClock.ts`):
  - `skillsClockPhase` returns `"countdown"` while `now < count_in_until`
    (or paused in a count-in), `"running"` after it (even if the last read
    said `countdown`), and `"ended"` past the deadline, as today;
  - `skillsClockSeconds` shows the full run time during the count-in;
  - a new `skillsCountInSeconds(timer, now)` gives the count-in seconds left
    (whole seconds, 3 to 1) or null;
  - `skillsClockActions` offers Pause/Resume, End and Reset during a count-in.
  - The `SkillsPhase` type gains `"countdown"`.
- **Sounds and flashes** (`packages/shared/src/cues/`): the skills cue rules
  beep on each count-in second (3, 2, 1) and play the start sound when the run
  clock starts, like a match count-in; a reset or End during a count-in is a
  stop like any live stop; a timer first seen already inside its count-in
  cues the seconds still to come.
- **TVs** (`apps/device/src/display/`): the skills field TV and the skills set
  TV show the same full-screen count-in overlay a match TV shows (extract the
  overlay from `InMatchView` into a shared display component, `data-testid`
  `count-in` kept), with the full run time behind it.
- **Scorer tablet** (`apps/device/src/scorer/`): the skills timer screen and
  the scoring screen's timer strip/sheet show "Starting… 3" (then 2, 1) during
  a count-in, with Pause/Resume, End and Reset available.
- **Admin Skills Control** (`apps/admin/src/skillsControl/`): the set timer
  and each field show the count-in the same way ("Starting… 3"), with its
  controls.
- Every new string in en and zh (admin and device locales).

## Tests

- **Server (pytest)**: start enters the count-in (read `countdown`,
  `count_in_until` 3 s ahead, deadline 3 s + run length); the read turns
  `running` after the count-in; pause/resume inside the count-in (count-in
  continues, run time intact); End inside the count-in (early end, full time
  left); Reset; a run following the set inherits its count-in; a field taking
  its own timer mid count-in copies it; Submit after the count-in; the live
  total is still sent during the count-in; the expiry announcement fires at
  the count-in end.
- **Shared unit (Vitest)**: the clock rules across the count-in boundary,
  paused count-in, and the skills cue rules (3 beeps then start; stop on reset
  in the count-in; first seen mid count-in).
- **Device / admin unit**: the overlay on both skills TVs; "Starting…" on the
  tablet and in Skills Control.
- **Playwright**: a skills field TV shows the count-in overlay then the
  countdown, and a tablet-started run shows "Starting…" then runs (update the
  existing skills specs that assume the clock starts at once).

## Left to the builder

Component names and the exact copy of "Starting…" (en and zh), as long as it
reads the same on the tablet and in Skills Control.
