# Scorer Field-Tool Redesign Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Make the scorer tablet's scoring screens a field tool (alliance colour, 56px controls, slim clock bar, visible save status, no dead ends) without changing the admin's scoring page.

**Architecture:** Shared scoring components (`packages/shared/src/scoring`, `scoresheet`) gain opt-in props and harmless class/data hooks; the device app turns them on and restyles everything under `.scorer` in `apps/device/src/styles/scoring.css`. Behaviour changes (saved screen, view switch, skills discard) live in the device app's scorer components.

**Tech Stack:** TypeScript, React 19, react-i18next, Vitest + React Testing Library, Playwright (`apps/admin/tests/e2e`).

**Spec:** `docs/superpowers/specs/2026-12-02-scorer-field-tool-design.md`

## Global Constraints

- Never reference any real-world competition brand or product name anywhere (code, comments, strings, commits).
- Every new user-facing string goes through `t(...)` with both en and zh entries. Shared `scoring.*` strings go into **both** `apps/admin/src/i18n/{en,zh}/admin.json` and `apps/device/src/i18n/{en,zh}/device.json`; `scorer.*` strings into the device locales only.
- The admin app's scoring page must look and behave as before: new shared props default to today's behaviour; the admin passes none of them. Only the translated autonomous-winner option labels (Task 1) reach the admin.
- Native inputs stay in the DOM (checkbox/radio roles unchanged), so existing unit and E2E tests that check/click them keep working.
- Touch targets ≥ 56px for scoring controls; text on colour bands ≥ 4.5:1 (token pairs in spec §1).
- Work on branch `scorer-field-tool` in the main checkout (no worktree). Commit messages end with `Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>`.
- Unit tests: `cd frontend/packages/shared && npx vitest run`, `cd frontend/apps/device && npx vitest run`, `cd frontend/apps/admin && npx vitest run`; type-check `npx tsc -b` in `apps/admin` and `apps/device`.

## Review Focus

1. A tablet in Red only on a match where the other tablet scores Blue: the Blue state must still be visible somewhere (the short line for alliances without a column) — Task 2 test.
2. Switching view mid-match while changes are still queued must not drop or resend them — Task 4 test (switch with `pending > 0`, all PATCHes sent once).
3. The saved screen opened before the score rows have loaded (or with the score query failing) must show a loading line, never "0–0" or a wrong winner — Task 5 test.
4. The clock sheet opened, then the match ends on another device: the sheet must show the ended state and stay closable — Task 3 test.
5. The admin scoring page must render unchanged with no new props: no clock bar, no chip, done list as before — Task 2 and 3 tests asserting the default render.

---

### Task 1: Translated winner options and option hooks

**Files:**
- Modify: `frontend/packages/shared/src/scoresheet/ScoresheetForm.tsx`, `frontend/packages/shared/src/scoring/LiveScoringPage.tsx`, `frontend/packages/shared/src/scoring/ScoreReview.tsx`
- Modify locales: admin and device en/zh (`scoring.tie`: en "Tie", zh "平局")
- Test: `frontend/packages/shared/tests/scoresheet.test.tsx`, `LiveScoringPage.test.tsx`, `scoreReview.test.tsx`

**Interfaces:**
- Produces: `ScoresheetFormProps.optionLabel?: (field: ScoresheetField, option: ScoresheetValue) => string` (used by radio and select options; default `String(option)`); each radio `<label className="choice">` gets `data-option={String(option)}`; exported helper `winnerOptionLabel(t, winnerField: string | null): (field, option) => string` in `packages/shared/src/scoring/ScoreReview.tsx` (or a new `optionLabels.ts`, exported from the scoring index) that maps `red`/`blue` via `scoring.station.*` and `tie` via `scoring.tie` only for `field.name === winnerField`, else `String(option)`.
- `ScoreReview` gains `winnerField?: string | null` and uses the same helper for match-item values (it already uses `shownValue` for red/blue; add `tie`).

