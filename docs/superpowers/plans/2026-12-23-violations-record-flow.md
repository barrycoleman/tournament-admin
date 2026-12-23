# Violations Record Flow Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Replace the referee violations' screen-per-team flow with one match workspace (teams on the left, the selected team's panel on the right, or under its row when narrow), a fixed feedback bar, a type pad that is the obvious main action, and an escalation that is never lost — plus the at-a-glance, TV, admin and loading fixes from the 2026-12-23 critique.

**Architecture:** Server gains two read fields (`use_count` on types, `current_minors` on team totals). `packages/shared/src/violations/` gains pure rules (`rules.ts`, `feedback.ts`) and a new `ViolationsWorkspace` built from `TeamRows`, `TeamPanel`, `TypePad` and `FeedbackBar`; it replaces `MatchViolationsView` and `TeamViolationsSheet`, which are deleted once both apps use it. The device app and admin app wire the workspace in place of the old two-screen flow; CSS stays duplicated per app (device `styles/scoring.css`, admin `styles/components.css`) as today.

**Tech Stack:** FastAPI + SQLAlchemy (server), React 19 + TypeScript + TanStack Query + react-i18next (frontend), pytest, Vitest + RTL, Playwright.

**Spec:** `docs/superpowers/specs/2026-12-23-violations-record-flow-design.md` (builds on `docs/superpowers/specs/2026-12-22-referee-violations-design.md`).

## Global Constraints

- Never reference any real-world competition brand or product name anywhere (code, comments, commits, docs, UI text).
- No rule changes: counting, thresholds (1-20, default 3), the 10-minute edit window, permissions, realtime events (`violations_changed {team_ids}`, `violation_types_changed {}`), event copy.
- Recording a minor stays at most 3 taps from the match list (Violations, team row, type). No confirmation for a plain minor.
- No control may move after a tap: the type pad's and secondary row's bounding boxes stay within 1px before and after each tap, including when the warning state appears.
- Two panes when the workspace's own width is at least 900px; one column below (measured on the workspace element, not the window).
- Type pad buttons at least 64px tall; every other touch target at least 48px.
- The feedback bar is always the same height, fixed at the bottom of the workspace, and never pushes content; the content above it has bottom padding equal to its height.
- Every user-facing string goes through `t(...)` with English and Chinese in both apps (device `src/i18n/{en,zh}/device.json`, admin `src/i18n/{en,zh}/admin.json`, under the existing `violations` object); key parity between en and zh in each app.
- Exact copy (English):
  - Hint (referee): "Tap a type to record a minor for {{team}}." ; before a team is chosen: "Tap a team to record." ; scorer: "Tap a team to see its history."
  - Recorded: "Recorded {{type}} for {{team}}." with "Undo"
  - Question: "{{ordinal}} {{type}} for {{team}}. Make it a major?" buttons "Make it a major" / "Keep as minor"; line under it: "A major is for the head referee. It doesn't change scores."
  - Major recorded: "Major recorded: {{type}}, {{team}}." with "Undo" and "Add note"
  - Leave guard: "{{type}} for {{team}} is at {{count}}/{{threshold}}. Make it a major?" buttons "Make it a major" / "Keep as minor" / "Stay"
  - Already: "Already made a major."
  - Error: "Not saved: {{what}} ({{reason}})." with "Retry"; reasons "no connection" or the server's detail
  - Major mode caption: "Tap the type for a major"
  - Type button after a major: "{{count}} / {{threshold}} · {{n}} major" (plural "majors")
  - Chips: "{{label}} {{count}}/{{threshold}}", "Major: {{label}}" (with " ×{{n}}" only when n > 1), "Yellow card"
  - History row: "{{match}} · {{time}} · {{level}} · {{type}} · {{by}}" (match omitted when null; time only for today, else short date and time)
  - Saved-screen link: "Violations for {{match}}"
  - Inspection link: "Inspection: {{status}} ›"
