# Scorer App (Tablet) Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Turn the paired scorer tablet into a working scorer app: choose a field, score teamwork matches and skills runs with the clock, review with teams, submit, move on. Keep the time left at an early end, and let games use it as a last tie-breaker.

**Architecture:** The server already has drafts, submit, skills runs, timers and bindings. This plan adds four small server pieces:
- time left stored with scores;
- an opt-in time tie-break;
- per-alliance "done" marks on drafts;
- in-memory "who has this match open" presence.

The shared scoring package gains a review sheet and a few props on the existing scoring page. The device app's `scorer/` folder gets the screens, routed by component state (no URLs).

**Tech Stack:**
- Server: FastAPI, SQLAlchemy/SQLite, pytest.
- Frontend: React + TypeScript + TanStack Query + react-i18next. Vitest for unit tests, Playwright for end-to-end.

**Spec:** `docs/superpowers/specs/2026-11-27-scorer-app-design.md` (read it first; section refs below are to it).

## Global Constraints

- Never write any real-world competition brand or product name anywhere: code, comments, strings, commit messages.
- Every new user-facing string goes in both `en` and `zh` locale files (device app: `frontend/apps/device/src/i18n/{en,zh}/device.json`; admin: `frontend/apps/admin/src/i18n/{en,zh}/admin.json`; shared scoring strings go wherever the existing `scoring.*` keys live).
- Schema changes edit the baseline migration in place: `server/src/tournament_server/_alembic/versions/000000000001_baseline.py`. `tests/test_alembic_drift.py` must stay green.
- Time left is whole seconds (int), nullable. It is shown as `m:ss`, for example "0:07 left", and only when set.
- Submitted scores can never be changed by a scorer or referee device. Only an admin can change them.
- Work on branch `scorer-app` in the main checkout (no worktrees). Commit trailer: `Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>`.
- Server tests: `cd server && .venv/bin/pytest -q`. Frontend unit tests: `cd frontend/apps/<app> && npx vitest run`. Typecheck: `npx tsc -b` per app (`npm run typecheck` is a no-op). E2E: `cd frontend/apps/admin && npx playwright test <spec>`.
- New Playwright specs use their own isolated-server ports. The ones in use are 8125–8215, so take backend 8223/8233 with matching frontend and device ports (5284/5285, 5294/5295).
- Touch targets in new tablet screens are at least 48 px. Layouts work from 768 px wide, portrait or landscape.

## Review Focus

1. **Reload mid-flow.** A tablet reloaded on the scoring or review screen loses only its local view state. Drafts, done marks and skills runs come back from the server, and a skills field with a run reopens on that run. Covered in Task 9, step 1 and Task 8, step 1.
2. **Presence goes stale.** A tablet that crashes without sending `DELETE …/viewing` must stop blocking "next" after the expiry. Covered in Task 4, step 1 (`test_viewing_expires`).
3. **The active session changes or the binding is cleared mid-scoring.** No crash. The tablet finishes sending what's queued, then shows the field question. Covered in Task 7, step 1.
4. **Done mark races an edit.** Blue marks done while red edits a blue item from another tablet. The edit clears the mark, and every tablet sees it cleared. Covered in Task 3, step 1.
5. **Skills last attempt raced on two fields.** A submit 409 shows "This team has no <type> runs left" with Discard, not a generic error. Covered in Task 9, step 1.

---

### Task 1: Keep time left with submitted scores

**Files:**
- Modify: `server/src/tournament_server/models/match.py` (add `seconds_left_at_finish`)
- Modify: `server/src/tournament_server/models/skills.py` (`SkillsAttempt.seconds_left`)
- Modify: `server/src/tournament_server/_alembic/versions/000000000001_baseline.py`
- Modify: `server/src/tournament_server/services/score_submission.py` (`after_scores_written`)
- Modify: `server/src/tournament_server/services/skills_runs.py` (`_submit_run`)
- Modify: `server/src/tournament_server/services/skills.py` (`new_attempt`), `server/src/tournament_server/routers/skills.py` (attempt create/update), `server/src/tournament_server/schemas/skills.py`, the `MatchRead` schema and `routers/matches.py::_to_match_read`
- Test: `server/tests/test_time_left.py`

