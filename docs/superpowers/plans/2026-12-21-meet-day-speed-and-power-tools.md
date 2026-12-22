# Meet-Day Speed and Power Tools Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Faster head-table running (Match Control shortcuts, Up-next, referrer-aware Back, mid-clock submit warning on admin and tablets), a Ctrl-K command palette for admins, and creating a new event from a previous event's setup.

**Architecture:**
- **Event copy (server).** A new `services/event_copy.py` opens the source file through a temporary migrated copy and copies an explicit allow-list of setup tables into the fresh file inside `POST /api/event`'s transaction, remapping ids and shifting dates. A guard test forces every table into either the copy list or the never-copy list. Device sign-in answers 503 while no event exists so paired devices keep their tokens across the switch.
- **Scoring (shared).** The mid-clock guard lives in `packages/shared/src/scoring/LiveScoringPage.tsx`, which both the admin scoring page and the tablet scorer render, so one change covers both.
- **Admin UI.** Match Control gains `matchControl/useMatchControlShortcuts.ts` and an `UpNextList`; the palette is `palette/` (pure search in `paletteItems.ts`, UI in `CommandPalette.tsx`) mounted by `AppShell` for admins only.

**Tech Stack:** Python 3 / FastAPI / SQLAlchemy 2 / Alembic / pytest; TypeScript / React / React Router (data routers) / TanStack Query / react-i18next / Vitest / Playwright.

**Spec:** `docs/superpowers/specs/2026-12-21-meet-day-speed-and-power-tools-design.md`

## Global Constraints