- Markers show `current_minors + majors` (and the card when `yellow_cards > 0`); the field TV keeps a plain dot, colours from the display theme.
- Commit messages end with `Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>`. Stage files by explicit path; never stage `server/plugins/games/example-game/` or any `.impeccable/` folder.
- E2E ports: `refereeViolations.spec.ts` keeps 8323/5384/5385. Never use 8000/5174/5175 (the owner's demo).

## Review Focus

1. Undo after switching team: the bar's Undo removes the entry it names (the previous team's), never the selected team's latest. Test in Task 4.
2. A live `violations_changed` refetch arriving while a minor is still in flight or just saved must not count it twice or make the button's count flicker. Test in Task 3.
3. A question left open while the referee records for another team: the newer "Recorded" message shows, then the question comes back when it expires; it is never silently lost. Test in Task 2 (bar rules) and Task 4.
4. Many types (8+) and long labels on a 768px portrait tablet: the last type button and the history stay reachable above the bar after scrolling. Test in Task 5 (E2E).
5. Retry sends the failed entry exactly once and is disabled while in flight; a later success or a reconnect clears the error. Test in Task 3.

---

### Task 1: Server read fields

**Files:**
- Modify: `server/src/tournament_server/schemas/violation.py` (`ViolationTypeRead`, `TeamTotals`)
- Modify: `server/src/tournament_server/routers/violations.py` (`type_read`, list/create/patch type routes)
- Modify: `server/src/tournament_server/services/violations.py` (`team_totals`)
- Modify: `server/CLAUDE.md` ("Referee violations" → Routes)
- Modify: `frontend/packages/shared/src/violations/types.ts` (`ViolationType.use_count`, `TeamTotals.current_minors`, `MarkerSummary.current_minors`)
- Test: `server/tests/test_violations_api.py`, `server/tests/test_violation_types.py`

