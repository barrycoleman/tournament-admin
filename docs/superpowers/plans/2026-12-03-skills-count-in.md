# Skills Count-in Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Every skills timer start counts in for 3 seconds before the run clock starts, with the match count-in's beeps, TV overlay and a "Starting…" line on the tablet and in Skills Control.

**Architecture:** The server keeps a count-in as the internal `running` phase plus a count-in end time, so every existing running rule is untouched, and only the read schemas report `phase: "countdown"`. The shared clock rules learn the new phase and move to running locally at `count_in_until`. The TVs reuse the match TV's count-in overlay, and the tablet and admin show the phase label.

**Tech Stack:** FastAPI + SQLAlchemy + Alembic (baseline edited in place), pytest; React + TypeScript, Vitest, Playwright.

**Spec:** `docs/superpowers/specs/2026-12-03-skills-count-in-design.md`

## Global Constraints

- Count-in length: 3 seconds, `COUNT_IN_SECONDS` in `services/skills_runs.py` imported from `match_control.COUNTDOWN_SECONDS`. The frontend reuses `COUNT_IN_SECONDS` from `packages/shared/src/cues/cues.ts`. Never repeat the literal 3.
- Run deadline at Start = start + 3 s + the type's `run_seconds`.
- Reads report `phase: "countdown"` during the count-in (running or paused in it), with `count_in_until` (while it runs, else null), `count_in_remaining` (while paused in it, else null), `remaining_seconds` = `run_seconds`, and `deadline` = the run deadline.
- Internally a count-in is `RUNNING`. Live scores, Submit, attempt limits, time left and the next-batch rule must not change.
- End during a count-in: an early end with the full run time as time left.
- Pause and Resume inside a count-in: the count-in continues from where it stopped, then the full run.
- New schema columns go into `_alembic/versions/000000000001_baseline.py` in place, regenerated per `server/CLAUDE.md` "Database migrations". No new revision.
- Every new string goes in en and zh, in both the admin and device locales (the `scoring.*` strings are copied into the device locales).
- Never reference any real-world competition brand or product name anywhere, including commit messages.
- Commit trailer, exactly: `Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>`.

## Review Focus

1. **Pause in the count-in, then resume.** The run must still get its full `run_seconds` after the count-in ends, not a run shortened by the pause or by rounding. This is pinned in Task 1.
2. **A field leaving its set during the set's count-in.** The field's own timer must copy the count-in (same end time), not start running at once. This is pinned in Task 1.
3. **A TV or tablet that loads in the middle of a count-in.** The overlay shows the right number (2 or 1, not 3). The sounds play only the seconds still to come and the start sound once, with no start sound at load. This is pinned in Tasks 2 and 3.
4. **The client crossing `count_in_until` between server reads.** It shows running and counts the run down on the server-offset clock that the screen already uses. It must not stick on "countdown" until the next event. This is pinned in Task 2.
5. **Reset or End during a count-in.** The overlay goes away at once, a STOP cue plays, and End stores the time left as `run_seconds`. This is pinned in Tasks 1 to 3.

---

### Task 1: Server count-in

**Files:**
- Modify: `server/src/tournament_server/models/scoring_draft.py` (`SkillsSetTimer`, `SkillsRun`)
- Modify: `server/src/tournament_server/_alembic/versions/000000000001_baseline.py`
- Modify: `server/src/tournament_server/services/skills_runs.py` (`TimerState`, `timer_state`, `_copy_state`, `_apply_action`, `_run_read`, `_timer_read`, `schedule_expiry` callers)
- Modify: `server/src/tournament_server/schemas/skills_run.py` (`SkillsRunRead`, `SkillsSetTimerRead`)
- Modify: `server/src/tournament_server/routers/skills_runs.py` (expiry scheduling)
- Test: `server/tests/test_skills_timers.py`, `server/tests/test_skills_runs.py`, `server/tests/test_live_scores.py` (helpers in `skills_run_helpers.py`)
- Docs: `server/CLAUDE.md` "Live scoring" → "Skills runs and timers" paragraph

**Interfaces:**
- Produces (wire contract for Tasks 2–5):
  - `SkillsRunRead` / `SkillsSetTimerRead` gain `count_in_until: datetime | None` and `count_in_remaining: float | None`.
  - `phase` may be `"countdown"`.
