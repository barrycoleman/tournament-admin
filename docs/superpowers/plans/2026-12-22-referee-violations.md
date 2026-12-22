# Referee Violations Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Referees record minor/major/yellow-card violations and team notes in a couple of taps, get prompted to escalate repeated minors, and everyone at a field sees a match's violations at a glance; field TVs show an indicator; admins review and correct on one page.

**Architecture:** Three new tables (`violation_types`, `violations`, `team_notes`) with pure counting rules in `services/violation_rules.py`, routes in `routers/violations.py`, and one realtime event. Shared React pieces in `packages/shared/src/violations/` (match view, team sheet, marker, read-only inspection) used by the device app (referee records, scorer reads) and the admin app; the field TV reads a small per-team summary.

**Tech Stack:** FastAPI, SQLAlchemy 2, Alembic (baseline edited in place), pytest; React 19, TanStack Query, react-i18next, Vitest, Playwright.

**Spec:** `docs/superpowers/specs/2026-12-22-referee-violations-design.md`

## Global Constraints

- Never reference any real-world competition brand or product name anywhere (code, comments, commits, docs, UI text).
- Levels are exactly `minor`, `major`, `yellow_card`. `type_id` required for minor and major, optional for yellow card.
- Type label 1-60 chars, unique case-insensitively among active (non-archived) types. Threshold 1-20, default 3. `source` is `game` or `custom`.
- Violation note up to 500 chars; team note 1-1000 chars.
- Count = minors of that type for that team recorded after the team's most recent major of that type, over the whole event. Always computed, never stored.
- Escalation prompt when a newly recorded minor makes count ≥ threshold. Making it a major sends `escalated_from_count`; refuse 409 "Already made a major." when the current count is now below it.
- Edit/delete: admin any time; the recording device within 10 minutes; otherwise 403 "Only an admin can change this now." Type rename/threshold/archive: admin only.
- Read: admin, referee, scorer. Write: admin or a paired referee device. Display devices read only `GET /api/violations/summary`. Judges, front desk, inspectors: 403.
- Violations never touch scores, rankings, finals eligibility, or the disqualified/no-show flags.
- Realtime: `violations_changed {team_ids}` on the active-session channel to roles admin, referee, scorer, display_device.
- Event copy: `violation_types` copied; `violations` and `team_notes` never copied.
- No offline queue: a failed save shows "Not saved. Try again." and keeps the input.
- Every user-facing string in en and zh. Type labels are not translated.
- Field TV indicator only on field groups' Next Match and In Match; nothing on audience, pit or other screens.
- Stage files by explicit path; never stage `server/plugins/games/example-game/` or `.impeccable/critique/`. Commits end with `Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>`.

## Review Focus

1. Clearing or rebuilding a schedule, or deleting a session or team, must not 500 or orphan rows: a violation's `match_id`/`session_id` becomes null when its match/session goes; a team's violations and notes go with the team — Task 3 tests `test_schedule_clear_keeps_violations_without_match`, `test_session_delete_keeps_violations_without_session`, `test_team_delete_removes_violations_and_notes`.
2. Two referees making the same major at once: only one major is created — Task 3 test `test_second_make_major_refused`.
3. A referee typing a new type that already exists ("crossing " vs "Crossing") gets the existing one, not a duplicate — Task 2 test `test_create_type_duplicate_label_returns_existing`.
4. A scorer cannot write through any route, including notes and types — Task 3 test `test_scorer_cannot_write_anything`.
5. A save that fails on the tablet keeps what was typed and says "Not saved. Try again." — Task 5 unit test `keeps the note when saving fails`.

---

### Task 1: Data model, rules and event copy

**Files:**
- Create: `server/src/tournament_server/models/violation.py` (`ViolationType`, `Violation`, `TeamNote`), register in `models/__init__.py`
- Modify: `server/src/tournament_server/_alembic/versions/000000000001_baseline.py` (regenerate per server/CLAUDE.md "Database migrations", keep the header docstring)
- Create: `server/src/tournament_server/services/violation_rules.py`
- Modify: `server/src/tournament_server/services/event_copy.py` (classify the three tables)
- Test: `server/tests/test_violation_rules.py`; existing `test_alembic_drift.py`, `test_event_copy.py::test_every_table_is_classified`