**Interfaces:**
- Produces: `ViolationTypeRead.use_count: int` (minor + major entries of that type, all teams, event-wide; yellow cards never count) on `GET/POST /api/violation-types` and `PATCH /api/violation-types/{id}`. `TeamTotals.current_minors: int` (per type, minors since the team's latest major of that type, summed over types, via `violation_rules.count_since_major`). TS: `ViolationType.use_count: number`, `TeamTotals.current_minors: number`, `MarkerSummary = { yellow_cards: number; majors: number; current_minors: number }`.

- [ ] **Step 1: Write failing tests**

In `test_violations_api.py`:
```python
def test_totals_carry_current_minors(client, setup):
    minor(client, setup); minor(client, setup); minor(client, setup, "pinning")
    post(client, setup, level="major", type_id=setup["crossing"]["id"])
    minor(client, setup)
    row = client.get("/api/violations/summary", params={"team_ids": str(setup["team"])}).json()[0]
    assert row == {"team_id": setup["team"], "yellow_cards": 0, "majors": 1, "minors": 4, "current_minors": 2}
```
Update `test_display_reads_summary_only`'s expected rows to include `"current_minors": 1` and `0`.

In `test_violation_types.py`:
```python
def test_types_carry_use_count(client, setup):  # reuse/import the violations setup or build one the same way
    # 2 crossing minors, 1 crossing major, 1 yellow card (no type) for any teams
    ...
    types = {t["label"]: t for t in client.get("/api/violation-types").json()}
    assert types["Crossing the line"]["use_count"] == 3
    assert types["Pinning"]["use_count"] == 0
    created = client.post("/api/violation-types", json={"label": "Starting early"}).json()
    assert created["use_count"] == 0
```

- [ ] **Step 2: Run them to verify they fail**

Run: `cd server && .venv/bin/python -m pytest tests/test_violations_api.py tests/test_violation_types.py -q`
Expected: FAIL (missing keys).

- [ ] **Step 3: Implement**

`type_read(row, use_count: int = 0)`; the list route computes counts with one grouped query over `Violation` where `level in ("minor","major")`; create returns 0; PATCH computes that type's count. `team_totals` computes `current_minors` from each team's entries with `violation_rules.count_since_major` per type. Add both fields to the shared TS types; `ViolationMarker` and every `TeamTotals` literal in frontend tests must type-check (update fixtures to include `current_minors`). Add one sentence each to server/CLAUDE.md's Routes bullets.

- [ ] **Step 4: Run tests**

Run: `cd server && .venv/bin/python -m pytest tests/test_violations_api.py tests/test_violation_types.py tests/test_alembic_drift.py -q` → PASS.
Run: `cd frontend/packages/shared && npx vitest run` and `cd frontend/apps/device && npx tsc -b && cd ../admin && npx tsc -b` → PASS / clean.

- [ ] **Step 5: Commit** — "Violations: use counts on types and current minors on team totals"

---

### Task 2: Shared rules for chips, markers, type order and the feedback bar

**Files:**
- Create: `frontend/packages/shared/src/violations/rules.ts`
- Create: `frontend/packages/shared/src/violations/feedback.ts`
- Modify: `frontend/packages/shared/src/violations/order.ts` (drop `orderTypesByUse`'s entries scan in favour of `use_count`), `ViolationMarker.tsx` (use `markerCount`), `index.ts`
- Test: `frontend/packages/shared/tests/violationsRules.test.ts`

**Interfaces:**
- Consumes: Task 1 types.
- Produces:
  - `type Chip = { kind: "minor" | "major" | "yellow"; typeId: number | null; label: string; count: number; threshold: number | null; warn: boolean }`
  - `matchChips(summary: TeamSummary): Chip[]` — minors with `count > 0` (warn when `count >= threshold`), then majors with `count > 0`, then one yellow chip when `yellow_cards > 0` (count = yellow_cards); minors and majors by label.
  - `markerCount(row: MarkerSummary): number` = `current_minors + majors`.
  - `orderTypesByUseCount(types: ViolationType[]): ViolationType[]` — active only, `use_count` desc, then label (`localeCompare`).
  - `keepNewOrder(previous: number[], types: ViolationType[]): ViolationType[]` — the sheet's existing "order fixed while open" rule (move `nextOrder` out of `TeamViolationsSheet.tsx` under this name): keep previous ids in place, drop archived/missing, append new ones.
  - `feedback.ts`: `type BarMessage = { kind: "hint" } | { kind: "recorded"; entryId: number; teamLabel: string; typeLabel: string } | { kind: "major"; entryId: number; teamId: number; teamLabel: string; typeLabel: string } | { kind: "already" } | { kind: "error"; what: string; reason: string; retry: () => void }`; `type Question = { teamId: number; teamLabel: string; escalation: Escalation }`; `interface BarState { question: Question | null; transient: BarMessage | null }`; `type BarAction = { type: "show"; message: BarMessage } | { type: "expire"; entryId: number } | { type: "ask"; question: Question } | { type: "answer" } | { type: "clearError" }`; `barReducer(state: BarState, action: BarAction): BarState`; `barView(state): { kind: "question"; question } | BarMessage | { kind: "hint" }` = `transient ?? question ?? hint` except an `error` always shows first.
  - Keep-as-minor memory: `rememberKeptMinor(teamId, typeId, count)`, `isKeptMinor(teamId, typeId, count): boolean`, `resetKeptMinors()` (module-level Set, for tests).

- [ ] **Step 1: Write failing tests** (`violationsRules.test.ts`)
  - `matchChips` hides zero minors and zero majors; a minor at 3/3 has `warn: true`; a 2/3 has `warn: false`; a team with two Crossing majors gives `{kind:"major", count:2}`; yellow chip present when `yellow_cards: 1`.
  - `markerCount({yellow_cards:0, majors:1, current_minors:2}) === 3`.
  - `orderTypesByUseCount` puts `use_count: 5` before `3`, ties by label, drops archived.
  - `keepNewOrder([2,1], types with ids 1,2,3 where 1 archived)` → ids `[2,3]`.
  - Bar: `ask(q)` then `show(recorded for another team)` → view is `recorded`; `expire(thatEntryId)` → view is the question again (Review Focus 3); `answer()` clears it; an `error` shows over a question; `clearError()` returns to the question.
  - Memory: remembered `(5, 1, 3)` is kept; `(5, 1, 4)` is not.

- [ ] **Step 2: Run** `cd frontend/packages/shared && npx vitest run tests/violationsRules.test.ts` → FAIL (module missing).
- [ ] **Step 3: Implement** the signatures above.
- [ ] **Step 4: Run** the same command plus `npx vitest run` → PASS.
- [ ] **Step 5: Commit** — "Violations: shared rules for chips, markers, type order and the feedback bar"

---

### Task 3: TeamPanel and TypePad

**Files:**
- Create: `frontend/packages/shared/src/violations/TeamPanel.tsx`, `TypePad.tsx`, `useTeamViolations.ts`
- Modify: `InspectionReadOnly.tsx` (a `backLabel` prop: "← {{team}}")
- Test: `frontend/packages/shared/tests/violationsPanel.test.tsx`

**Interfaces:**
- Consumes: Task 2 (`orderTypesByUseCount`, `keepNewOrder`, `currentCounts`, bar types), `ViolationsApi`.
- Produces:
  - `useTeamViolations(api, teamId): { entries: ViolationEntry[] | undefined; notes: TeamNote[] | undefined; addOptimistic(entry: ViolationEntry): void; replace(tempId: number, saved: ViolationEntry): void; drop(id: number): void; reload(): Promise<void> }` — reads `api.listViolations({ team_id })` and `api.listNotes(teamId)` only; temporary ids are negative; a reload that returns the saved entry replaces any optimistic copy by id (no double count).
  - `TypePad` props: `{ types: ViolationType[]; counts: Map<number, number>; majors: Map<number, number>; mode: "minor" | "major"; busy: boolean; onTap(type: ViolationType): void; t }`. Buttons `data-testid="violation-type-button"`, accessible name "{{label}} {{count}} of {{threshold}}", class `violations-type` plus `violations-type--warn` when `count >= threshold`, `violations-type--major` in major mode.
  - `TeamPanel` props: `{ team: ViolationTeam; matchId: number | null; sessionId: number | null; canRecord: boolean; api: ViolationsApi; t; formatTime: (iso: string) => string; matchLabels: Record<number, string>; inspectionStatus: InspectionStatus | null; onFeedback(action: BarAction): void; onEscalation(q: Question): void; onChanged(): void }`. Sections in order: header (h2 number and name, inspection link button when `sessionId !== null`), latest note line, `TypePad`, secondary row (Major…, Yellow card…, New type, Note; in major mode just Cancel), inline form slot (yellow card reason, new type name and threshold, note — each autofocused), history (`ul` of rows; tapping an editable row reveals Edit and Delete for that row only; notes in the same list, marked "Note"), and the inspection view replacing the panel body with a back button.
  - One write at a time (`busy`). A minor: add optimistic entry, POST, replace with saved, `onFeedback(show recorded)` with its id, `onEscalation` when the response has one and `!isKeptMinor(...)`. A failure: drop the optimistic entry and `onFeedback(show error)` whose `retry` re-sends the same body once. A major in major mode: POST `level: "major"` with `escalated_from_count` = current count when ≥ 1, else omitted; `onFeedback(show major)`.

- [ ] **Step 1: Write failing tests** (`violationsPanel.test.tsx`, a fake `api` whose methods are `vi.fn`)
  - Opening the panel calls `listViolations({ team_id: 7 })` and `listNotes(7)`, never `listViolations({})`.
  - Tapping "Crossing the line 2 of 3" shows "3 / 3" immediately (before the POST resolves) and the button gains `violations-type--warn`.
  - A reload that returns the saved entry keeps the count at 3 (Review Focus 2).
  - POST rejects with status 0: count returns to 2 and `onFeedback` received an `error`; calling its `retry` POSTs the same body once more; a second `retry` while in flight does nothing (Review Focus 5).
  - Major mode: tap "Major…", caption "Tap the type for a major" shows, tap Crossing → POST `{level:"major", type_id, escalated_from_count: 2}`; button reads "0 / 3 · 1 major" after.
  - Tapping a history row of the caller's (`can_edit: true`) reveals Edit and Delete; a row with `can_edit: false` reveals nothing.
  - History row text "Q4 · 10:03 · Minor · Crossing the line · Ref One" with `matchLabels {4: "Q4"}` and a `formatTime` that returns "10:03".
  - Yellow card…: the reason field has focus; Save POSTs `{level:"yellow_card", note}`.
- [ ] **Step 2: Run** `cd frontend/packages/shared && npx vitest run tests/violationsPanel.test.tsx` → FAIL.
- [ ] **Step 3: Implement**, reusing `LevelForm`/`NewTypeForm`/`NoteForm`/`EditForm` pieces from `TeamViolationsSheet.tsx` where they still fit (copy, don't import from the file being retired). Strings go into both apps' locales under `violations.*`.
- [ ] **Step 4: Run** `npx vitest run` (shared) → PASS.
- [ ] **Step 5: Commit** — "Violations: the team panel and type pad, per-team loading, optimistic writes"

---

### Task 4: ViolationsWorkspace, TeamRows and FeedbackBar

**Files:**
- Create: `frontend/packages/shared/src/violations/ViolationsWorkspace.tsx`, `TeamRows.tsx`, `FeedbackBar.tsx`, `useElementWidth.ts`
- Modify: `index.ts` (export the workspace, its props and handle; keep old exports until Task 6)
- Test: `frontend/packages/shared/tests/violationsWorkspace.test.tsx`

**Interfaces:**
- Consumes: Tasks 2-3.
- Produces:
  - `type WorkspaceSource = { kind: "match"; matchId: number; matchLabel: string; fieldName: string; summary: MatchViolationsSummary; stations: Record<number, "red" | "blue" | string> } | { kind: "teams"; teams: ViolationTeam[]; totals: Map<number, TeamTotals> }`
  - `ViolationsWorkspace` props: `{ source: WorkspaceSource; teams: Map<number, ViolationTeam>; sessionId: number | null; canRecord: boolean; api; t; formatTime; matchLabels: Record<number, string>; inspection: Map<number, InspectionStatus> | null; initialTeamId?: number | null; backLabel: string; onBack(): void; onChanged(): void }`, forwarded ref `ViolationsWorkspaceHandle = { requestLeave(leave: () => void): void }`.
  - `requestLeave`: with no open question calls `leave()` at once; with one shows the leave dialog (`role="alertdialog"`, copy in Global Constraints): Make it a major (records, then leaves), Keep as minor (remembers, then leaves), Stay (closes the dialog). The header's back button goes through `requestLeave(onBack)`.
  - Layout from `useElementWidth(ref)`: `wide` (≥ 900) renders `TeamRows` left and the panel right; `narrow` renders the panel directly after the selected row inside the list.
  - `TeamRows`: match mode groups by alliance with an `h3` heading in the station colour (`violations-alliance--red|--blue`); each team is one `button` (`aria-pressed` when selected) named "{{number}} {{name}}, {{chips}}{{, note}}"; chips from `matchChips`; latest note clamped one line. Teams mode: a search box (filters by number or name) and rows with `ViolationMarker showCount`.
  - Selecting a team moves focus to the panel's `h2`.
  - `FeedbackBar` renders `barView(state)`: `role="status"` for hint/recorded/major/already, `role="alert"` for error and question; recorded and major expire after 5000 ms (`expire(entryId)`); Undo calls `api.remove(entryId)` for the entry the message names; "Add note" opens the note form for that message's team.

- [ ] **Step 1: Write failing tests**
  - Width 1024: rows and panel both visible; tapping 104D selects it with one click and the panel heading is focused.
  - Width 768: the panel element is the next sibling of the selected row.
  - Record a minor for 103C, select 101A, press Undo in the bar → `api.remove` called with 103C's entry id (Review Focus 1).
  - An escalation for 103C, then select 101A and record → bar shows "Recorded … for 101A."; after 5 s (fake timers) the question for 103C is back (Review Focus 3).
  - `requestLeave` with an open question shows the alertdialog; Stay keeps the workspace; Keep as minor calls `leave` and a later identical escalation is not asked again.
  - A 409 on Make it a major shows "Already made a major." and closes the question.
  - Scorer (`canRecord: false`): no type pad, hint "Tap a team to see its history."
  - `initialTeamId: 104` opens with 104D selected; an `initialTeamId` not in the match selects nothing.
- [ ] **Step 2: Run** `cd frontend/packages/shared && npx vitest run tests/violationsWorkspace.test.tsx` → FAIL.
- [ ] **Step 3: Implement.**
- [ ] **Step 4: Run** `npx vitest run` → PASS.
- [ ] **Step 5: Commit** — "Violations: one workspace for the match, a fixed feedback bar, an escalation that waits"

---

### Task 5: Tablet and field TV

**Files:**
- Modify: `frontend/apps/device/src/scorer/MatchViolationsScreen.tsx` (render `ViolationsWorkspace`, `initialTeamId`, `backLabel` "← Matches" / "← Saved" / "← Check teams" by where it was opened, a handle for `requestLeave`), `TeamsViolations.tsx` (teams mode), `TeamworkFlow.tsx` (state `violations` gains `teamId?: number`; leave through the handle; the saved-link state), `MatchList.tsx` (a marker after each team number in the row; Violations button fixed width), `CheckTeams.tsx` (marker inline after the name, opens with that team), `SavedNext.tsx` + the next screens (`CheckTeams`, `MatchList`) show "Violations for {{match}}" for 120000 ms after a submit, held in `TeamworkFlow` state, memory only), `TopBar.tsx` (field change goes through `requestLeave` while the view is open), `useViolations.ts` (offline banner shows over the workspace; `useMatchViolations` unchanged)
- Modify: `frontend/apps/device/src/display/components/TeamBand.tsx` (use `markerCount`), `frontend/apps/device/src/styles/display.css` (marker colours: `--tv-marker-fill: #f2b600`, `--tv-marker-ring: #111`, ring width 0.25em, inside `.display`), `frontend/apps/device/src/styles/scoring.css` (workspace, rows, type pad, bar, alliance bands; scoped under `.scorer`)
- Modify: device locales en/zh
- Test: device unit tests next to the files (`*.test.tsx`), `frontend/apps/admin/tests/e2e/refereeViolations.spec.ts`

**Interfaces:**
- Consumes: Task 4's `ViolationsWorkspace`, `ViolationsWorkspaceHandle`; Task 2's `markerCount`.

- [ ] **Step 1: Write failing tests**
  - Unit (`MatchList.test.tsx`): a row for Q1 shows a marker inside the 103C number span, not in the Violations button; the Violations button's accessible name still carries the count.
  - Unit (`CheckTeams.test.tsx`): tapping 103C's marker calls `onViolations(103)`.
  - Unit (`TeamworkFlow` test): after a submit, the next screen shows "Violations for Q1" and it disappears after 120 s (fake timers).
  - Unit (`TeamBand.test.tsx`): the marker renders for `{current_minors: 1}`.
  - E2E (rewrite `refereeViolations.spec.ts` tests 1-5 for the new flow, same ports):
    - 1024×768 referee: Violations on Q1 → tap row "103C…" → tap "Crossing the line 0 of 3" is 3 taps; record a second team with one row tap + one type tap; record each type button's box before and after every tap and assert ≤ 1px movement; third minor shows the question in the bar; Make it a major shows "Major recorded: Crossing the line, 103C." and the button "0 / 3 · 1 major".
    - Major mode: Major… then Pinning records a major (check via the match row chip "Major: Pinning").
    - 768×1024 with 8 types (create 6 through the API): the panel sits under the selected row; scroll to the last type button and assert it is fully above the bar's top edge (Review Focus 4).
    - Offline: route `/api/violations` POST to abort, tap a type, bar shows "Not saved: … (no connection)."; unroute, Retry → saved, error gone.
    - Scorer tablet: no type buttons; warning chip "Crossing the line 3/3" shows for a kept minor.
    - Field TV: read `getComputedStyle` of `[data-testid=band-violation-<id>] .violation-marker__dot` — background not transparent, and a screenshot crop of the marker box has more than 30% non-band-coloured pixels.
- [ ] **Step 2: Run** `cd frontend/apps/device && npx vitest run` → new tests FAIL; `cd ../admin && npx playwright test tests/e2e/refereeViolations.spec.ts` → FAIL.
- [ ] **Step 3: Implement.**
- [ ] **Step 4: Run** device vitest, `npx tsc -b` in device, and the Playwright spec → PASS.
- [ ] **Step 5: Commit** — "Tablet and field TV: the violations workspace, markers by team, a link after submit, a visible TV marker"

---

### Task 6: Admin dialog and Violations page, retire the old components

**Files:**
- Modify: `frontend/apps/admin/src/violations/MatchViolationsDialog.tsx` (workspace; Esc steps back: open form → inspection view → `requestLeave(onClose)`), `ViolationsRoute.tsx` (tabs Entries / Teams / Types with `role="tablist"`; Entries: Match column and Match filter from the session's matches query, time as "Q4 · 10:03", row actions in a "⋯" menu button per row, Team cell kept while editing; Teams: totals with notes, a row opens a `Modal` holding `ViolationsWorkspace` in teams mode with that team selected), `useViolationsAdmin.ts`
- Create: `frontend/apps/admin/src/violations/RowMenu.tsx` (the "⋯" menu: Edit, Delete; keyboard: Enter/Space opens, Esc closes, arrow keys move)
- Modify: `frontend/apps/admin/src/matchControl/useMatchControlShortcuts.ts` (`v` opens violations for the current match) and `ShortcutLegend.tsx`, `MatchControlRoute.tsx`
- Modify: `frontend/apps/admin/src/styles/components.css` (workspace styles mirroring the device's, search placeholder colour ≥ 4.5:1 on the page background), the header badge style (≥ 4.5:1)
- Delete: `frontend/packages/shared/src/violations/MatchViolationsView.tsx`, `TeamViolationsSheet.tsx` and their exports and tests that only covered them
- Modify: admin locales en/zh (including "That type is archived." in Chinese); `frontend/CLAUDE.md` (the violations paragraphs on the tablet and admin)
- Test: admin unit tests (`ViolationsRoute.test.tsx`, `MatchViolationsDialog.test.tsx`, `useMatchControlShortcuts` test), `refereeViolations.spec.ts` (admin tests 6-7)

**Interfaces:**
- Consumes: Task 4's workspace and handle.

- [ ] **Step 1: Write failing tests**
  - Dialog: with the note form open, Esc closes the form only; second Esc closes the dialog; with an open question, Esc shows the leave dialog.
  - Shortcuts: pressing `v` with a current match calls the open-violations handler; the legend lists "V".
  - Route: three tabs; the Entries tab has a Match column showing "Q1"; filtering by match Q1 calls `listViolations` with `match_id`; each row has one "⋯" button (no inline Delete); editing keeps the Team cell text; Teams tab row "103C" opens a dialog with 103C's panel and record buttons.
  - E2E: admin page tabs and "⋯ → Delete" flow (rewrite test 6); scoring-page dialog opens the workspace with record rights and Esc steps back (test 7).
- [ ] **Step 2: Run** `cd frontend/apps/admin && npx vitest run` → FAIL.
- [ ] **Step 3: Implement**, then delete the two old shared components; `grep -rn "TeamViolationsSheet\|MatchViolationsView" frontend --include=*.ts*` returns nothing.
- [ ] **Step 4: Run** all three vitest suites, `npx tsc -b` in admin and device, en/zh key parity check, and the full Playwright suite `cd frontend/apps/admin && npm run test:e2e` → PASS.
- [ ] **Step 5: Commit** — "Admin: the violations workspace in the dialog, a tabbed Violations page, a V shortcut; old views retired"