- Produces: `COUNT_IN_SECONDS`.
- Produces: `TimerState.count_in_until: datetime | None` and `TimerState.count_in_remaining: float | None`. Both default to None, so existing constructions still work.

- [ ] **Step 1: Write the failing tests.** Use the existing timer-test pattern (freeze or offset `utc_now` the way those tests already do). Add:
  - `test_start_enters_count_in`: after Start, the set read has `phase == "countdown"`, `count_in_until` = start + 3 s, `deadline` = start + 3 s + `run_seconds`, and `remaining_seconds == run_seconds`.
  - `test_count_in_turns_running`: 3 s later the read is `phase == "running"`, `count_in_until is None`, and the deadline is unchanged.
  - `test_pause_resume_in_count_in`:
    - pause 1 s in: `phase == "countdown"`, `paused`, `count_in_remaining == 2`, `remaining_seconds == run_seconds`;
    - resume 10 s later: `count_in_until` = resume + 2 s and `deadline` = resume + 2 s + `run_seconds`.
  - `test_end_in_count_in_is_early_end_with_full_time`: `phase == "ended"`, `ended_early`, `remaining_seconds == run_seconds`.
  - `test_reset_in_count_in`: back to ready, with the count-in fields cleared.
  - `test_pause_after_count_in_unchanged`: the existing pause and resume behaviour still holds once running.
  - Field-level equivalents in `test_skills_runs.py`:
    - a run following the set reads its count-in;
    - a field timer action during the set's count-in copies `count_in_until` (Review Focus 2);
    - Submit after End in the count-in records time left = `run_seconds`.
  - `test_live_scores.py`: the live total is sent while a following run is in the count-in.
  - The expiry announcement is scheduled at `count_in_until` as well as at the deadline. Assert through the same seam the existing expiry tests use, or by patching `schedule_expiry` and checking it was called with both times.
- [ ] **Step 2: Run them and see them fail.** `cd server && .venv/bin/pytest tests/test_skills_timers.py tests/test_skills_runs.py tests/test_live_scores.py -q`
- [ ] **Step 3: Implement.**
  - Columns on both models:
    - `count_in_until: Mapped[dt.datetime | None]` (`UTCDateTime`, default None);
    - `count_in_seconds_at_pause: Mapped[float | None]` (`Float`, default None).
  - Regenerate the baseline in place.
  - `timer_state`:
    - running, not paused, and `now < count_in_until`: `TimerState(RUNNING, deadline, False, run_seconds_left, count_in_until=...)`. `remaining` is the whole seconds from `count_in_until` to the deadline.
    - paused with `count_in_seconds_at_pause` set: `TimerState(RUNNING, None, True, remaining_seconds_at_pause, count_in_remaining=...)`.
  - `_apply_action`:
    - Start sets `count_in_until = now + COUNT_IN_SECONDS` and `deadline = count_in_until + length`.
    - Pause in a count-in stores `count_in_seconds_at_pause = (count_in_until - now)` and `remaining_seconds_at_pause = length part`.
    - Resume restores the count-in.
    - End in a count-in ends early with `remaining = length part`.
    - Reset, and End or Pause after the count-in, clear both fields.
  - `_copy_state` copies both fields.
  - `_run_read` / `_timer_read` map a state with `count_in_until` or `count_in_remaining` to `phase="countdown"`.
  - The routers also call `schedule_expiry` for `count_in_until` when it is set.
- [ ] **Step 4: Run the tests, then the whole server suite.** `.venv/bin/pytest -q`. Expect everything green, including `test_alembic_drift.py`.
- [ ] **Step 5: Update `server/CLAUDE.md`'s skills timer paragraph** with the count-in rules and the new read fields, then commit.

### Task 2: Shared clock and cue rules

**Files:**
- Modify: `frontend/packages/shared/src/display/skillsClock.ts` (`SkillsClockState`, `skillsClockPhase`, `skillsClockSeconds`, `skillsClockActions`, new `skillsCountInSeconds`), and its export in `display/index.ts`
- Modify: `frontend/packages/shared/src/scoring/types.ts` (`SkillsPhase` gains `"countdown"`; `SkillsRun` / set-timer read types gain `count_in_until: string | null` and `count_in_remaining: number | null`)
- Modify: `frontend/packages/shared/src/scoring/SkillsRunPanel.tsx`:
  - `timerSeconds` shows the full run time during the count-in;
  - `TimerButtons` offers Pause/Resume and End in the `countdown` phase as for `running`.