**Interfaces:**
- Produces: models with the spec's columns (Data section), `Violation.level` String(12), `recorded_at` UTCDateTime default `utc_now`.
- `violation_rules.Entry = NamedTuple(level: str, type_id: int | None, recorded_at: datetime, id: int)`
- `count_since_major(entries: list[Entry], type_id: int) -> int` (entries for one team; ties on `recorded_at` broken by `id`)
- `escalation_due(count: int, threshold: int) -> bool` (count ≥ threshold)
- `can_edit(*, is_admin: bool, caller_device_id: int | None, recorded_by_device_id: int | None, recorded_at: datetime, now: datetime) -> bool` with `EDIT_WINDOW = timedelta(minutes=10)`

- [ ] **Step 1: Failing tests** in `test_violation_rules.py`: `test_count_all_minors_without_major` (3 minors of type 1, 1 of type 2 → 3 for type 1); `test_count_resets_after_major` (minor, minor, major, minor → 1); `test_major_of_other_type_does_not_reset`; `test_yellow_card_does_not_count`; `test_escalation_due_at_threshold` (2,3 → False; 3,3 → True; 4,3 → True); `test_can_edit_window` (own device at 9:59 → True, 10:01 → False, other device → False, admin at 1 day → True, admin-recorded entry by a device → False).
- [ ] **Step 2: Run** `cd server && .venv/bin/pytest tests/test_violation_rules.py -q` — import error.
- [ ] **Step 3: Implement** models, rules, regenerate baseline, classify tables in `event_copy.py`.
- [ ] **Step 4: Run** `.venv/bin/pytest tests/test_violation_rules.py tests/test_alembic_drift.py tests/test_event_copy.py -q` — pass.
- [ ] **Step 5: Commit** "Violations: tables, counting rules, event-copy classification".

### Task 2: Violation types (game hook, conformance, routes)

**Files:**
- Create: `server/src/tournament_server/services/violation_types.py`, `server/src/tournament_server/schemas/violation.py`, `server/src/tournament_server/routers/violations.py` (types routes now; Task 3 adds the rest), register router in `app.py`
- Modify: `server/src/tournament_server/plugin_registry/conformance.py` (optional `violation_types() shape`), `routers/event.py` (`select_game_plugin` seeds), `app.py` startup self-heal
- Modify: `server/tests/fixtures/plugins/games/example-game/plugin.py` (add `violation_types()` with two entries: `{"key": "crossing", "label": "Crossing the line"}`, `{"key": "pinning", "label": "Pinning", "threshold": 2}`)
- Test: `server/tests/test_violation_types.py`, `server/tests/test_plugin_conformance.py` (add cases)

**Interfaces:**
- `violation_types.game_types(plugin) -> list[dict] | None` (None when absent or malformed, logged; same pattern as `services/inspection_checklist.game_checklist`)
- `violation_types.types_problem(value) -> str | None` (shape check used by conformance)
- `violation_types.ensure_game_types(db: Session, plugin) -> None` (idempotent: inserts missing `game_key`s with `source="game"`, `created_by="Game"`)
- `violation_types.find_active_by_label(db, label: str) -> ViolationType | None` (strip + casefold compare)
- `device_auth.require_referee_actor(caller) -> tuple[str, int | None]` — `("Admin", None)` for admin; `(device_name, device_id)` for a paired referee; 403 "This role cannot perform this operation" otherwise (a referee token without a device also 403).
- `device_auth.require_violation_reader` = admin, scorer, referee (scorer/referee must be paired devices).
- Routes: `GET /api/violation-types?include_archived=` → `[ViolationTypeRead{id,label,threshold,source,archived}]` ordered by label; `POST /api/violation-types {label, threshold?}` → 201 `ViolationTypeRead`, or 409 `{"detail": "That type already exists.", "type": ViolationTypeRead}` for a duplicate active label; `PATCH /api/violation-types/{id} {label?, threshold?, archived?}` admin only (409 on rename to a duplicate). Each write broadcasts `violation_types_changed {}` to admin, referee, scorer.

- [ ] **Step 1: Failing tests:** `test_game_types_seeded_on_select` (choose example-game → two types, `source == "game"`, pinning threshold 2, crossing 3); `test_seeding_is_idempotent` (select again / restart → still two); `test_create_type_as_referee` (paired referee → 201, `source == "custom"`, `threshold == 3`); `test_create_type_duplicate_label_returns_existing` (" crossing the LINE " → 409 with `type.id` of the game type); `test_scorer_cannot_create_type` (403); `test_admin_archives_and_renames` (archived type gone from default list, present with `include_archived=true`; referee PATCH → 403); `test_threshold_bounds` (0 and 21 → 422); conformance: plugin with a bad `violation_types()` (duplicate key; label 61 chars) fails `violation_types() shape`, a plugin without it skips the check.
- [ ] **Step 2: Run** `.venv/bin/pytest tests/test_violation_types.py tests/test_plugin_conformance.py -q` — failures.
- [ ] **Step 3: Implement.** Use `tests/device_helpers.py`'s `paired_device` for referee/scorer tokens.
- [ ] **Step 4: Run** the same — pass; plus `tm test-plugin tests/fixtures/plugins/games/example-game` passes.
- [ ] **Step 5: Commit** "Violation types: game plugin hook, referee-added types, admin editing".