- [ ] Step 1: Tests: `ScoresheetForm` with `optionLabel` renders "Red"/"Blue"/"Tie" radio labels and keeps `getByRole("radio", { name: "Red" })` working, with `data-option="red"` on the label; without `optionLabel` renders raw values. `LiveScoringView` with `matchFormat.autonomous.winner_field = "auto_winner"` shows strip radios "Red", "Blue", "Tie"; another radio field keeps raw options. `ScoreReview` shows "Tie" for a tie winner.
- [ ] Step 2: Run `npx vitest run tests/scoresheet.test.tsx tests/LiveScoringPage.test.tsx tests/scoreReview.test.tsx` in `packages/shared`: new cases FAIL.
- [ ] Step 3: Implement; `LiveScoringView` passes `optionLabel={winnerOptionLabel(t, matchFormat.autonomous?.winner_field ?? null)}` to both its `ScoresheetForm`s and `winnerField` to `ScoreReview`. Device `TeamworkScoring.SubmittedMatch` passes `winnerField` too. Add `scoring.tie` to all four locales.
- [ ] Step 4: Re-run shared tests, device `npx vitest run`, admin `npx vitest run`: PASS (fix any admin test expecting lowercase "red"/"tie" option text by updating its expectation).
- [ ] Step 5: Commit "Show the autonomous winner's options as Red, Blue and Tie…".

### Task 2: Station classes and done tags in column headers

**Files:**
- Modify: `frontend/packages/shared/src/scoring/LiveScoringPage.tsx`
- Test: `frontend/packages/shared/tests/LiveScoringPage.test.tsx`

**Interfaces:**
- Produces (DOM contract the Task 6 CSS relies on): each column `<section>` gets `scoring__column scoring__column--<station>` for `red`/`blue` (none for cooperative or other stations); the column's `<h2>` and score sit inside `<header className="scoring__column-head">` containing `<h2>`, `<p className="scoring__total">` and, when shown, `<span className="scoring__done-tag" data-done="true|false">` with the existing `scoring.done` / `scoring.stillScoring` text.
- Done rules: `doneMarks` (split) → each visible column has its tag; alliances with no visible column are listed in the existing `ul.scoring__done-states` (only those). `doneHeader` (Both) → no list; tags on every column only when at least one alliance is done. Neither prop (admin) → no tags, no list. The review keeps today's full `scoring__done-states` list.

- [ ] Step 1: Tests: column classes for red/blue, none for cooperative; split view (`visibleAllianceIds=[red]`, `doneMarks`) shows the red tag in the red column and "Blue: scoring…" in the list, list has no Red entry; Both view (`doneHeader`) with no alliance done shows no tag and no list, and after a draft update marking blue done shows tags "Red: scoring…" / "Blue done ✓" in their columns; admin default render has no `.scoring__done-tag` and no `.scoring__done-states`; review step still lists both alliances.
- [ ] Step 2: Run: new cases FAIL.
- [ ] Step 3: Implement in `LiveScoringView`.
- [ ] Step 4: Shared + device unit tests PASS (update `teamworkFlow.test.tsx` expectations that read the old Both-view list).
- [ ] Step 5: Commit.

### Task 3: Clock bar, save-status chip and Submit reason

**Files:**
- Create: `frontend/packages/shared/src/scoring/ClockBar.tsx`, `frontend/packages/shared/src/scoring/SaveStatus.tsx`
- Modify: `frontend/packages/shared/src/scoring/LiveScoringPage.tsx`, `ClockControls.tsx` (export `clockText`), `index.ts`; locales (admin + device, en/zh)
- Test: `frontend/packages/shared/tests/LiveScoringPage.test.tsx`, new `frontend/packages/shared/tests/saveStatus.test.tsx`

**Interfaces:**
- Produces:
  - `LiveScoringViewProps.clock?: "full" | "bar"` (default `"full"`), `LiveScoringViewProps.saveStatus?: boolean` (default false); same on `LiveScoringPageProps`.
  - `ClockBar({ match, matchFormat, t, busy, onAction })` (same props as `ClockControls`): sticky `div.clock-bar` (`role="region"`, label `scoring.clock.heading`) with `[data-testid="scoring-clock"]` time, phase text, a "Start driver" button only when `match.phase === "awaiting_driver"`, and a `button.clock-bar__open` "Timer ▾" (`scoring.clock.timerButton`, `aria-haspopup="dialog"`) opening `div.clock-sheet[role=dialog][aria-modal=true]` with `ClockControls` and a Close button (`scoring.clock.close`). Focus moves into the sheet on open, back to the Timer button on close; Escape closes.
  - `SaveStatusChip({ pending, offline, t })` → `<p className="save-status" role="status" aria-live="polite" data-state="saved|sending|offline">`.
  - `submitWaitReason({ pending, offline, submitting }, t): string | null` → `scoring.submitWait.offline` when offline, else `scoring.submitWait.sending` when pending > 0, else `scoring.submitting` when submitting, else null.