- Modify: `frontend/packages/shared/src/cues/cues.ts` (`SkillsReading.phase` gains `"countdown"`, `skillsCues`) and `cues/useTimerCues.ts` (`useSkillsReading`)
- Test: `frontend/packages/shared/tests/skillsClock.test.ts`, `frontend/packages/shared/tests/cues.test.ts`, and the `SkillsRunPanel` tests if present

**Interfaces:**
- Consumes: Task 1's wire fields.
- Produces:
  - `skillsClockPhase(timer, nowMs): "ready" | "countdown" | "running" | "ended"`. It is `"countdown"` when `phase === "countdown"` and either paused, or `count_in_until` is in the future at `nowMs`. A `countdown` read whose `count_in_until` has passed reads `"running"` (or `"ended"` past the deadline).
  - `skillsCountInSeconds(timer, nowMs): number | null`. Whole seconds of count-in left, clamped to 1..`COUNT_IN_SECONDS`, using `ceil(x - 1e-9)` like `InMatchView`. It returns `count_in_remaining` rounded up when paused, and null outside a count-in.
  - `skillsClockSeconds` during the count-in is `remaining_seconds ?? fullSeconds`.
  - `skillsClockActions` during the count-in is `[paused ? "resume" : "pause", "end", "reset"]`.

- [ ] **Step 1: Write the failing tests.**
  - Clock rules:
    - start + 0.2 s → `countdown`, count-in 3, clock = full;
    - start + 2.5 s → count-in 1;
    - start + 3.1 s from the same read → `running`, clock = full − 0.1 (Review Focus 4);
    - paused count-in with 2 left → `countdown`, count-in 2, actions `["resume","end","reset"]`.
  - `skillsCues`:
    - ready → countdown at 3 → `[BEEP]`;
    - 3→2 → `[BEEP]`, 2→1 → `[BEEP]`;
    - countdown → running at the full run time → `[START]`;
    - countdown → ready → `[STOP]`;
    - countdown → ended early → `[STOP]`;
    - first reading of a new timer already in a count-in at 2 → no cue for that reading, then a BEEP at 1 and START (Review Focus 3);
    - a paused count-in → silent.
  - Use the cue constants and helpers already in `cues.ts`. Match the match count-in's behaviour (`matchCues` for `countdown_driver`) wherever the rules are the same.
- [ ] **Step 2: Run them and see them fail.** `cd frontend/apps/device && npx vitest run ../../packages/shared/tests/skillsClock.test.ts ../../packages/shared/tests/cues.test.ts`. The shared package's own `npx vitest run` works too.
- [ ] **Step 3: Implement** the signatures above. `useSkillsReading` passes the countdown phase and the count-in whole seconds through, so the cues can count the count-in.
- [ ] **Step 4: Run the shared suite plus `npx tsc -b` in `apps/admin` and `apps/device`.** Fix type errors in consumers only where needed to compile. Leave the display and label work to Tasks 3 and 4.
- [ ] **Step 5: Commit.**

### Task 3: Skills TVs show the count-in

**Files:**
- Create: `frontend/apps/device/src/display/components/CountInOverlay.tsx`. Extracted from `InMatchView.tsx`'s overlay; props `{ seconds: number }`; renders `div.count-in-overlay[data-testid="count-in"]` with `FitText`.
- Modify: `frontend/apps/device/src/display/components/InMatchView.tsx` to use it, with no visual change.
- Modify: `frontend/apps/device/src/display/SkillsFieldDisplay.tsx` and `SkillsSetDisplay.tsx`. While `skillsClockPhase` is `"countdown"`, show the run as loaded (team, type, full run time) with `<CountInOverlay seconds={skillsCountInSeconds(...)}>` over it, on the server-offset clock both screens already use.
- Test: `frontend/apps/device/tests/unit/skillsDisplays.test.tsx` and the existing in-match overlay test.