**Interfaces:**
- Produces:
  - `Match.seconds_left_at_finish: int | None` and `MatchRead.seconds_left_at_finish: int | None`.
  - `SkillsAttempt.seconds_left: int | None` and `SkillsAttemptRead.seconds_left: int | None`.
  - `new_attempt(..., field_id=..., seconds_left: int | None = None)`.
  - Admin `POST /api/sessions/{id}/skills/attempts` and `PUT /api/skills/attempts/{id}` accept optional `seconds_left: int | None` (≥ 0).

- [ ] **Step 1: Write failing tests** in `test_time_left.py`, using the helpers in `tests/live_helpers.py` and `tests/skills_run_helpers.py`:
  - `test_match_finish_keeps_time_left_after_early_end`: start the match, End it with 7 s left (freeze the clock as the existing match-control tests do), submit the drafts. Assert `GET /api/matches/{id}` has `seconds_left_at_finish == 7`.
  - `test_match_finish_null_when_clock_ran_out`: let the clock run out, then submit. Assert `seconds_left_at_finish is None`.
  - `test_match_finish_survives_timer_reset`: after submit, admin `POST /api/matches/{id}/reset` with scope `section`. Assert the value is still 7.
  - `test_admin_score_sets_finish_when_ended_early`: admin `POST …/alliances/{aid}/score` for every alliance after an early End with 12 s left. Assert 12.
  - `test_skills_attempt_keeps_time_left_from_run`: run on the field's own timer, End with 53 s left, submit. Assert the attempt's `seconds_left == 53`. Repeat with a run following the set timer.
  - `test_admin_attempt_seconds_left_optional`: create an attempt with `seconds_left: 5` and get 5 back; update it to null and get None back; send `-1` and get a 422.

- [ ] **Step 2: Run** `.venv/bin/pytest tests/test_time_left.py -q`. Expected: FAIL (no such field).

- [ ] **Step 3: Implement.**
  - In `after_scores_written`, when the match becomes `completed`, set `match.seconds_left_at_finish = match.remaining_seconds_at_end if match.ended_early else None`.
  - When the match is already completed (an admin correction), change it only if `ended_early` is true, so a later reset never wipes it.
  - In `_submit_run`, read `effective_timer(run, set_timer)` before the delete. If its phase is `ended` and it ended early, pass `seconds_left=state.remaining`.
  - Add both columns to the baseline migration.

- [ ] **Step 4: Run** `.venv/bin/pytest tests/test_time_left.py tests/test_alembic_drift.py tests/test_draft_submit.py tests/test_skills_runs*.py -q`. Expected: PASS.

- [ ] **Step 5: Commit.**

### Task 2: Time left as the last tie-breaker

**Files:**
- Modify: `server/src/tournament_server/services/skills_ranking.py`, `server/src/tournament_server/services/skills.py` (caller at line ~125)
- Modify: `server/src/tournament_server/services/finals.py::recompute_finals_results` (score-chase ordering, line ~437)
- Modify: `server/src/tournament_server/plugin_registry/conformance.py` (`_SKILLS_TYPE_KEYS` optional key, `_check_match_format` optional key)
- Test: `server/tests/test_skills_ranking_time.py`, `server/tests/test_finals_time_tiebreak.py`, and an addition to the conformance tests

**Interfaces:**
- Consumes: `SkillsAttempt.seconds_left` and `Match.seconds_left_at_finish` (Task 1).
- Produces:
  - `AttemptScore` gains `seconds_left: int | None = None`.
  - `rank_skills(..., time_types: frozenset[str] = frozenset())`, where `time_types` holds the skills type keys whose plugin entry has `time_left_breaks_ties: True`.

- [ ] **Step 1: Write failing tests.** These are pure-function tests on `rank_skills`:
  - `test_type_tab_time_breaks_full_tie_only`:
    - A has attempts [50 (t=7), 40]; B has [50 (t=2), 40]. On the type tab with the type in `time_types`, A ranks 1 and B ranks 2.
    - Without the type in `time_types`, both are rank 1.
  - `test_time_never_beats_deeper_attempts`: A has [50 (t=0), 45]; B has [50 (t=9), 40]. A ranks 1. Time comes last, after the depth comparison.
  - `test_best_attempt_is_highest_time_among_equal_scores`: A has [50 (t=1), 50 (t=6)]. A's time key is 6.
  - `test_overall_sums_time_of_opted_in_bests`: two types, only `driver` opted in. The teams tie on every score key. The one whose driver best has more time ranks higher, and the other type's time is ignored.
  - `test_missing_time_counts_zero`: None vs 3 → the team with 3 ranks higher.
  - In `test_finals_time_tiebreak.py`:
    - `test_score_chase_tie_ordered_by_time_left`: with `match_format()["finals_time_left_breaks_ties"] = True`, two runs with equal scores and finish times 4 and 9 → the alliance with 9 ranks 1.
    - `test_score_chase_tie_ignores_time_without_flag`: the existing seed order holds.
  - Conformance:
    - `time_left_breaks_ties: "yes"` fails "skills_types() shape";
    - `finals_time_left_breaks_ties: 1` fails "match_format() shape";
    - booleans pass;
    - the sample plugin still passes.