- No real-world competition brand or product name anywhere: code, comments, copy, test data, commits.
- Every new user-facing string goes into en **and** zh: `frontend/apps/admin/src/i18n/{en,zh}/admin.json`, and `frontend/apps/device/src/i18n/{en,zh}/device.json` for anything the tablet shows (shared scoring strings live under `scoring.*` in **both** apps' files).
- Mid-clock copy (en): `The clock is still running ({{time}}). Submit now?`, buttons `Submit now` / `Keep scoring`. `{{time}}` is `formatClock(secondsLeft)` ("0:55").
  > Superseded 2026-12-22 (owner): Submit is blocked while the clock runs — see spec §4.5.
- Back link copy (en): `Back to Match Control` when the origin is Match Control; otherwise the existing `matchScoring.back`.
- Shortcut keys exactly: Space, `e`, `s`, `n`, `1` `2` `3` `4` → `match_intro`, `in_match`, `last_scored_match`, `teamwork_rankings`; `?`. Case-insensitive letters; ignored with Ctrl/Alt/Meta held.
- Palette opens with Ctrl-K, and Cmd-K on macOS (`event.metaKey`). Admin role only.
- Copy defaults: Copy teams **unchecked**, Copy paired devices **checked**. Rounds are **not** copied. Copied tablets keep `last_seen_at` (they follow the normal idle rule).
- Device sign-in with no Event row: **503** `{"detail": "The event is not set up yet"}`.
- No database schema change in this plan. If one becomes necessary, edit the baseline migration in place (server/CLAUDE.md) and keep `tests/test_alembic_drift.py` passing.
- E2E specs use their own isolated ports: this plan uses 8283/5344/5345, 8293/5354/5355, 8303/5364/5365. Never 8000/5174/5175.
- Work on branch `meet-day-power-tools` in the main checkout (no worktrees). End every commit message with `Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>`.
- Spec correction (builder's finding, applied here): `sessions.qualification_drops` is written by finalization, so it is **not** copied (it's a result, not a setting).

## Review Focus

1. **A copied JSON column that holds ids** (`awards.division_ids`) must be remapped, not copied verbatim, or awards point at the wrong division. Test: `test_award_division_ids_remapped` (Task 2).
2. **Choosing the current event file as the source,** or a path through a symlink out of the allowed folder, is refused with 422/403 and the new file stays uninitialised (retry works). Tests: `test_copy_refuses_current_file`, `test_copy_refuses_symlink_escape`, `test_failed_copy_leaves_event_uninitialised` (Task 3).
3. **Space pressed while a button has focus** must run the shortcut once, not also click the focused button. Test: `space on a focused button starts once` (Task 7).
4. **Mid-clock confirm while the clock ends during the prompt:** the confirm must still submit when accepted (no second prompt, no stale block). Test: `confirm accepted after the clock ends still submits` (Task 4).
5. **Palette with no active session:** no match results, team results go to `/teams`, nothing throws. Test: `paletteItems without an active session` (Task 9).

---

### Task 1: Devices keep their pairing while the event is uninitialised

**Files:**
- Modify: `server/src/tournament_server/routers/auth.py` (`device_sign_in`, ~line 88)
- Test: `server/tests/test_auth.py` (add), `frontend/apps/device/tests/unit/deviceApi.test.ts` (add or create; follow the device app's existing unit-test folder)

**Interfaces:**
- Produces: `POST /api/auth/device` → 503 `{"detail": "The event is not set up yet"}` when `get_the_event(db) is None`, checked **before** the token lookup.

- [ ] **Step 1: Write failing server tests**

```python
def test_device_sign_in_before_event_is_503(client):
    response = client.post("/api/auth/device", json={"device_token": "anything"})
    assert response.status_code == 503
    assert response.json()["detail"] == "The event is not set up yet"

def test_device_sign_in_unknown_token_after_event_is_401(client):
    client.post("/api/event", json={"name": "Regional Qualifier"})
    response = client.post("/api/auth/device", json={"device_token": "nope"})
    assert response.status_code == 401
```

- [ ] **Step 2:** `cd server && .venv/bin/pytest tests/test_auth.py -k device_sign_in -v` → first test FAILS (401).
- [ ] **Step 3:** Implement the 503 in `device_sign_in`.
- [ ] **Step 4: Device unit test.** `signIn` already throws `Unreachable` for 5xx (`deviceApi.ts` `send`). Add `signIn rejects with Unreachable on 503` (mock fetch → 503) and, in the `useDeviceSession` test (create `useDeviceSession.test.tsx` if absent), `keeps the stored token when sign-in is 503` (token still in storage, screen is not `pairing`). Run `cd frontend && npm test -w apps/device -- deviceApi useDeviceSession` → PASS (no device code change expected; if it fails, fix `useDeviceSession` so 5xx never clears the token).
- [ ] **Step 5:** Run `.venv/bin/pytest tests/test_auth.py -v` → PASS. Commit: "Device sign-in waits with 503 while the event is not set up, so paired devices keep their token".

---

### Task 2: Copy service (allow-list, id remap, date shift)

> Note 2026-12-22 (owner): copying needs the source event's admin password and uses opaque source ids — see spec §6.2.

**Files:**
- Create: `server/src/tournament_server/services/event_copy.py`
- Test: `server/tests/test_event_copy.py`, helper `server/tests/event_copy_helpers.py`

**Interfaces:**
- Produces:
  - `class CopySourceError(Exception)` with `.status_code: int` (403 path not allowed, 404 missing, 422 unusable) and a plain-English message.
  - `@contextmanager def open_copy_source(path: str, allowed_directories: list[str], current_db_path: str) -> Iterator[Session]` — refuses (403) unless `is_path_allowed` and not a symlink; (422) if it resolves to `current_db_path`; (404) if missing; copies the file to a temp file with the sqlite3 backup API, runs `ensure_schema_current` on the temp copy (any exception → 422 "That file can't be used: …"), refuses (422) a file with no Event row; yields a read-only Session on the temp copy; deletes the temp file on exit. The source file is never opened for writing.
  - `def source_start_date(source: Session) -> date | None` — earliest `sessions.session_date`; else earliest `session_playing_windows.date`; else None.
  - `@dataclass class CopyOptions: start_date: date | None; copy_teams: bool; copy_devices: bool`
  - `def copy_setup(source: Session, dest: Session, dest_event: Event, options: CopyOptions) -> None` — adds rows to `dest` (no commit). `offset = options.start_date - source_start_date(source)` in days, or 0 when either is None.
  - `COPIED_TABLES: frozenset[str]`, `OPTIONAL_TABLES: dict[str, frozenset[str]]` (`{"teams": {"teams"}, "devices": {"devices", "display_assignments", "scorer_bindings"}}`), `NEVER_COPIED_TABLES: frozenset[str]`.

Copy rules (spec §6.3, with corrections above):
- `events` → update `dest_event`: `game_plugin_name`, `inspection_mode`, `inspection_items`, `device_idle_minutes`. Not name, active session, created_at.
- `divisions`: dest already has "Division 1" from `create_event`; **delete it** and copy the source divisions (name, target_team_count).
- `event_sounds`, `ranking_settings`, `skills_settings` (event_id → dest event).
- `role_credentials`: for each source role other than `admin`, replace dest's row: `password_hash` copied; `password_encrypted` = `encrypt_password(decrypt_password(src, src_key), dest_key)` (keys via `get_password_encryption_key` on each session; skip re-encrypt when src is None).
- `sessions`: label, timezone, `live_scores_qualification`, `live_scores_finals`, `skills_attempts`, `session_date + offset`. Not finalisation fields, not `qualification_drops`.
- `session_playing_windows`: `date + offset`, times unchanged.
- `field_sets` (name, division, purpose; not queued match / timeout), `fields`.
- `display_groups` (all columns; remap session, field_set, field, division ids).
- `awards` (definition columns; remap session id and every id in `division_ids`). Not `award_winners`; session `awards_finalized_at` not copied.
- Optional teams: all roster columns incl. `tiebreaker_seed`, remapped division.
- Optional devices: name, name_key, role, token_hash, paired_at, paired_by, last_seen_at, disabled_at, play_sounds (+ any other non-id column); `display_assignments` and `scorer_bindings` remapped (session, group, field, device).
- Everything else is in `NEVER_COPIED_TABLES`.

- [ ] **Step 1: Write failing tests.** `event_copy_helpers.build_source(tmp_path) -> Path` builds a source file through the real app (`create_app` + TestClient, like `conftest.client`): game plugin set, inspection custom, 2 divisions, 3 teams, 2 sessions (2026-11-07, 2026-11-08) with playing windows, a teamwork and a skills field set with fields, a display group, an award with `division_ids=[<div2>]`, a referee password change, one paired display + one paired scorer bound to a field, a generated schedule with a scored match, a check-in, an inspection record. Tests (each copies into a fresh dest via the service and asserts on dest rows):
  - `test_every_table_is_classified`: `set(Base.metadata.tables) == COPIED_TABLES | set().union(*OPTIONAL_TABLES.values()) | NEVER_COPIED_TABLES`, and the three are pairwise disjoint.
  - `test_default_copy_contents`: options (start 2027-03-06, teams False, devices True) → dest has 2 divisions, 2 sessions dated 2027-03-06/07, windows shifted by the same days with equal times, field sets/fields/display group, award, 0 teams, 2 devices; 0 rows in matches, score_records, session_participation, inspection_records, schedule_generations, award_winners, auth_sessions.
  - `test_copy_teams_option`: 3 teams in dest with remapped divisions.
  - `test_no_devices_option`: 0 devices, 0 display_assignments, 0 scorer_bindings; display group still copied.
  - `test_award_division_ids_remapped`.
  - `test_no_dates_means_no_shift`: source sessions without dates or windows; `start_date` given → nothing fails, dates stay None.
  - `test_role_password_carries_over`: referee can log in to dest with the source's referee password; admin keeps dest's password.
  - `test_source_file_unchanged`: sha256 of the source before == after.
  - `test_open_copy_source_refusals`: not allowed (403), symlink inside allowed dir pointing out (403), current db (422), missing (404), non-sqlite junk file (422), empty valid db with no event (422).
- [ ] **Step 2:** `.venv/bin/pytest tests/test_event_copy.py -v` → FAIL (module missing).
- [ ] **Step 3:** Implement `services/event_copy.py`. Approach: walk the allow-list in dependency order with SQLAlchemy Core `select()` on the source and ORM/Core inserts on dest, keeping `id_maps: dict[str, dict[int, int]]` per table.
- [ ] **Step 4:** Run → PASS. Commit: "Copy an event's setup from another event file: allow-listed tables, id remap, date shift, optional teams and devices".

---

### Task 3: API — copy sources and `POST /api/event` with `copy_from`

> Note 2026-12-22 (owner): copying needs the source event's admin password and uses opaque source ids — see spec §6.2.

**Files:**
- Modify: `server/src/tournament_server/routers/event.py`, `server/src/tournament_server/schemas/` (the module holding `EventCreate`)
- Modify: `server/CLAUDE.md` (one paragraph on the copy allow-list and the classification test), `docs/superpowers/specs/2026-08-28-core-server-plugin-architecture-design.md` (short "As built" note under event creation)
- Test: `server/tests/test_event_copy_api.py`

**Interfaces:**
- Consumes: Task 2 (`open_copy_source`, `copy_setup`, `CopyOptions`, `source_start_date`, `CopySourceError`).
- Produces:
  - `GET /api/event/copy-sources` → `[{ "path": str, "filename": str, "event_name": str | null, "start_date": "YYYY-MM-DD" | null, "modified_at": str }]` — files from every allowed directory (`load_config(app.state.picker_config_path).allowed_directories`, `list_tournament_files`), excluding the current db; `event_name`/`start_date` read via `open_copy_source` (files it refuses are left out). Unauthenticated like `POST /api/event`, and 409 once the event exists.
  - `EventCreate.copy_from: CopyFrom | None` with `CopyFrom = { path: str, start_date: date | None, copy_teams: bool = False, copy_devices: bool = True }`.
  - `POST /api/event` with `copy_from`: create event + credentials as today, then `copy_setup` in the same transaction; `CopySourceError` → its status and message; nothing committed on any failure.

- [ ] **Step 1: Write failing tests** (use `event_copy_helpers.build_source`, a dest `create_app` on a new file in the same tmp dir, and a config file listing that dir):
  - `test_copy_sources_lists_other_files`: lists the source with its event name and `start_date` "2026-11-07"; excludes the current file.
  - `test_copy_sources_after_event_is_409`.
  - `test_create_with_copy_from`: 201; `GET /api/sessions` shows shifted dates; `GET /api/divisions` matches source.
  - `test_copied_device_token_signs_in`: the source scorer's device token → `POST /api/auth/device` on dest → 200 or 403 idle (both prove the device is known; assert not 401).
  - `test_copy_refuses_current_file` (422), `test_copy_refuses_symlink_escape` (403).
  - `test_failed_copy_leaves_event_uninitialised`: bad path → error, then `GET /api/event` → 404, then a valid create → 201.
- [ ] **Step 2:** Run `.venv/bin/pytest tests/test_event_copy_api.py -v` → FAIL.
- [ ] **Step 3:** Implement endpoint, schema and wiring.
- [ ] **Step 4:** Run the new file plus `tests/test_event.py tests/test_picker_router.py` → PASS. Commit: "API: list event files to copy from and create an event from one".

---

### Task 4: Mid-clock submit warning (shared scoring page: admin and tablets)

**Files:**
- Modify: `frontend/packages/shared/src/scoring/LiveScoringPage.tsx` (`requestSubmit` ~line 292, the not-done "Submit anyway" path ~line 385, and the review step's final submit passed to `ScoreReview` ~line 435)
- Modify: `scoring.*` strings in admin and device en/zh json
- Test: `frontend/packages/shared/tests/LiveScoringPage.test.tsx` (add), E2E in `frontend/apps/admin/tests/e2e/meetDaySpeed.spec.ts` (Task 7) and `frontend/apps/admin/tests/e2e/scorerTeamwork.spec.ts` (add one test)

**Interfaces:**
- Produces: new i18n keys `scoring.clockRunningWarning` (`{{time}}`), `scoring.clockRunningSubmit` ("Submit now"), `scoring.clockRunningKeep` ("Keep scoring"). Alertdialog `aria-label` = `scoring.clockRunningHeading` ("Clock still running").
  > Superseded 2026-12-22 (owner): Submit is blocked while the clock runs — see spec §4.5.

Rule: the clock is running when `match.phase` is not `not_started` and not `ended` (paused counts). Every path that would finally call `live.submit()` from a user action goes through one `guardSubmit(proceed)`: if running, show the alertdialog (same pattern as the not-done prompt) showing `formatClock(secondsLeft)`; "Submit now" calls `proceed()` regardless of the current phase; "Keep scoring" closes it. Order: not-done prompt first, then the clock prompt. `confirmZeroAndSubmit` and violations "Submit anyway" are follow-ups to a submit already confirmed and are not guarded again. Drafts are never guarded.
  > Superseded 2026-12-22 (owner): Submit is blocked while the clock runs — see spec §4.5.

- [ ] **Step 1: Write failing tests** in `LiveScoringPage.test.tsx`: `submit while driver period runs asks first` (phase `driver`, deadline 55 s ahead → dialog text contains "0:55", no submit request yet; "Submit now" → submit request sent); `keep scoring closes without submitting`; `paused clock still asks`; `ended clock submits without asking`; `confirm accepted after the clock ends still submits` (rerender with phase `ended` while open → "Submit now" submits once); `review step final submit asks too` (`reviewStep` on).
- [ ] **Step 2:** `cd frontend && npm test -w packages/shared -- LiveScoringPage` → FAIL.
- [ ] **Step 3:** Implement; add the strings to all four json files.
- [ ] **Step 4:** Run → PASS; also `npm test -w apps/admin -- scoringI18n` and the device i18n tests → PASS.
- [ ] **Step 5: Tablet E2E.** In `scorerTeamwork.spec.ts` add `tablet asks before submitting while the clock runs`: start the match from the admin API, score on the tablet, press Submit (or Review → Teams agree), expect the "Clock still running" dialog, Keep scoring, then end the match via API and submit with no dialog. Run `npx playwright test scorerTeamwork` in `apps/admin` → PASS.
- [ ] **Step 6:** Commit: "Ask before submitting a match whose clock is still running, on the admin page and the tablets".

---

### Task 5: Referrer-aware Back from the scoring page

**Files:**
- Create: `frontend/apps/admin/src/matchScoring/scoringLink.ts`
- Modify: `routes/MatchScoringRoute.tsx` (`back`, ~line 75), `routes/MatchControlRoute.tsx` (Score link, ~line 189), admin en/zh json
- Test: `frontend/apps/admin/tests/unit/MatchScoringRoute.test.tsx` (add)

**Interfaces:**
- Produces:
  - `type ScoringOrigin = { pathname: string; search?: string; kind: "matchControl" | "other"; label?: string }`
  - `function scoringLinkState(origin: ScoringOrigin): { from: ScoringOrigin }` — the value to pass as router `state`.
  - `function readScoringOrigin(state: unknown): ScoringOrigin | null` — validates shape.
  - i18n `matchScoring.backToMatchControl` = "Back to Match Control", `matchScoring.backTo` = "Back to {{label}}".
- Rule: origin `matchControl` → "Back to Match Control" to its pathname; `other` with label → "Back to {{label}}"; no/invalid state → existing link to `/sessions/:id/matches`.

- [ ] **Step 1: Write failing tests:** `back returns to Match Control when opened from it`; `back falls back to the matches tab without state`; `back uses a palette origin label`.
- [ ] **Step 2:** `npm test -w apps/admin -- MatchScoringRoute` → FAIL.
- [ ] **Step 3:** Implement; Match Control's Score `<Link>` passes `state={scoringLinkState({ pathname: "/match-control", kind: "matchControl" })}`.
- [ ] **Step 4:** Run → PASS. Commit: "Scoring page: Back returns to Match Control when you came from it".

---

### Task 6: Up next list and the Start-disabled reason

**Files:**
- Create: `frontend/apps/admin/src/matchControl/UpNextList.tsx`, `frontend/apps/admin/src/matchControl/upNext.ts`
- Modify: `routes/MatchControlRoute.tsx` (Next-match section ~lines 109–160), admin en/zh json
- Test: `frontend/apps/admin/tests/unit/upNext.test.ts`, `frontend/apps/admin/tests/unit/MatchControlRoute.test.tsx` (add)

**Interfaces:**
- Consumes: `sortMatches`, `onFields`, `nextMatchForFieldSet` from `@tournament-admin/shared`; `actions.queue` from `useMatchControlActions`.
- Produces:
  - `const UP_NEXT_COUNT = 5`
  - `function upNextMatches(matches: LiveMatch[], fieldIds: number[], next: LiveMatch | null, count = UP_NEXT_COUNT): LiveMatch[]` — unstarted (`phase === "not_started"`), not submitted, on the field set's fields, schedule order, excluding `next`.
  - `<UpNextList matches teams fieldName onQueue(matchId) />` — a list of `<button>`s, each "label · field · teams"; heading `matchControl.upNextHeading` ("Up next"); empty → nothing rendered.
  - `matchControl.startWaiting` = "Waiting for {{match}}'s clock to end." shown next to a disabled Start when a started match on this field set hasn't ended.

- [ ] **Step 1: Write failing tests:** `upNextMatches` — skips started/completed, respects field set, excludes next, caps at 5, keeps order. Route: `clicking an up-next row queues it` (expect the existing queue request for that field set carrying that match's id), `disabled Start shows why`.
- [ ] **Step 2:** Run `npm test -w apps/admin -- upNext MatchControlRoute` → FAIL.
- [ ] **Step 3:** Implement.
- [ ] **Step 4:** Run → PASS. Commit: "Match Control: Up next list to queue a match in one click, and say why Start is waiting".

---

### Task 7: Match Control keyboard shortcuts + meet-day E2E

**Files:**
- Create: `frontend/apps/admin/src/matchControl/useMatchControlShortcuts.ts`, `frontend/apps/admin/src/matchControl/ShortcutLegend.tsx`, `frontend/apps/admin/src/components/Kbd.tsx`
- Modify: `routes/MatchControlRoute.tsx`, `frontend/apps/admin/src/styles` (wherever admin CSS lives; `kbd` hint style), admin en/zh json
- Test: `frontend/apps/admin/tests/unit/useMatchControlShortcuts.test.tsx`, `frontend/apps/admin/tests/e2e/meetDaySpeed.spec.ts` (ports 8283/5344/5345)

**Interfaces:**
- Consumes: Task 5 `scoringLinkState`; existing actions.
- Produces:
  - `type ShortcutHandlers = { space?: () => void; endEarly?: () => void; score?: () => void; changeNext?: () => void; screen?: (key: ScreenKey) => void; toggleLegend: () => void }` — a handler is `undefined` when its button is disabled.
  - `function useMatchControlShortcuts(handlers: ShortcutHandlers): void` — one `keydown` listener on `window`; ignores the event when `event.defaultPrevented`, `ctrlKey|altKey|metaKey`, `event.repeat`, the target is `input|select|textarea|[contenteditable]`, or `document.querySelector('[role="dialog"],[role="alertdialog"],dialog[open]')` exists; calls `preventDefault()` only when it handles the key.
  - `const SCREEN_SHORTCUTS: Record<string, ScreenKey> = { "1": "match_intro", "2": "in_match", "3": "last_scored_match", "4": "teamwork_rankings" }`
  - `<Kbd>` renders `<kbd className="kbd">`; each Match Control button shows its key; `<ShortcutLegend open />` lists all (copy `matchControl.shortcuts.*`).
- Space resolves to the first enabled of: Start (next), Start driver, Resume, Pause. S navigates to the current match's scoring page with Match Control state.

- [ ] **Step 1: Write failing unit tests:** `space starts the next match`; `space on a focused button starts once` (focus "Change" button, press Space → start handler once, change not toggled); `keys ignored while typing in the queue select`; `keys ignored while a dialog is open`; `e opens the end-early confirm, does not end`; `ctrl+s is ignored`; `number keys switch the audience screen`; `? toggles the legend`; `disabled action key does nothing`.
- [ ] **Step 2:** `npm test -w apps/admin -- useMatchControlShortcuts` → FAIL.
- [ ] **Step 3:** Implement and wire into `MatchControlBody`.
- [ ] **Step 4:** Run → PASS.
- [ ] **Step 5: E2E `meetDaySpeed.spec.ts`** (isolated server; set up event/teams/session/fields/schedule through the API as other specs do; make the session active; create an audience display group): `keyboard loop runs a match without the mouse` — Space starts Q1 → `s` opens scoring → enter a score → Submit → "Clock still running" dialog → Submit now → Back to Match Control → Space starts the next match; `up next click queues a match`; `shortcuts ignored while typing`; `e asks before ending`; `1–4 change the audience screen` (assert via `GET /api/displays`); `back from the matches tab goes to matches`. Run `npx playwright test meetDaySpeed` → PASS.
  > Superseded 2026-12-22 (owner): Submit is blocked while the clock runs — see spec §4.5.
- [ ] **Step 6:** Commit: "Match Control keyboard shortcuts with key hints and a legend, and an end-to-end keyboard match loop".

---

### Task 8: Linkable team filter and the paste hint

**Files:**
- Modify: `routes/SessionMatchesRoute.tsx` (team query ~line 31), `routes/TeamsRoute.tsx` (toolbar near the grid ~line 760), admin en/zh json
- Test: `tests/unit/SessionMatchesRoute.test.tsx`, `tests/unit/TeamsRoute.test.tsx` (add)

**Interfaces:**
- Produces: the Matches tab reads its initial team filter from `?team=` and writes it back with `setSearchParams(..., { replace: true })` as the user types (empty removes the param). `teams.pasteHint` = "Tip: copy rows from a spreadsheet and paste them into the grid." shown as a `field__hint` above the grid.

- [ ] **Step 1: Write failing tests:** `team filter starts from ?team=`; `typing updates ?team=`; `teams page shows the paste hint`.
- [ ] **Step 2:** Run → FAIL. **Step 3:** Implement. **Step 4:** Run → PASS.
- [ ] **Step 5:** Commit: "Matches tab team filter in the URL, and a hint that team rows can be pasted".

---

### Task 9: Command palette

**Files:**
- Create: `frontend/apps/admin/src/palette/paletteItems.ts`, `frontend/apps/admin/src/palette/CommandPalette.tsx`, `frontend/apps/admin/src/palette/usePaletteData.ts`
- Modify: `components/AppShell.tsx` (mount for `role === "admin"`, header button), `components/AppShell.tsx` Switch button gets `id="switch-event"`, `devices/PairDeviceForm.tsx` (focus target already `#pair-code`), admin CSS, admin en/zh json
- Test: `tests/unit/paletteItems.test.ts`, `tests/unit/CommandPalette.test.tsx`, `tests/e2e/commandPalette.spec.ts` (ports 8293/5354/5355)

**Interfaces:**
- Consumes: Task 5 `scoringLinkState`; Task 8 `?team=`.
- Produces:
  - `type PaletteItem = { id: string; kind: "match" | "team" | "page" | "action"; label: string; detail?: string; to: string; state?: unknown; focus?: string /* CSS selector to focus after navigating */ }`
  - `function buildPaletteItems(input: { t: TFunction; sessions: SessionRead[]; activeSessionId: number | null; matches: LiveMatch[]; teams: TeamSummary[]; fieldName: (id: number | null) => string; skillsEnabled: boolean; from: ScoringOrigin }): PaletteItem[]`
  - `function searchPalette(items: PaletteItem[], query: string, limit = 12): PaletteItem[]` — case-insensitive; exact match label / team number first, then prefix, then substring; empty query → pages and actions only.
  - Targets: match → `/sessions/:active/matches/:id/score` with `state = scoringLinkState(from)`; team → `/sessions/:active/matches?team=<number>` (no active session → `/teams`); pages → every rail link + every tab of the active session (labelled "<Tab> (<session label>)") + Season rankings; actions → Pair a device `/devices` focus `#pair-code`; Generate schedule `/sessions/:active/schedule`; Add teams `/teams`; Make a session active `/sessions`; Switch event → current page, focus `#switch-event`. Actions needing an active session are omitted without one.
  - `<CommandPalette />`: global `keydown` for Ctrl-K / Cmd-K (preventDefault) toggles a modal dialog using the existing `Modal`; input is a combobox (`aria-controls`, `aria-activedescendant`) over a listbox grouped by kind; ↑/↓/Enter/Esc; focus restored on close. Header button "Search… Ctrl K" (`palette.open`), label `palette.placeholder` = "Jump to a team, match, page or action".

- [ ] **Step 1: Write failing tests:** `paletteItems.test.ts` — `exact match label ranks first` ("q1" → Q1 before Q10); `team by number and by name`; `team goes to filtered matches`; `match carries scoring origin state`; `paletteItems without an active session` (no match items, team → `/teams`, no Generate schedule action). `CommandPalette.test.tsx` — `ctrl+k opens and esc closes restoring focus`; `cmd+k opens`; `arrow keys and enter navigate`; `not mounted for judge role` (AppShell with judge role has no "Search" button).
- [ ] **Step 2:** Run `npm test -w apps/admin -- paletteItems CommandPalette` → FAIL.
- [ ] **Step 3:** Implement (`usePaletteData` uses the existing query keys `["teams"]`, `["matches", activeSessionId]`, sessions/event queries from `orientation/useOrientationData`; fetch on open only).
- [ ] **Step 4:** Run → PASS.
- [ ] **Step 5: E2E `commandPalette.spec.ts`:** open with Ctrl-K and the header button; "q1" → Enter opens Q1 scoring, Back returns to the page the palette was opened from; team number → filtered Matches tab; "rank" → session Rankings tab; "pair" → Devices with `#pair-code` focused; Esc returns focus; judge login has no palette. Run → PASS.
- [ ] **Step 6:** Commit: "Command palette (Ctrl-K): jump to a match, team, page or common job".

---

### Task 10: New event from a previous one (admin UI) + E2E

**Files:**
- Modify: `frontend/apps/admin/src/routes/EventsNewRoute.tsx`, admin en/zh json, `frontend/apps/admin/tests/e2e/fixtures/isolatedServer.ts` (options below)
- Test: `tests/unit/EventsNewRoute.test.tsx` (add), `tests/e2e/newEventFromPrevious.spec.ts` (ports 8303/5364/5365)

**Interfaces:**
- Consumes: Task 3 endpoints.
- Produces:
  - Form fields: "Copy setup from" `<select>` (first option "Nothing (blank event)"; others "`event_name` — `filename`"), and when a source is chosen: "New event starts on" date input (starts empty; required when the source has a `start_date`, hidden when it has none), a line "Was {{from}}; every session date moves {{days}} days", the always-copied summary text, checkboxes "Copy teams" (unchecked) and "Copy paired devices" (checked) with the spec's hint text. Submit sends `copy_from` only when a source is chosen. Error from the server is shown in the existing alert.
  - `startIsolatedServer` gains optional `{ dir?: string; dbFile?: string; allowedDirectories?: string[] }`: use `dir` instead of a fresh mkdtemp, `dbFile` (default `event.db`), and write `server-config.json` with `allowed_directories` before spawning when given. Returns `dir` too.

- [ ] **Step 1: Write failing unit tests:** `no source → posts name and password only`; `choosing a source shows start date, copy teams unchecked, copy devices checked`; `posts copy_from with the chosen options`; `shows the day shift`; `server error is shown`.
- [ ] **Step 2:** Run `npm test -w apps/admin -- EventsNewRoute` → FAIL. **Step 3:** Implement. **Step 4:** Run → PASS.
- [ ] **Step 5: E2E `newEventFromPrevious.spec.ts`:** start server A on `dir/source.db`, set up via API (game, 2 divisions, teams, a session dated 2026-11-07 with a playing window, fields, an audience display group; pair a device through the pairing API and keep its token), stop A; start server B on `dir/new.db` with `allowedDirectories: [dir]`; in the browser create the event choosing the source, start 2027-03-06, defaults; assert Sessions list shows 2027-03-06, Teams page empty, divisions copied; `POST /api/auth/device` with the kept token is not 401. Second test (fresh B) with Copy teams ticked → teams present. Run → PASS.
- [ ] **Step 6:** Commit: "New event: copy the setup from a previous event file, with teams and paired devices as options".

---

### Task 11: Full verification

- [ ] **Step 1:** `cd server && .venv/bin/pytest -q` → all pass (incl. `test_alembic_drift.py`).
- [ ] **Step 2:** `cd frontend && npm test` (all workspaces) and `npm run typecheck` (or each app's `tsc --noEmit`) → pass.
- [ ] **Step 3:** `cd frontend/apps/admin && npx playwright test` → full E2E suite passes (memory: backend changes that alter what the frontend reads need the whole suite once).
- [ ] **Step 4:** `grep -rniE` the diff for brand names per CLAUDE.md → none. Commit any fixes.