**Interfaces:**
- Consumes: `skillsClockPhase` and `skillsCountInSeconds` from Task 2.

- [ ] **Step 1: Write the failing tests.**
  - The field TV with a run in the count-in shows `getByTestId("count-in")` with "3" and the full run time. At 2.5 s it shows "1". Past `count_in_until` the overlay is gone and the countdown runs.
  - The same for the set TV.
  - A reset read (phase `ready`) removes the overlay.
- [ ] **Step 2: Run them and see them fail.** `cd frontend/apps/device && npx vitest run tests/unit/skillsDisplays.test.tsx`
- [ ] **Step 3: Implement** the overlay extraction and wire it into both screens.
- [ ] **Step 4: Run the device suite and `npx tsc -b`.**
- [ ] **Step 5: Commit.**

### Task 4: Tablet and Skills Control show "Starting…"

**Files:**
- Modify: `frontend/apps/device/src/scorer/SkillsTimer.tsx` (`RunPhase`, `useRunSeconds`) and the skills scoring screen's timer strip and sheet (`SkillsScoring.tsx` / `SkillsSheet`, wherever `RunPhase` or the phase label renders)
- Modify: `frontend/packages/shared/src/scoring/SkillsRunPanel.tsx` (its phase line)
- Modify: `frontend/apps/admin/src/skillsControl/SkillsSetCard.tsx` (`phaseKey`: a count-in reads `countdown`, paused or not)
- Strings (en + zh; admin and device locales):
  - `scoring.skills.phase.countdown`: en "Starting… {{seconds}}", zh "即将开始… {{seconds}}";
  - Skills Control's own state key for `countdown`, if it uses a separate namespace, with the same text.
- Test: `frontend/apps/device/tests/unit/skillsFlow.test.tsx`, `frontend/apps/admin/tests/unit/SkillsControlRoute.test.tsx` and the `SkillsRunPanel` tests.

**Interfaces:**
- Consumes: `skillsCountInSeconds` and the new `SkillsPhase` from Task 2.

- [ ] **Step 1: Write the failing tests.**
  - The tablet timer screen with a run in the count-in reads "Starting… 3" and shows the full run time. It offers Pause and End (End asks first, as today). Past the count-in it reads "Running".
  - Skills Control's set timer and field row read "Starting… 3" during a count-in and offer Pause, End and Reset.
  - A paused count-in reads "Paused" (the existing label), keeping Resume.
- [ ] **Step 2: Run them and see them fail.**
- [ ] **Step 3: Implement.** The label takes `seconds` from `skillsCountInSeconds` on the same clock the screen's countdown uses (`useClockNow` on the tablet, the page's `now` in Skills Control).
- [ ] **Step 4: Run the device, admin and shared suites and `npx tsc -b` in both apps.**
- [ ] **Step 5: Commit.**

### Task 5: End-to-end tests and docs

**Files:**
- Modify: `frontend/apps/admin/tests/e2e/scorerSkills.spec.ts`, `liveScoring.spec.ts` (Skills Control with a skills field TV), `tvCues.spec.ts` (skills set cues), and `skillsChallenges.spec.ts` if it starts timers. Update every assertion that assumed the run clock starts at once: for example, a clock that should read below the full time right after Start now does so only after 3 s.
- Docs: `frontend/CLAUDE.md`:
  - the skills timer rules sentence in "Live scoring (shared)";
  - the skills TV lines in "Display mode";
  - Skills Control;
  - the Scorer tablet skills part;
  - the spec descriptions for the changed E2E files.

- [ ] **Step 1: Add the new E2E checks.**
  - `scorerSkills.spec.ts`: after Start on the tablet, the timer reads "Starting…" and then counts down from the full run time, with the clock below the full time only after the count-in.
  - `liveScoring.spec.ts`: the skills field TV shows `getByTestId("count-in")` right after Start and then the countdown.
  - `tvCues.spec.ts`: a skills set start logs three `beep` cues and then `start`.
- [ ] **Step 2: Run** `cd frontend/apps/admin && npx playwright test scorerSkills liveScoring tvCues skillsChallenges`, fix the broken assumptions, then run the full `npm run test:e2e` once.
- [ ] **Step 3: Update `frontend/CLAUDE.md`, then commit.**