- [ ] **Step 2: Run** the new tests. Expected: FAIL.

- [ ] **Step 3: Implement.**
  - Append one final element to the key built in `_tab_entry`: `_present(time)` on a type tab when the type is in `time_types`; on the overall tab, the sum over opted-in types of each best's time. Don't append it when no type applies, so existing keys are unchanged.
  - When choosing a type's best, sort by `(score, seconds_left or 0)` descending.
  - In `recompute_finals_results`, for score-chase brackets with the flag, sort by `(-score, -(seconds_left_at_finish or 0), seed)`. Take `seconds_left_at_finish` from the alliance's run match.

- [ ] **Step 4: Run** `.venv/bin/pytest tests/test_skills_ranking_time.py tests/test_finals_time_tiebreak.py tests/test_skills*.py tests/test_finals*.py tests/test_plugin* -q`. Expected: PASS.

- [ ] **Step 5: Commit.**

### Task 3: Done marks on drafts

**Files:**
- Modify: `server/src/tournament_server/models/scoring_draft.py` (`ScoreDraft.done: bool` default False, `done_by: str | None`), baseline migration
- Modify: `server/src/tournament_server/services/drafts.py` (`apply_patch`, `alliance_draft`, `empty_alliance_draft`), `DraftPatch` and `AllianceDraftRead` schemas
- Test: `server/tests/test_draft_done.py`

**Interfaces:**
- Produces:
  - `DraftPatch.done: bool | None = None`.
  - `AllianceDraftRead.done: bool` and `AllianceDraftRead.done_by: str | None`. Both are included in `score_draft_changed` (it already sends the full alliance draft).
- Rule: a PATCH with `done` set stores it, and `done_by` is the caller's device name or "Admin". Any PATCH with item changes or `teams`, but without `done: true`, sets `done = False` and `done_by = None`. A PATCH may carry only `{changes: {}, done: true}`. Cooperative games return 422 "Done marks are for split scoring only." when `done` is sent.

- [ ] **Step 1: Write failing tests:**
  - `test_mark_done_and_read_back`: `done` and `done_by` show in GET and in the PATCH response.
  - `test_edit_clears_done`: another device edits an item → `done` is False.
  - `test_flag_change_clears_done`.
  - `test_done_patch_alone_creates_draft`: an alliance with no draft gets a row with version 1 and `done: true`.
  - `test_done_in_event_payload`: capture `score_draft_changed` the way `tests/test_drafts.py` does.
  - `test_cooperative_refuses_done` → 422.
  - `test_unmark_done`.

- [ ] **Step 2: Run** `.venv/bin/pytest tests/test_draft_done.py -q`. Expected: FAIL.

- [ ] **Step 3: Implement** in `apply_patch` per the rule above. An empty `changes` with no `teams` and no `done` is still a no-op version bump, as today.

- [ ] **Step 4: Run** `.venv/bin/pytest tests/test_draft_done.py tests/test_drafts.py tests/test_draft_submit.py tests/test_cooperative_scoring.py tests/test_alembic_drift.py -q`. Expected: PASS.

- [ ] **Step 5: Commit.**

### Task 4: Match viewing presence and scoring status

**Files:**
- Create: `server/src/tournament_server/services/match_viewers.py`
- Create: `server/src/tournament_server/routers/scoring_status.py` (register it in `app.py`)
- Modify: `server/src/tournament_server/services/drafts.py::submit_match` caller in `routers/drafts.py` (clear viewers after submit)
- Test: `server/tests/test_match_viewers.py`