- Strings (en / zh): `scoring.clock.timerButton` "Timer ▾" / "计时器 ▾"; `scoring.clock.close` "Close" / "关闭" (reuse if one exists); `scoring.saveStatus.saved` "All changes saved ✓" / "所有更改已保存 ✓"; `scoring.saveStatus.sending` "Sending {{count}} changes…" with `_one` "Sending 1 change…" / "正在发送 {{count}} 项更改…"; `scoring.saveStatus.offline` "Offline" / "离线"; `scoring.saveStatus.offlineWaiting` "Offline: {{count}} changes waiting" (`_one` "Offline: 1 change waiting") / "离线：{{count}} 项更改待发送"; `scoring.submitWait.sending` "Waiting for changes to send…" / "正在等待更改发送…"; `scoring.submitWait.offline` "Offline: changes will send when the connection is back" / "离线：连接恢复后会发送更改".
- With `saveStatus`, the in-page offline `alert` is not rendered (errors still are); the chip sits right after the clock bar/controls. With `saveStatus`, when the Submit/Teams-agree button is disabled its reason shows in `p.submit-reason` (`aria-live="polite"`) inside the same `.form-actions`.

- [ ] Step 1: Tests: default render shows `ClockControls` (Start button present, no Timer button) and the offline alert when offline — unchanged admin behaviour. `clock="bar"`: Timer button opens the dialog containing Start, Escape closes and focus returns to the Timer button; awaiting_driver shows "Start driver" on the bar and clicking it posts `start-driver`; with the sheet open, rerendering with `phase: "ended"` shows 0:00 and Close still works. `saveStatus`: chip text for (pending 0, online) "All changes saved ✓", (2, online) "Sending 2 changes…", (0, offline) "Offline", (1, offline) "Offline: 1 change waiting"; no offline alert; on review with pending > 0 the Teams agree button is disabled and "Waiting for changes to send…" shows. `submitWaitReason` unit cases.
- [ ] Step 2: Run: FAIL.
- [ ] Step 3: Implement.
- [ ] Step 4: Shared, device, admin unit tests and `npx tsc -b` (admin, device) PASS.
- [ ] Step 5: Commit.

### Task 4: Tablet wiring and the view switch

**Files:**
- Modify: `frontend/apps/device/src/scorer/TeamworkScoring.tsx`; device locales if a new label is needed (`scorer.viewSwitch` aria-label: "Score which side" / "计分哪一方")
- Test: `frontend/apps/device/tests/unit/teamworkFlow.test.tsx`