### Task 3: Violations and notes API

**Files:**
- Modify: `server/src/tournament_server/routers/violations.py`, `schemas/violation.py`
- Create: `server/src/tournament_server/services/violations.py` (queries, summaries, deletes)
- Modify: `services/deletion.py` (null `match_id` in `delete_matches`; null `session_id` in `delete_session`), the team delete route (delete the team's violations and notes)
- Modify: `server/CLAUDE.md` (new "Referee violations" section: tables, rules, routes, permissions, event)
- Test: `server/tests/test_violations_api.py`

**Interfaces (response shapes the frontend tasks consume):**
- `ViolationRead {id, team_id, level, type_id, type_label, match_id, session_id, note, recorded_by, recorded_at, can_edit}` (`can_edit` for the caller).
- `POST /api/violations {team_id, level, type_id?, match_id?, note?, escalated_from_count?}` → 201 `{violation: ViolationRead, escalation: {type_id, type_label, count, threshold} | null}`. `session_id` = match's session, else active session, else null. `escalated_from_count` only with `level == "major"`.
- `GET /api/violations?team_id=&match_id=&session_id=&type_id=&level=` → `ViolationRead[]` newest first.
- `PATCH /api/violations/{id} {level?, type_id?, note?}`, `DELETE /api/violations/{id}` (204).
- `TeamNoteRead {id, team_id, match_id, text, recorded_by, recorded_at, updated_at, can_edit}`; `GET/POST /api/teams/{team_id}/notes`, `PATCH/DELETE /api/team-notes/{id}`.
- `TeamSummary {team_id, minors: [{type_id, label, count, total, threshold}], majors: [{type_id, label, count}], yellow_cards: int, latest_note: TeamNoteRead | null, note_count: int}` (`count` = since last major; `total` = all minors of the type; lists ordered by label).
- `GET /api/matches/{id}/violations-summary` → `{match_id, teams: [{alliance_id, team_id, summary: TeamSummary}]}` in alliance then team order.
- `GET /api/violations/summary?team_ids=1,2` → `[{team_id, yellow_cards, majors, minors}]` (totals); readers plus `display_device`.
- Every write calls `broadcast_violations_changed(app, team_ids: list[int])`.

- [ ] **Step 1: Failing tests:** `test_referee_records_minor` (201, `recorded_by` = device name, `session_id` = match's session, `escalation` null); `test_third_minor_prompts_escalation` (threshold 3 → third returns `escalation.count == 3`); `test_make_major_resets_count` (major with `escalated_from_count=3` → summary count 0, majors count 1); `test_keep_as_minor_prompts_again` (fourth minor → `escalation.count == 4`); `test_second_make_major_refused` (two majors each with `escalated_from_count=3` → second 409 "Already made a major."); `test_yellow_card_without_type`; `test_minor_requires_type` (422); `test_edit_window` (same device at +9 min PATCH 200, +11 min 403 "Only an admin can change this now.", other referee 403, admin 200 — patch the clock via `monkeypatch` on the module's `utc_now`); `test_scorer_cannot_write_anything` (violation POST/PATCH/DELETE, note POST/PATCH/DELETE, type POST → all 403; GETs 200); `test_judge_cannot_read` (403); `test_display_reads_summary_only` (summary 200; `GET /api/violations` 403); `test_match_summary_shape` (two alliances, every team listed, minors with count/total/threshold, latest note); `test_notes_crud_and_permissions`; `test_writes_broadcast_violations_changed` (entered `TestClient`, socket as scorer receives `{"event": "violations_changed", "data": {"team_ids": [id]}}`); `test_schedule_clear_keeps_violations_without_match`; `test_session_delete_keeps_violations_without_session`; `test_team_delete_removes_violations_and_notes`; `test_violations_never_change_rankings` (a major on a scored team leaves `GET /api/rankings` unchanged).
- [ ] **Step 2: Run** `.venv/bin/pytest tests/test_violations_api.py -q` — failures.
- [ ] **Step 3: Implement**, then the CLAUDE.md section.
- [ ] **Step 4: Run** `.venv/bin/pytest -q` (whole suite) — pass.
- [ ] **Step 5: Commit** "Violations and team notes API: escalation, edit window, summaries, live event".

### Task 4: Shared violations UI

**Files:**
- Create: `frontend/packages/shared/src/violations/` — `types.ts` (mirror Task 3 shapes), `api.ts`, `ViolationMarker.tsx`, `MatchViolationsView.tsx`, `TeamViolationsSheet.tsx`, `InspectionReadOnly.tsx`, `index.ts`; export from `packages/shared/src/index.ts`
- Modify: `frontend/apps/admin/src/i18n/{en,zh}/admin.json` and `frontend/apps/device/src/i18n/{en,zh}/device.json` (same `violations.*` keys in both apps, like `scoring.*`)
- Test: `frontend/packages/shared/tests/violations.test.tsx`

**Interfaces:**
- `createViolationsApi(request: (method: string, path: string, body?: unknown) => Promise<unknown>)` returning `{listTypes, createType, matchSummary, teamSummaries, listViolations, record, update, remove, listNotes, addNote, updateNote, removeNote}` — each app passes its own request function (admin `apiRequest`, device `sendAuthorized` wrapper).
- `ViolationMarker({summary: {yellow_cards, majors, minors}, t})` — renders nothing when all zero; yellow-card glyph with `aria-label` "Yellow card" when `yellow_cards > 0`; else a dot with `aria-label` "N violations".
- `MatchViolationsView({matchLabel, fieldName, data, canRecord, onOpenTeam, onClose, t})` — one row per team by alliance: number, yellow card, minors "Label count/threshold", majors, latest note and "(N notes)", and `[+]` only when `canRecord`.
- `TeamViolationsSheet({team, matchId, canRecord, api, onClose, t, formatTime})` — type buttons (most-used this event first: by summed `total`, then label) that record a minor at once with a 5 s "Undo" toast; "Major…" and "Yellow card…" (type select, optional for yellow card, optional note); "New type" (label field; saves the type then records a minor; on 409 uses the returned existing type); "Add note"; "Inspection" (renders `InspectionReadOnly` from `GET /api/sessions/{active}/inspections/{team_id}` plus the checklist settings); history newest first with Edit/Delete where `can_edit`. On an `escalation` response shows the prompt "{{ordinal}} {{type}} for {{team}}. Make it a major?" with "Make it a major" (POST major with `escalated_from_count`) and "Keep as minor"; Undo of that minor closes the prompt. A failed save shows "Not saved. Try again." and keeps the input. With `canRecord` false: history and inspection only.
- `InspectionReadOnly({team, items, detail, t, formatTime})` — status, every item with ticked/unticked, notes, last update and who.

- [ ] **Step 1: Failing tests** (render with a stub api): marker renders nothing for zeros, yellow glyph, dot with count; match view lists all four teams with "Crossing the line 2/3" and hides `[+]` when `canRecord` false; tapping a type calls `record` with `{level: "minor"}` and shows Undo, Undo calls `remove`; escalation prompt appears for a response with `escalation` and "Make it a major" posts `{level: "major", escalated_from_count: 3}`; Undo during the prompt closes it; "New type" on a 409 records against the returned type; `keeps the note when saving fails` (record rejects → "Not saved. Try again." and the note text still in the field); read-only sheet has no record buttons; types ordered by use.
- [ ] **Step 2: Run** `cd frontend/packages/shared && npx vitest run tests/violations.test.tsx` — failures.
- [ ] **Step 3: Implement** and add the strings (en and zh) to both apps.
- [ ] **Step 4: Run** shared vitest and `npx tsc --noEmit -p .` in shared, `npx tsc -b` in admin and device — pass.
- [ ] **Step 5: Commit** "Shared violations UI: match view, team sheet, marker, read-only inspection".

### Task 5: Referee and scorer tablets

**Files:**
- Modify: `frontend/apps/device/src/scorer/` — `MatchList.tsx` and `CheckTeams.tsx` (markers; tapping one opens the match view), `MatchList.tsx` row "Violations" button, `SavedNext.tsx` ("Violations" button; opening it cancels the auto-jump like "Stay here"), `TopBar.tsx` (⚙ "Teams…" with a searchable team list opening the team sheet), `TeamworkFlow.tsx` (state `violations` carrying the match id), `scorerApi.ts` (violations api via `createViolationsApi`)
- Create: `frontend/apps/device/src/scorer/useViolations.ts` (queries `["violations", "match", id]`, `["violations", "summaries", sessionId]`, `["violationTypes"]`; invalidated on `violations_changed` and `violation_types_changed` from the event bus)
- Test: `frontend/apps/device/tests/` unit tests for the new flow pieces; E2E `frontend/apps/admin/tests/e2e/refereeViolations.spec.ts` (isolated server ports 8323/5384, device app 5385)

**Interfaces:**
- Consumes Task 4 components; `canRecord = device.role === "referee"`.

- [ ] **Step 1: Failing tests:** unit — referee's saved screen shows "Violations" and opening it stops the countdown; scorer's match list shows markers and opens a read-only view (no `[+]`); "Teams…" lists teams by search and opens the sheet. E2E (paired via API like `scorerTeamwork.spec.ts`): a referee tablet records two minors of "Crossing the line" for a team, the third prompts, "Make it a major" shows Major on the match view; the referee adds type "Holding" and a second (scorer) tablet's view shows "Holding" for that team after the live event; the scorer view has no `[+]`; the referee opens Inspection and sees the inspection comment saved earlier through the API.
- [ ] **Step 2: Run** device vitest and `cd frontend/apps/admin && npx playwright test refereeViolations.spec.ts` — failures.
- [ ] **Step 3: Implement.**
- [ ] **Step 4: Run** the same, plus device `npx tsc -b` — pass.
- [ ] **Step 5: Commit** "Tablets: referees record violations and notes, scorers see them before the match".

### Task 6: Field TV indicator

**Files:**
- Modify: `frontend/apps/device/src/display/FieldDisplay.tsx`, `display/components/TeamBand.tsx` (optional `violations` map prop beside `inspection`), `display/components/InMatchView.tsx` (same marker beside team numbers, only when rendered for a field group), `display/api.ts` (`useViolationSummaries(teamIds)`), `display/useLiveRefresh` map (`violations_changed` → `["violations"]`)
- Test: device unit tests for TeamBand/InMatchView marker; extend `refereeViolations.spec.ts` with a paired field TV

- [ ] **Step 1: Failing tests:** TeamBand renders the yellow-card marker for a team with a yellow card and nothing for a clean team; audience In Match (not a field group) renders no marker; E2E: after the referee records a yellow card, the field TV for that field shows the yellow-card marker beside the team, and an audience TV shows none.
- [ ] **Step 2: Run** — failures.
- [ ] **Step 3: Implement** (reuse `ViolationMarker`).
- [ ] **Step 4: Run** device vitest, tsc, and the E2E spec — pass.
- [ ] **Step 5: Commit** "Field TV: violation indicator beside teams".

### Task 7: Admin app

**Files:**
- Create: `frontend/apps/admin/src/violations/ViolationsRoute.tsx` (route `/violations`), `useViolationsAdmin.ts`
- Modify: `frontend/apps/admin/src/router.tsx`, `components/AppShell.tsx` (Event group: "Violations" after Season rankings), `palette/paletteItems.ts` (a "Violations" entry), the scoring page (`MatchScoringRoute`) and Match Control's current-match card (a "Violations" button opening `MatchViolationsView` in a dialog with `canRecord`), `frontend/CLAUDE.md` (a Violations paragraph and the E2E ports)
- Test: `frontend/apps/admin/tests/unit/ViolationsRoute.test.tsx`; extend `refereeViolations.spec.ts`

Page: entries newest first, filters team (search), type, level, session; per-team totals; Edit (level, type, note) and Delete (asks first) on any entry; types table with rename, threshold and archive; team notes listed with each team's entries. Refetch on `violations_changed` and `violation_types_changed` from `/ws/active-session`.

- [ ] **Step 1: Failing tests:** unit — filters narrow the list; archiving a type moves it to "Archived"; delete asks first then calls the API. E2E — the admin page shows the referee's major, the admin edits its note and deletes a minor, and the referee tablet's count updates; the scoring page's "Violations" button opens the match view.
- [ ] **Step 2: Run** — failures.
- [ ] **Step 3: Implement.**
- [ ] **Step 4: Run** admin vitest, `npx tsc -b`, the E2E spec, then the full `npx playwright test` — pass.
- [ ] **Step 5: Commit** "Admin: Violations page, plus violations from scoring and Match Control".