**Interfaces:**
- Produces:
  - `POST /api/matches/{id}/viewing` → 204. Scorer or referee device only (`require_paired_scoring_device`); anyone else gets 403. 404 for an unknown match.
  - `DELETE /api/matches/{id}/viewing` → 204.
  - `GET /api/sessions/{session_id}/scoring-status` → `[{match_id: int, has_draft: bool, viewer_device_ids: list[int]}]`, one row per match in the session. Admin, scorer and referee may call it.
  - Event `match_viewers_changed {match_id}` to roles admin, scorer and referee, sent only when the set of viewers changes (`broadcast_active_session(..., roles=...)`).
  - In `match_viewers.py`:
    - `VIEWER_TTL_SECONDS = 75`;
    - `class MatchViewers` with `touch(match_id, device_id, now) -> bool` (True if the set changed), `leave(match_id, device_id) -> bool`, `clear(match_id) -> bool`, and `viewers(match_id, now) -> list[int]` (drops expired entries);
    - one instance on `app.state.match_viewers`, created in app start-up.

- [ ] **Step 1: Write failing tests:**
  - `test_viewing_records_device`;
  - `test_repeat_viewing_no_event`;
  - `test_viewing_expires`: a pure-class test with an injected `now`, 76 s later → empty;
  - `test_leave_removes`;
  - `test_submit_clears_viewers`;
  - `test_status_lists_drafts_and_viewers`;
  - `test_viewing_roles`: admin token → 403, display device → 403, scorer → 204;
  - `test_event_sent_on_change_only`.

- [ ] **Step 2: Run** `.venv/bin/pytest tests/test_match_viewers.py -q`. Expected: FAIL.

- [ ] **Step 3: Implement.** Expiry is computed on read, with no background task. `has_draft` is any `ScoreDraft` row for the match.

- [ ] **Step 4: Run** the new tests plus `tests/test_broadcast_wiring.py`. Expected: PASS.

- [ ] **Step 5: Commit.**

### Task 5: Pin "scorers can't change submitted scores"

**Files:**
- Test: `server/tests/test_scorer_cannot_change_submitted.py` (tests only; fix server code only if a test fails)

- [ ] **Step 1: Write tests.** Use a paired scorer device and a referee device, on a submitted match and on a submitted skills attempt. Each of these is refused:
  - `POST …/alliances/{aid}/score` → 409;
  - draft `PATCH` → 409;
  - `POST …/submit` → 409;
  - `PATCH` with `done: true` → 409;
  - `PUT /api/skills/attempts/{id}` → 403;
  - `DELETE /api/skills/attempts/{id}` → 403.

  Also assert:
  - the admin's `POST …/score` still succeeds;
  - a cooperative match's one Submit writes both mirrored records, and a second scorer Submit gets 409.

- [ ] **Step 2: Run.** Expected: PASS (the rules exist). If any test fails, fix the endpoint and note it in the commit message.

- [ ] **Step 3: Commit.**

### Task 6: Shared review sheet and scoring-page props

**Files:**
- Create: `frontend/packages/shared/src/scoring/ScoreReview.tsx` (export it from `index.ts`)
- Create: `frontend/packages/shared/src/scoring/timeLeft.ts`
- Modify: `frontend/packages/shared/src/scoring/LiveScoringPage.tsx`, `useLiveDraft.ts`, `types.ts`
- Test: `frontend/packages/shared/tests/scoreReview.test.tsx`, plus additions to the existing live-scoring page tests

**Interfaces:**
- Consumes: `AllianceDraft.done` and `done_by` (Task 3), `seconds_left_at_finish` and `remaining_seconds_at_end` (Task 1).
- Produces:
  - `formatTimeLeft(seconds: number): string`, for example `7 → "0:07"`, `65 → "1:05"`.
  - `ScoreReview` props:
    ```ts
    {
      t: ScoresheetTranslate;
      schema: ScoresheetField[];
      sheets: {
        title: string;
        station?: string;
        teams: { number: string; noShow: boolean; dq: boolean }[];
        values: ScoresheetValues;
        total: number;
      }[];
      secondsLeft: number | null;
    }
    ```
    For every schema item in order it renders the label and value as entered: counters as numbers, toggles as Yes/No, options as the option's label. Then the team marks ("No-show", "DQ"), then the total. It shows "Stopped early: m:ss left" only when `secondsLeft !== null`.
  - `LiveScoringPage` new optional props:
    - `reviewStep?: boolean`. Submit becomes "Review with teams →". The page then shows `ScoreReview` for every alliance, with "← Back to edit" and "Teams agree: Submit". The missing-alliance and violation prompts work on the review screen too.
    - `visibleAllianceIds?: number[]`. Other alliances aren't rendered but are still merged.
    - `doneMarks?: boolean`. Each visible alliance gets a "<Red> done" button. A header line per alliance reads "<Blue>: scoring…" or "<Blue> done ✓".
    - `onSubmitted?: () => void`. Called once when `live.submitted` first becomes true, whichever device submitted.
  - `LiveDraftState.setDone(allianceId: number, done: boolean): void`. This is a queued PATCH `{changes: {}, done}`.