**Interfaces:**
- Consumes: `clock="bar"`, `saveStatus` (Task 3).
- Produces: `useScorerView()` is called once in `TeamworkScoring` and passed down to `LiveTeamwork` (`view`, `onView` props). On the `score` screen, when the match is not cooperative, has a red and a blue alliance, and the view isn't reviewing, the header shows `div.view-switch[role=group]` (aria-label `scorer.viewSwitch`) with three `button.scorer-button` (`aria-pressed`) labelled by `scorer.viewBoth` / `scorer.viewRed` / `scorer.viewBlue`. The review state lives in `LiveScoringView`; hide the switch while reviewing by giving `LiveScoringView` an `onReviewingChange?: (reviewing: boolean) => void` prop (shared, optional) that the tablet uses.
- A one-colour view adds `scorer-flow--red` / `scorer-flow--blue` on the `teamwork-match` section (for Task 6's band).

- [ ] Step 1: Tests: on the score screen the switch shows with Both pressed; pressing Red leaves only the red column and stores `scorer.view=red`; pressing Both again restores both columns and every draft value; switching while a change is pending sends each PATCH exactly once (count calls in the fake request); switch hidden on check teams, on review and for a cooperative match; `LiveScoringView` receives `clock="bar"` (the Timer button is present) and `saveStatus` (chip present).
- [ ] Step 2: Run `cd frontend/apps/device && npx vitest run tests/unit/teamworkFlow.test.tsx`: FAIL.
- [ ] Step 3: Implement.
- [ ] Step 4: Device tests and `npx tsc -b` PASS.
- [ ] Step 5: Commit.

### Task 5: Saved screen with final score and a real Stay here

**Files:**
- Modify: `frontend/apps/device/src/scorer/SavedNext.tsx`, `TeamworkFlow.tsx`; device locales
- Test: new `frontend/apps/device/tests/unit/savedNext.test.tsx`; adjust `teamworkFlow.test.tsx`

**Interfaces:**
- `SavedNextProps` becomes `{ matchLabel; fieldName; next; onNext; onList; result: SavedResult | null }` with
  `SavedResult = { cooperative: boolean; sides: { station: string; teams: string[]; score: number }[] }` (`null` while the score rows load). `TeamworkFlow` builds it from `useScores(sessionId)` rows for the match (ordered by alliance id), team numbers from `useTeamsById`, and the match format's `game_model`.
- Winner: head-to-head only; highest score wins, equal top scores → tie; cooperative shows one line with the combined (first row's) score and no winner.
- Behaviour: countdown bar `div.saved-next__countdown` (`role="progressbar"`, `aria-valuemax=3`, animates over `SAVED_JUMP_MS`) whenever a jump is pending — to `next` if any, else to the list. Buttons while counting: "Stay here" (cancels, stays) and, with a next match, "Next match" (goes now). After Stay here: no countdown; "Next match" (with a next match) and "Back to matches".
- Strings (device en / zh): `scorer.submittedTitle` "Submitted ✓ {{match}}" / "已提交 ✓ {{match}}"; `scorer.adminOnlyNow` "Only an admin can change it now." / "现在只有管理员可以修改。"; `scorer.nextMatch` "Next match" / "下一场比赛"; `scorer.backToMatches` "Back to matches" / "返回比赛列表"; `scorer.winner` "{{side}} wins" / "{{side}} 获胜"; `scorer.tieResult` "Tie" / "平局"; `scorer.resultLoading` "Loading the score…" / "正在加载分数…"; `scorer.combinedScore` "Score: {{score}}" / "得分：{{score}}". Remove `scorer.submitted` once unused.

- [ ] Step 1: Tests (fake timers): result lines "Red 1234A 5678B: 42", "Blue …: 50", "Blue wins"; equal scores → "Tie"; cooperative → "Score: 30", no winner; `result=null` → "Loading the score…" and no winner text; with `next`, after 3 s `onNext(next.id)` once; Stay here → no call after 3.5 s, then "Next match" calls `onNext`, "Back to matches" calls `onList`; "Next match" during the countdown calls `onNext` at once and not again at 3 s; without `next` → `onList` after 3 s unless Stay here.
- [ ] Step 2: Run: FAIL.
- [ ] Step 3: Implement.
- [ ] Step 4: Device tests PASS.
- [ ] Step 5: Commit.

### Task 6: Skills scoring: discard from the timer sheet, chip and Submit reason

**Files:**
- Modify: `frontend/apps/device/src/scorer/SkillsTimer.tsx` (extract `DiscardRun({ live })`: the button plus its confirm, today's markup and strings), `SkillsScoring.tsx`
- Test: `frontend/apps/device/tests/unit/skillsFlow.test.tsx`

**Interfaces:**
- Consumes: `SaveStatusChip`, `submitWaitReason` (Task 3).
- `SkillsSheet`'s timer overlay renders `<DiscardRun live={live} />` under the timer controls; `SkillsTimer` uses the same component. `SkillsSheet` and `SkillsReview` render `SaveStatusChip` under the strip / at the top and drop the offline alert (error alert stays); `SkillsReview` shows the Submit reason when its button is disabled for pending/offline/submitting (not for a refusal, which already explains itself).

- [ ] Step 1: Tests: on the scoring screen, open the timer strip → "Discard run" → confirm question → "Discard" calls `live.discard` and the flow returns to the team list as the timer screen's discard does; Cancel keeps the run; chip shows "All changes saved ✓"; review with pending shows "Waiting for changes to send…".
- [ ] Step 2: Run: FAIL.
- [ ] Step 3: Implement.
- [ ] Step 4: Device tests PASS.
- [ ] Step 5: Commit.

### Task 7: Field-tool styles

**Files:**
- Modify: `frontend/apps/device/src/styles/scoring.css` (and `device.css` for `:focus-visible`)
- Verify: screenshots at 1024×768, 820×1180, 390×844, light and dark

**Interfaces:**
- Consumes the DOM hooks from Tasks 1–5: `.scoring__column--red|blue`, `.scoring__column-head`, `.scoring__done-tag[data-done]`, `.choice` / `.choice:has(input:checked)`, `label[data-option]`, `.clock-bar`, `.clock-sheet`, `.save-status[data-state]`, `.submit-reason`, `.view-switch`, `.scorer-flow--red|blue`, `.saved-next__*`.

What to build (spec §1, §2, §4):
- Column head band: alliance colour background, white text (dark mode `#121216` on `#ff7070` / `#8aa8ff`), name and score on one line, done tag as a pill on the right; column body a 6–8% tint of the colour.
- `.scorer-flow--red|blue .teamwork-match__header`: a solid colour band under the top bar with the title.
- `.choice` as a 56px button: 2px border, `--text-lg` label, input `position:absolute; inset:0; opacity:0; margin:0; cursor:pointer` over the label (label `position:relative`); checked = filled (flags use `--color-danger`; toggles inside a red/blue column use that colour, else accent) with a `✓` (toggle) / `✕` (flag) glyph via `::before`; unchecked shows no glyph but a visible border.
- Radio group: `.scoresheet__radio` lays its `.choice` labels in one row of equal segments; `label[data-option=red|blue]` checked fills red/blue, `tie` fills neutral grey (`--color-border-strong` with `--color-text`).
- Counters: `.scoresheet__field` with a counter as a two-column grid (label column `minmax(8rem, 1fr)`, controls `auto`), value 28px.
- Flags row: team line, then two equal fixed-width flag buttons.
- Match strip: one compact row per item (label left, control right).
- `.clock-bar`: sticky top, ≤ 64px, time `--text-xl` bold tabular, phase muted, buttons on the right; `.clock-sheet` styled like `.skills-overlay` (reuse its rules).
- `.save-status`: small pill; `data-state=sending` warning colour, `offline` danger, `saved` success.
- `.scoring > .form-actions`: sticky bottom with solid `--color-bg-elevated` background and top border; `.submit-reason` muted, one line.
- `.view-switch`: three joined segments, 48px tall, pressed filled.
- `.saved-next`: headline success colour, result lines `--text-xl`, winner bold, countdown bar 6px accent draining (CSS animation over 3 s, `prefers-reduced-motion` → no animation, static bar), quiet admin line.
- `:focus-visible { outline: 3px solid var(--device-accent); outline-offset: 2px }` for buttons, inputs, and `.choice:has(input:focus-visible)`.
- Phone (< 720px): the alliance tabs take the alliance colour when selected.

- [ ] Step 1: Implement the CSS.
- [ ] Step 2: Run the device dev server against a demo backend; capture live scoring (Both, Red only), review, saved screen, skills scoring with the timer sheet open, at 1024×768, 820×1180 and 390×844, light and dark. Check: first scoring control top < 600px at 820×1180; every control ≥ 56px; no horizontal scroll at 390px; text on bands readable.
- [ ] Step 3: Run `"<impeccable skill dir>/scripts/impeccable" detect --json frontend/apps/device/src/scorer` and fix real findings.
- [ ] Step 4: Device and shared unit tests still PASS.
- [ ] Step 5: Commit.

### Task 8: End-to-end tests and docs

**Files:**
- Modify: `frontend/apps/admin/tests/e2e/scorerTeamwork.spec.ts`, `frontend/apps/admin/tests/e2e/scorerSkills.spec.ts`, `frontend/CLAUDE.md` (Scorer tablet paragraph)

- [ ] Step 1: Update "Stay here cancels the jump…" → "Stay here keeps the saved screen": after submit the result lines and winner show; Stay here; after 3.5 s still on the saved screen; "Next match" opens Q7's check teams. Add: the clock bar's Timer sheet starts a match (clock leaves the start time); the view switch mid-match (Both → Red only → Both, a value entered before switching is still there); at 820×1180 the first `+` counter button's bounding box top is under 600. In `scorerSkills.spec.ts`: discard from the scoring screen's timer sheet returns to the team list and the run is gone (API).
- [ ] Step 2: Run `cd frontend/apps/admin && npx playwright test scorerTeamwork scorerSkills liveScoring`: PASS.
- [ ] Step 3: Run the whole E2E suite once (`npm run test:e2e`): PASS.
- [ ] Step 4: Update `frontend/CLAUDE.md`'s Scorer tablet paragraph (clock bar, chip, view switch, saved screen behaviour, field-tool CSS under `.scorer`) and the Live scoring (shared) paragraph (new opt-in props).
- [ ] Step 5: Commit.