- Submit-time warning (only when `doneMarks`): if any alliance's `done` is false, first ask "<Blue> isn't marked done. Submit anyway?". Confirm continues to the normal submit.
- New strings: `scoring.review`, `scoring.backToEdit`, `scoring.teamsAgreeSubmit`, `scoring.stoppedEarly` ("Stopped early: {{time}} left"), `scoring.markDone`, `scoring.done`, `scoring.stillScoring`, `scoring.notDoneWarning`, `scoring.yes`, `scoring.no`, `scoring.noShow`, `scoring.dq`. Reuse existing keys where they already exist.

- [ ] **Step 1: Write failing Vitest tests:**
  - `ScoreReview`:
    - lists every item, including defaults ("Robot Parked: No");
    - shows the No-show mark;
    - shows the total;
    - shows "Stopped early: 0:07 left" for 7 and nothing for null.
  - `formatTimeLeft` table: 0, 7, 59, 60, 65.
  - `LiveScoringPage`:
    - `reviewStep` shows the review, Back returns, and "Teams agree: Submit" calls submit;
    - `visibleAllianceIds` hides the other column;
    - `doneMarks` sends `{changes:{}, done:true}`;
    - an incoming `score_draft_changed` with `done:false` updates the header;
    - Submit with blue not done shows the warning first;
    - `onSubmitted` fires once on `match_submitted`.

- [ ] **Step 2: Run** `cd frontend/packages/shared && npx vitest run`. Expected: FAIL.

- [ ] **Step 3: Implement.** Without the new props, the admin page behaves exactly as today.

- [ ] **Step 4: Run** the shared Vitest suite, `cd frontend/apps/admin && npx vitest run && npx tsc -b`, and `npx playwright test liveScoring.spec.ts`. Expected: PASS.

- [ ] **Step 5: Commit.**

### Task 7: Scorer shell: field question, top bar, gear menu

**Files:**
- Create: `frontend/apps/device/src/scorer/scorerApi.ts`, `scorer/useScorerField.ts`, `scorer/FieldQuestion.tsx`, `scorer/TopBar.tsx`, `scorer/ScorerHome.tsx`
- Modify: `frontend/apps/device/src/scorer/ScorerApp.tsx` (replace `HomeScreen` with `ScorerHome`; `PickingScreen` keeps priority), `frontend/apps/device/src/styles/` (scorer styles), locale files
- Test: `frontend/apps/device/tests/unit/scorerShell.test.tsx`

**Interfaces:**
- Produces:
  - `scorerApi.ts`, all through the device token request used by `display/api`:
    - `getBinding(): Promise<{field_id: number; field_name: string} | null>` (GET `/api/devices/me/binding`);
    - `setBinding(fieldId)`;
    - `clearBinding()`;
    - `listFields(sessionId)` (fields with their set's `purpose` and name);
    - `getScoringStatus(sessionId)` (Task 4);
    - `viewMatch(matchId)` and `leaveMatch(matchId)`.
  - `useScorerField()` returns `{state: "loading" | "no-session" | "ask" | "field" | "roaming"; field: {id, name, purpose: "teamwork" | "skills"} | null; choose(fieldId | "roaming"); change(): void}`:
    - "roaming" is stored in `localStorage` under `scorer.roaming.<sessionId>`, wrapped in try/catch.
    - Choosing a field clears the roaming flag.
    - It refetches on `scorer_binding_changed` and `active_session_changed`.
  - `ScorerHome` routes:
    - `ask` → `FieldQuestion`;
    - teamwork field or roaming → `TeamworkFlow` (Task 8; a placeholder until then);
    - skills field → `SkillsFlow` (Task 9; a placeholder until then).
  - The binding change waits until the current flow reports it is idle. The flow takes an `onIdleChange(idle: boolean)` prop.
  - `TopBar` shows the field name ("Field 2 ▾", or "All fields ▾" when roaming), the offline banner, and ⚙. The gear menu holds My field, Language (the existing language switch) and the device name.
- Strings: `scorer.whichField`, `scorer.teamworkFields`, `scorer.skillsFields`, `scorer.roaming`, `scorer.allFields`, `scorer.myField`, `scorer.language`, `scorer.waitingSession`, `scorer.settings`.

- [ ] **Step 1: Write failing tests:**
  - no binding and no flag → the question lists the fields grouped by teamwork and skills, then "I move around";
  - picking a field calls PUT and shows the top bar with its name;
  - "I move around" sets the flag, and a reload goes straight to "All fields";
  - `scorer_binding_changed` with the binding cleared while idle → the question shows;
  - while not idle → the question shows only after the flow reports idle;
  - no active session → "Waiting for the organiser to start a session";
  - a selecting finals bracket → `PickingScreen` still wins.

- [ ] **Step 2: Run** `cd frontend/apps/device && npx vitest run tests/unit/scorerShell.test.tsx`. Expected: FAIL.

- [ ] **Step 3: Implement.**

- [ ] **Step 4: Run** `npx vitest run && npx tsc -b` in `frontend/apps/device`. Expected: PASS. `pickingScreen.test.tsx` and `App.test.tsx` stay green.

- [ ] **Step 5: Commit.**

### Task 8: Teamwork flow on the tablet

**Files:**
- Create in `frontend/apps/device/src/scorer/`: `TeamworkFlow.tsx`, `MatchList.tsx`, `nextMatch.ts`, `CheckTeams.tsx`, `TeamworkScoring.tsx`, `SavedNext.tsx`, `useViewing.ts`
- Modify: locale files, scorer styles
- Test: `frontend/apps/device/tests/unit/nextMatch.test.ts`, `frontend/apps/device/tests/unit/teamworkFlow.test.tsx`, `frontend/apps/admin/tests/e2e/scorerTeamwork.spec.ts` (ports 8223/5284/5285)

**Interfaces:**
- Consumes:
  - Task 4's status and viewing endpoints;
  - Task 6's `LiveScoringPage` props `reviewStep`, `visibleAllianceIds`, `doneMarks` and `onSubmitted`;
  - Task 7's `useScorerField` and `onIdleChange`.
- Produces:
  - `nextMatch(matches: ListedMatch[], status: Map<number, {has_draft: boolean; viewer_device_ids: number[]}>, fieldId: number | null, myDeviceId: number): number | null`.
    - It returns the first match in schedule order (`time_slot`, then `match_number`) that is not `completed` or `not_played`, is on `fieldId` (any field when null), and has no viewer other than `myDeviceId`.
    - Drafts never block a match.
  - `useViewing(matchId | null)`: POST on mount and every 30 s, DELETE on unmount and on `pagehide`.
  - `TeamworkFlow` state: `{screen: "list"} | {screen: "check" | "score", matchId} | {screen: "saved", matchId}`. It reports idle when on "list" or "saved".
  - View choice "Both" / "Red only" / "Blue only" is kept in `localStorage` key `scorer.view`. It maps to `visibleAllianceIds` by station. `doneMarks` is on only when the view isn't Both and the game isn't cooperative.
- Behaviour, as the spec says:
  - list statuses: §3.2;
  - check teams with No-show via `setTeamFlag` (the CheckTeams screen uses the same `useLiveDraft` instance as scoring: mount `TeamworkScoring` for both screens and switch inside it, so the queue survives): §3.3;
  - a submitted match opens read-only with "Only an admin can change this score.";
  - saved screen: auto-jump after 3000 ms to the next match's check screen, "Stay here" cancels to the list: §3.6.
- Data: `GET /api/matches?session_id=`, `/api/teams`, `/api/event/scoresheet-schema`, `/api/event/match-format`, the same as `MatchScoringRoute`. Refetch the list on `score_saved`, `match_submitted`, `match_viewers_changed` and `match_phase_changed`.
- Strings: `scorer.next`, `scorer.notStarted`, `scorer.started`, `scorer.beingScored`, `scorer.done`, `scorer.otherFields`, `scorer.showDone`, `scorer.checkTeams`, `scorer.teamsCorrect`, `scorer.viewBoth`, `scorer.viewRed`, `scorer.viewBlue`, `scorer.submitted`, `scorer.adminOnly`, `scorer.upNext`, `scorer.stayHere`, `scorer.nothingLeft`.

- [ ] **Step 1: Write failing tests.**
  - `nextMatch` table tests:
    - own field;
    - roaming;
    - skips another device's viewing;
    - doesn't skip its own viewing;
    - doesn't skip a draft-only match;
    - skips completed and not played;
    - returns null when none are left.
  - `teamworkFlow.test.tsx`:
    - the list highlights next;
    - "being scored" shows for another viewer and "started" for a draft;
    - No-show on check teams PATCHes a team flag;
    - Red only hides blue;
    - the saved screen jumps after 3 s (fake timers);
    - Stay here cancels;
    - a reload on the score screen (remount with the same match) refetches the draft.
  - Playwright `scorerTeamwork.spec.ts`. Set up as `alliancePicking.spec.ts` does: isolated server, example game, one teamwork set with 3 fields, 6 checked-in teams, 4 qualification matches across the fields, tablets paired via `/api/devices/pair`. Tests:
    1. Golden path: pick Field 1 → check teams → mark a no-show → Start the clock, End early → review shows each item, the no-show and "Stopped early" → Teams agree: Submit → auto-jump lands on Field 1's next match.
    2. Stay here cancels the jump.
    3. Leapfrog: two roaming tablets. Tablet A opens match 1, and tablet B's next is match 2.
    4. Red/blue split:
       - red tablet in Red only, blue tablet in Blue only;
       - red marks done, and blue sees "Red done ✓";
       - red's Submit warns that blue isn't done;
       - blue marks done, red submits with no warning, and both tablets show Submitted.
    5. A submitted match opens read-only.
    6. Offline: block `**/api/**` with `page.route`, change a counter, see the offline banner, unblock, and the draft reaches the server.

- [ ] **Step 2: Run** the unit tests and the spec. Expected: FAIL.

- [ ] **Step 3: Implement.**

- [ ] **Step 4: Run** `npx vitest run && npx tsc -b` (device) and `npx playwright test scorerTeamwork.spec.ts` (admin). Expected: PASS.

- [ ] **Step 5: Commit.**

### Task 9: Skills flow on the tablet

**Files:**
- Create in `frontend/apps/device/src/scorer/`: `SkillsFlow.tsx`, `SkillsTeamList.tsx`, `SkillsTeamPick.tsx`, `SkillsTimer.tsx`, `SkillsScoring.tsx`, `skillsCounts.ts`
- Modify: `frontend/packages/shared/src/scoring/SkillsRunPanel.tsx` (export `TimerButtons` and `timerSeconds`), locale files, scorer styles
- Test: `frontend/apps/device/tests/unit/skillsCounts.test.ts`, `frontend/apps/device/tests/unit/skillsFlow.test.tsx`, `frontend/apps/admin/tests/e2e/scorerSkills.spec.ts` (ports 8233/5294/5295)

**Interfaces:**
- Consumes:
  - `useSkillsRun` (one instance per field, owned by `SkillsFlow`), `TimerButtons` and `timerSeconds`;
  - `ScoreReview` and `formatTimeLeft` (Task 6);
  - `SkillsAttemptRead.seconds_left` (Task 1).
- Produces:
  - `skillsCounts(attempts, allowedPerType: Record<string, number>, teamId): Record<string, {used: number; left: number; best: number | null}>`.
  - A team's total is the sum of the per-type bests.
  - Teams with nothing left in any type sort last and can't be picked.
- Behaviour, as the spec says:
  - §3.7–§3.11.
  - The run type is created with `POST /api/fields/{id}/skills-run` `{team_id, skills_type, follows_set: skills_type !== setType ? false : undefined}`.
  - Timer buttons on a run that follows the set first confirm "This field will leave the shared timer", then use `timerAction("field", …)`.
  - The timer strip on the scoring screen opens `TimerButtons` in an overlay.
  - The review uses `ScoreReview` with one sheet and `secondsLeft` from the run timer (`ended_early` → `remaining_seconds`).
  - A submit 409 for attempts shows "This team has no {{type}} runs left" with Discard.
  - The saved screen shows the run score, the type's best and runs left, then "Next team".
  - On load, if `useSkillsRun().run` exists, go straight to its timer, or to scoring if its phase is ended.
- Data: `GET /api/sessions/{id}/skills` (attempts allowed per type), `GET /api/sessions/{id}/skills/attempts`, the session participants (checked in), and `GET /api/skills/types/{key}/schema`.
- Strings: `scorer.skills.pickTeam`, `scorer.skills.search`, `scorer.skills.left`, `scorer.skills.noneLeft`, `scorer.skills.used`, `scorer.skills.best`, `scorer.skills.total`, `scorer.skills.runOf` ("{{type}} run {{n}} of {{max}}"), `scorer.skills.goScoring`, `scorer.skills.discard`, `scorer.skills.leaveShared`, `scorer.skills.noRunsLeft`, `scorer.skills.nextTeam`, `scorer.skills.reviewWithTeam`.

- [ ] **Step 1: Write failing tests.**
  - `skillsCounts` table tests: used/left/best per type; a team with none left; best is null when there are no attempts.
  - `skillsFlow.test.tsx`:
    - a type with 0 left is disabled;
    - picking a type posts the run;
    - an existing run on load opens its timer;
    - an ended run opens scoring;
    - the strip opens the timer controls;
    - review shows "Stopped early: 0:53 left" for an early-ended run;
    - a 409 on submit shows the no-runs-left message with Discard.
  - Playwright `scorerSkills.spec.ts`: one skills set with 2 fields, 3 checked-in teams, 3 attempts per type. Tests:
    1. Golden path: pick skills field S1 → team → Driver → Start → go to scoring → strip → Reset → Start → End early → score → review shows the breakdown and time left → Teams agree: Submit → Next team. The list now shows "Driver 2 left" for that team, and the attempt's `seconds_left` is set (via the API).
    2. A type used up three times can't be picked.
    3. A reload mid-run returns to that run.

- [ ] **Step 2: Run.** Expected: FAIL.

- [ ] **Step 3: Implement.**

- [ ] **Step 4: Run** `npx vitest run && npx tsc -b` (device and shared) and `npx playwright test scorerSkills.spec.ts skillsChallenges.spec.ts liveScoring.spec.ts` (admin). Expected: PASS.

- [ ] **Step 5: Commit.**

### Task 10: Show time left in admin pages and on TVs

**Files:**
- Modify: `frontend/apps/admin/src/routes/SessionMatchesRoute.tsx` (next to a completed match's score), `frontend/apps/admin/src/routes/SessionSkillsRoute.tsx` (attempt rows, and an optional "Time left (seconds)" input on the attempt form), admin locale files
- Modify: `frontend/apps/device/src/display/screens/matchResults.tsx` and `lastScoredMatch.tsx` ("0:07 left" under the scores when set), shared display types (`seconds_left_at_finish`)
- Test: additions to the admin Vitest tests for these routes and to `frontend/apps/device/tests/unit/matchScreens.test.tsx`

**Interfaces:**
- Consumes: Task 1 fields; `formatTimeLeft` (Task 6).

- [ ] **Step 1: Write failing tests:**
  - the Matches page row shows "0:07 left" for `seconds_left_at_finish: 7` and nothing for null;
  - a Skills attempt row likewise;
  - the attempt form sends `seconds_left` when filled and `null` when blank;
  - the TV results screens show "0:07 left" and nothing for null.

- [ ] **Step 2: Run.** Expected: FAIL.

- [ ] **Step 3: Implement.** Strings: `matches.timeLeft`, `skills.timeLeft`, `skills.timeLeftField` (admin); `display.timeLeft` (device).

- [ ] **Step 4: Run** `npx vitest run && npx tsc -b` for admin and device, and `npx playwright test tvScreens.spec.ts skillsChallenges.spec.ts`. Expected: PASS.

- [ ] **Step 5: Commit.**

### Task 11: Full suites and demo check

- [ ] **Step 1:** Run `cd server && .venv/bin/pytest -q`, Vitest and `npx tsc -b` in shared, admin and device, and the full `npx playwright test` in admin. Expected: all PASS. Fix anything that's red before going on.
- [ ] **Step 2:** Restart the demo backend and both Vite servers. Confirm the served device bundle contains the new scorer screens (fetch the device app and grep for a new string). Then tell the owner to hard-refresh.
- [ ] **Step 3:** Commit any fixes.
