# Violations Polish Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Fix the second critique's P1 findings and their P2s:
- the feedback bar: thin at rest, nothing under it, distinct states;
- the markers: four levels;
- the colours: alliance colours only for alliances;
- a fixed pad order, with New type as a quiet tile.

**Architecture:**
- **Shared code.** The changes sit mostly in the shared workspace (`frontend/packages/shared/src/violations/`), with its CSS repeated for the tablet (`apps/device/src/styles/scoring.css`, under `.scorer`) and the admin dialog (`apps/admin/src/styles/components.css`, under `.admin-violations`).
- **One backend change:** `TeamTotals.at_limit`.
- **The bar.** It keeps a fixed thin height that the content is padded by. The question is drawn taller, over the content, so nothing reflows.

**Tech Stack:**
- Python: FastAPI and SQLAlchemy, tested with pytest.
- Frontend: React 19 with TypeScript, tested with Vitest and React Testing Library.
- End to end: Playwright, using the installed Chrome.

**Spec:** `docs/superpowers/specs/2026-12-23-violations-polish-design.md` (read it: it is the authority; this plan argues from it).

## Global Constraints

- **No brand names.** Never name a real-world competition brand or product anywhere: code, comments, commits, docs or UI text.
- **Strings.** Every user-facing string goes through `t(...)`. A new key is added to the four locale files that already hold `violations.workspace.bar.addNote`: `apps/device/src/i18n/{en,zh}/device.json` and `apps/admin/src/i18n/{en,zh}/admin.json`. English and Chinese are both required.
- **Bar sizes.** The bar at rest is `--violations-bar-h: 3.75rem` in both layouts. The question is `--violations-question-h`: `8.5rem` in landscape and `10rem` in narrow.
- **Nothing moves under a finger.** The question opening, a message changing, a team switch and an inline form opening never move a type button that stays on screen.
- **Field TV.** It keeps its plain dot and card, unchanged (owner decision). `showCount` stays off there.
- **Admin page.** The admin page's own findings are out of scope. The admin dialog follows every workspace change, in step with the tablet.
- **Ports.** The demo servers on ports 8000, 5174 and 5175 are not touched. `refereeViolations.spec.ts` uses ports 8323, 5384 and 5385.
- **Staging.** Stage files by explicit path. Never stage `server/plugins/games/example-game/` or any `.impeccable/` folder.
- **Commits.** Commit messages end with `Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>`.
- **Test commands.**
  - Shared unit tests: `cd frontend/packages/shared && npx vitest run`.
  - Device unit tests: `cd frontend/apps/device && npx vitest run`.
  - Admin unit tests: `cd frontend/apps/admin && npx vitest run`.
  - Type-check: `npx tsc -b` in `apps/admin` and in `apps/device`.
  - Server tests: `cd server && .venv/bin/pytest -q`.
  - E2E: `cd frontend/apps/admin && npx playwright test <spec>`.

## Review Focus

1. **Long team names and messages.** A long team name or type label in a bar message must clamp to one line with an ellipsis and must not grow the thin bar. Pinned in Task 4: a test asserts the `title` attribute and the single-line class. Pinned in Task 7: an E2E check that the bar's height stays at most 64px with a 40-character type label.
2. **The question opening while a form is open.** A minor recorded from another device, or a question raised just before a form was opened, must not hide Save. The form replaces the pad and sits above the question height. Pinned in Task 7, E2E check 4: the form's Save is above the question bar while the question is open, at 1024×768.
3. **A type archived while the pad is open.** The fixed order drops it and nothing else moves. This was already covered by `keepNewOrder`; Task 3 adds an `orderTypes` test with an archived type in the middle.
4. **"Add note for" after the other team's panel is gone.** For example, a match workspace whose team list changed. Tapping the button must not throw. If the team is not in the list it does nothing. Pinned in Task 4.
5. **Dark theme.** The neutral ink pad and selection must keep at least 4.5:1 text contrast in both themes. Pinned in Task 3: a unit test reads the two token pairs from the CSS files, and contrast is computed in Task 7's E2E check for the light theme.

---

### Task 1: `at_limit` on team totals

**Files:**
- Modify: `server/src/tournament_server/schemas/violation.py` (`TeamTotals`)
- Modify: `server/src/tournament_server/services/violations.py` (`team_totals`)
- Modify: `frontend/packages/shared/src/violations/types.ts` (`TeamTotals`, `MarkerSummary`)
- Modify: `frontend/packages/shared/src/violations/rules.ts`
- Modify: every place that builds a `MarkerSummary` from a `TeamSummary` (grep `MarkerSummary` and `markerCount` in `frontend/`)
- Test: `server/tests/test_violation_rules.py`, `server/tests/test_violations_api.py`, `frontend/packages/shared/tests/violationsRules.test.ts`

**Interfaces:**
- **Produces (server):** `TeamTotals.at_limit: bool`. It is true when any non-archived type's current minors (`violation_rules.count_since_major`) are at or above that type's threshold.
- **Produces (TypeScript):**
  - `TeamTotals.at_limit: boolean`.
  - `MarkerSummary` becomes `{ yellow_cards: number; majors: number; current_minors: number; at_limit: boolean }`.
  - `export function summaryAtLimit(summary: TeamSummary, types?: ...): boolean` in `rules.ts`. It is true when any `summary.minors[i].count >= summary.minors[i].threshold`; `MinorSummary.count` is already the current count.
  - `export function markerSummaryOf(summary: TeamSummary): MarkerSummary` in `rules.ts`. Every place that reduces a `TeamSummary` to a marker uses it.

- [ ] **Step 1: Write the failing tests.**
  - `test_violations_api.py::test_totals_carry_at_limit`. Set the threshold to 2 and record one minor: `at_limit` is false. Record a second: true. Record a major of that type: false again. Record a minor of a type that is then archived up to its threshold: false.
  - `violationsRules.test.ts`:
    - `summaryAtLimit`: false at 1/2, true at 2/2, true at 3/2.
    - `markerSummaryOf`: carries `majors` as the sum of `majors[].count`, `current_minors` as the sum of `minors[].count`, `yellow_cards`, and `at_limit`.
- [ ] **Step 2: Run the tests and see them fail.**
  - Run: `cd server && .venv/bin/pytest -q tests/test_violations_api.py -k at_limit`. Expected: FAIL (no `at_limit`).
  - Run: `cd frontend/packages/shared && npx vitest run tests/violationsRules.test.ts`. Expected: FAIL (`summaryAtLimit` is not exported).
- [ ] **Step 3: Implement.** `team_totals` loads `types_by_id(db)` once and skips archived types (`archived_at is not None`). Export the two helpers from `rules.ts` and from the package index. Replace the ad-hoc reductions with `markerSummaryOf`.
- [ ] **Step 4: Run the tests and see them pass.**
  - Run: `cd server && .venv/bin/pytest -q`. Expected: all pass.
  - Run: `cd frontend/packages/shared && npx vitest run`, then `npx tsc -b` in `apps/admin` and in `apps/device`. Expected: all pass.
- [ ] **Step 5: Commit.** `git commit -m "Violations: team totals say whether any type is at its limit"` (with the attribution line).

### Task 2: Markers at four levels, and the check-teams row

**Files:**
- Modify: `frontend/packages/shared/src/violations/ViolationMarker.tsx`
- Modify: `frontend/apps/device/src/scorer/CheckTeams.tsx` and `frontend/apps/device/src/scorer/MatchList.tsx` (only if needed to pass the new summary)
- Modify: `frontend/apps/device/src/styles/scoring.css` and `frontend/apps/admin/src/styles/components.css` (marker pill styles)
- Modify: the 4 locale files
- Test: `frontend/packages/shared/tests/violations.test.tsx`, `frontend/apps/device/src/scorer/__tests__/` (the existing CheckTeams and MatchList tests)

**Interfaces:**
- **Consumes:** `MarkerSummary.at_limit` (Task 1).
- **Produces:**
  - `export type MarkerLevel = "none" | "some" | "atLimit" | "major" | "card"`.
  - `export function markerLevel(s: MarkerSummary): MarkerLevel` in `rules.ts`. The order is card, then major, then atLimit, then some (when `markerCount > 0`), then none.
  - `ViolationMarker` keeps its props. With `showCount` it renders `span.violation-marker.violation-marker--<level>`:
    - `some`: dot and count;
    - `atLimit`: ⚠ and count;
    - `major`: "M" and the majors count, then "·" and the count when there are minors;
    - `card`: the card glyph and the count (when the count is more than 0).
  - Without `showCount` the TV's output is unchanged: the same classes and DOM as today.
- **New strings** (English; also add Chinese):
  - `violations.marker.atLimit.one` = "1 violation, one from a major"
  - `violations.marker.atLimit.many` = "{{n}} violations, one from a major"
  - `violations.marker.major.one` = "1 major, {{n}} violations"
  - `violations.marker.major.many` = "{{majors}} majors, {{n}} violations"
  - `violations.marker.cardCount` = "Yellow card, {{n}} violations"

- [ ] **Step 1: Write the failing tests** in `violations.test.tsx`.
  - `markerLevel` for each level, including card over major and major over atLimit.
  - With `showCount`, each level has its class and accessible name. Examples: `{current_minors:2, majors:0, at_limit:true}` → name "2 violations, one from a major"; `{yellow_cards:1, majors:1, current_minors:1}` → "Yellow card, 2 violations".
  - Without `showCount`, the DOM is the same as before (snapshot one dot and one card).
- [ ] **Step 2: Run the tests and see them fail.**
  - Run: `cd frontend/packages/shared && npx vitest run tests/violations.test.tsx`.
  - Expected: FAIL.
- [ ] **Step 3: Implement the component and the styles.**
  - Pill colours on the tablet (`.scorer .violation-marker--…`):
    - `some`: amber outline (`--color-warning` border and text, `--color-warning-bg` fill), as the current pill;
    - `atLimit`: solid `--color-warning` fill with white text;
    - `major`: `--color-danger` outline and text on the surface;
    - `card`: the card glyph in yellow, then the count in text colour.
  - The admin gets the same rules under `.admin-violations` and on its Teams list.
  - Check teams:
    - The marker button gets `min-height: 44px`, a visible 1px border and padding.
    - The team-name column gets `min-width: 8rem`. Below 900px the No-show and Field fail buttons wrap under the name as one group (`flex-wrap`).
    - Names use `overflow-wrap: normal; word-break: normal`.
- [ ] **Step 4: Run the tests and see them pass.**
  - Run the shared and device vitest suites, and `npx tsc -b` in both apps.
  - Expected: all pass.
- [ ] **Step 5: Commit.** `git commit -m "Violations markers: a team one call from a major, a major and a card each look different"`.

### Task 3: Fixed pad order, the New type tile, neutral colours

**Files:**
- Modify: `frontend/packages/shared/src/violations/rules.ts`, `useViolationTypes.ts`, `TypePad.tsx`, `TeamPanel.tsx` (secondary row)
- Modify: `frontend/apps/device/src/styles/scoring.css`, `frontend/apps/device/src/styles/device.css` (tokens), `frontend/apps/admin/src/styles/components.css`
- Test: `frontend/packages/shared/tests/violationsRules.test.ts`, `frontend/packages/shared/tests/violationsPanel.test.tsx`, `frontend/apps/device/src/styles/__tests__/violationsTokens.test.ts` (new)

**Interfaces:**
- **Produces:**
  - `export function orderTypes(types: ViolationType[]): ViolationType[]`: active types by ascending `id`. It replaces `orderTypesByUseCount`, which is deleted along with its uses. `keepNewOrder` is unchanged.
  - `TypePad` gets `onNewType?: () => void`. When it is given, a last grid item `button.violations-type.violations-type--new` reads "+ New type" (`violations.pad.newType`). It is half height, has a dashed outline and has no count.
  - The secondary row's order is Major…, Yellow card…, a spacer `span.violations-secondary__gap`, then Note. The New type secondary button is removed. Each button gets a class: Major… `violations-secondary__btn--danger`, Yellow card… `--warning`, Note none.
- **Tokens.** Add `--violations-ink` and `--violations-ink-text` to each theme in `device.css` and the admin theme in `components.css`:
  - light: `#1f2328` on `#ffffff`;
  - dark: `#e6e8eb` on `#15181c`.
- **Over the limit.** In `TypePad`, when `count > threshold` the count line reads `violations.pad.countOver` ("{{count}} (limit {{threshold}})") in place of `violations.pad.count`. This is spec F16.
- **New strings:**
  - `violations.pad.newType` = "+ New type"
  - `violations.pad.countOver` = "{{count}} (limit {{threshold}})"

- [ ] **Step 1: Write the failing tests.**
  - `orderTypes`: types with ids 3, 1 and 2 and use counts 9, 0 and 5 come out 1, 2, 3. An archived type with id 2 is dropped.
  - `violationsPanel.test.tsx`:
    - The last pad button is "+ New type" and opens the New type form.
    - The secondary row has no "New type".
    - The secondary row's buttons are in the order Major…, Yellow card…, Note.
    - A type at 4 with threshold 2 reads "4 (limit 2)".
  - `violationsTokens.test.ts`: read both CSS files as text, parse the `--violations-ink` / `--violations-ink-text` pairs per theme, and assert a WCAG contrast of at least 4.5.
- [ ] **Step 2: Run the tests and see them fail.**
  - Run: the shared vitest suite and `cd frontend/apps/device && npx vitest run src/styles`.
  - Expected: FAIL.
- [ ] **Step 3: Implement.**
  - `.violations-type` (not `--warn`, not `--major`) uses `background: var(--violations-ink); color: var(--violations-ink-text)`.
  - The selected team row gets `outline: 3px solid var(--violations-ink); outline-offset: -3px` and a raised surface. Its alliance `border-left` colour is unchanged.
  - The narrow panel's left rule and pointer use `--violations-ink`.
  - No device accent (blue) or admin accent (brown or orange) appears in any `.violations-*` rule. Verify with `grep -n "accent" frontend/apps/device/src/styles/scoring.css | grep violations`, which should print nothing, and the same grep for `components.css`.
- [ ] **Step 4: Run the tests and see them pass.**
  - Run the shared, device and admin vitest suites, and `npx tsc -b` in both apps.
  - Expected: all pass.
- [ ] **Step 5: Commit.** `git commit -m "Violations pad: fixed type order, New type as a quiet tile, neutral ink instead of the accent"`.

### Task 4: Feedback bar states, team naming, live regions and the leave dialog

**Files:**
- Modify: `frontend/packages/shared/src/violations/FeedbackBar.tsx`, `feedback.ts`, `ViolationsWorkspace.tsx` (bar wiring, hint, `LeaveDialog`), `TeamPanel.tsx` (reports its mode)
- Modify: the 4 locale files
- Test: `frontend/packages/shared/tests/violationsWorkspace.test.tsx`

**Interfaces:**
- **`BarMessage`.** The `recorded` message gains `teamId: number`, so `recorded` and `major` both carry `teamId`.
- **`FeedbackBar` props:**
  - It gains `selectedTeamId: number | null`.
  - `hint: string | null`: null renders an empty hint (landscape with nothing selected).
  - It gains `questionButtonsHidden: boolean`.
- **Live regions.** `FeedbackBar` renders one outer `div.violations-bar.violations-bar--<kind>` holding two regions:
  - `div.violations-bar__status[role=status]`, for hint, recorded, major and already;
  - `div.violations-bar__alert[role=alert]`, for question and error.

  The message renders into the matching region, and the other region stays empty. No element ever changes its role.
- **Message text.** Each message's text is in `span.violations-bar__text`, clamped to one line, with `title` set to the full text.
- **States:**
  - `recorded`: icon ✓.
  - `major`: icon ✓ and `span.violations-bar__tag` "Major" before the text.
  - `error`: icon ⚠ and class `violations-bar--error` (solid danger fill, from Task 5's CSS).
- **Naming the team.** When a message's `teamId !== selectedTeamId`, Undo reads "Undo for {{team}}" and Add note reads "Add note for {{team}}". Tapping "Add note for" calls `onAddNote(teamId)`. The workspace's existing `addNote` already selects the team and opens the form. If the team is not in the workspace's list, it does nothing.
- **Question buttons.** The order is Undo (class `violations-bar__btn--quiet`, first), then the spacer `span.violations-bar__gap`, then Keep as minor, then Make it a major (danger). When `questionButtonsHidden`, only the text shows.
- **Over the limit.** When `escalation.count > escalation.threshold`, the question's sub line starts with `violations.escalation.over` ("{{n}} over the limit."), where n = count − threshold.
- **Hint**, computed in the workspace:
  - a scorer (`!canRecord`): no bar at all (see Task 5);
  - nothing selected and not narrow: `null`;
  - nothing selected and narrow: `violations.workspace.hint.chooseTeam`;
  - selected, minor mode: `violations.workspace.hint.record`;
  - selected, major mode: `violations.workspace.hint.recordMajor` ("Tap a type to record a major for {{team}}.");
  - the inspection view open: `violations.workspace.hint.inspection` ("Inspection is read-only here.").

  `TeamPanel` reports its state with a new prop, `onViewChange(view: { mode: "minor" | "major"; inspection: boolean }): void`.
- **`LeaveDialog`.**
  - Gets `title: string`, rendered as `h2#violations-leave-title`. The dialog is `aria-labelledby` that title and `aria-describedby` the prompt.
  - Stay is rendered first, focused first, and styled `violations-btn violations-btn--safe`. Keep as minor and Make it a major follow it.
  - While the dialog is open the workspace passes `questionButtonsHidden` to the bar.
  - The title text is `violations.workspace.leave.title` ("Leave {{match}}?") for a match source and `violations.workspace.leave.titleTeams` ("Leave?") otherwise.
- **New strings:** `violations.workspace.bar.addNoteFor`, `violations.workspace.bar.undoFor`, `violations.workspace.bar.majorTag` ("Major"), `violations.workspace.hint.recordMajor`, `violations.workspace.hint.inspection`, `violations.escalation.over`, `violations.workspace.leave.title`, `violations.workspace.leave.titleTeams`.
- **Changed string.** `violations.workspace.bar.major` becomes "{{type}}, {{team}}." The tag says "Major".

- [ ] **Step 1: Write the failing tests** in `violationsWorkspace.test.tsx`, one test per rule:
  - **(a) Live regions.** The status region holds "Recorded …" and the alert region is empty. After an escalation the alert region holds the question and the status region is empty. Neither region's `role` attribute ever changes (keep the same DOM node and compare it).
  - **(b) Recording for another team.** Record for 102B, then select 104D. The bar shows "Add note for 102B". Tapping it selects 102B (`aria-pressed`) and opens the Note form.
  - **(c) Question button order.** The question's buttons in DOM order are Undo, Keep as minor, Make it a major.
  - **(d) Over the limit.** At count 4 with threshold 2 the sub line starts "2 over the limit."
  - **(e) Hint.** Landscape with nothing selected: the status region is empty. Major… mode: "Tap a type to record a major for 101A."
  - **(f) Leave dialog.** It has the heading "Leave Q1?". Stay is focused. The bar's question buttons are gone while the dialog is open.
  - **(g) Long message.** A 60-character type label leaves `title` holding the full message.
  - **(h) Missing team.** `onAddNote` for a team id not in the list does nothing and throws nothing.
- [ ] **Step 2: Run the tests and see them fail.**
  - Run: `cd frontend/packages/shared && npx vitest run tests/violationsWorkspace.test.tsx`.
  - Expected: FAIL.
- [ ] **Step 3: Implement.** Keep the existing reducer actions. Only add `teamId` to `recorded`, and pass it where `recorded` is shown in `TeamPanel`.
- [ ] **Step 4: Run the tests and see them pass.**
  - Run the shared, device and admin vitest suites, and `npx tsc -b` in both apps.
  - Expected: all pass.
- [ ] **Step 5: Commit.** `git commit -m "Violations bar: success, question and error look different, buttons name the team, two live regions, a titled leave dialog"`.

### Task 5: The thin bar, no bar for a scorer, content clear of the bar

**Files:**
- Modify: `frontend/packages/shared/src/violations/ViolationsWorkspace.tsx`, `TeamPanel.tsx`, `violationForms.tsx`
- Modify: `frontend/apps/device/src/styles/scoring.css`, `frontend/apps/admin/src/styles/components.css`
- Test: `frontend/packages/shared/tests/violationsPanel.test.tsx`, `frontend/packages/shared/tests/violationsWorkspace.test.tsx`

**Interfaces:**
- **CSS variables.** On both apps:
  - `--violations-bar-h: 3.75rem`;
  - `--violations-question-h: 8.5rem`, and `10rem` under `.violations-workspace--narrow`.
- **Bar heights.** `.violations-bar` has `height: var(--violations-bar-h)`, and `.violations-bar--question` has `height: var(--violations-question-h)`. Both stay anchored at the bottom. The workspace's `padding-bottom` stays `var(--violations-bar-h)` in every state.
- **States' CSS:**
  - `--recorded` and `--major`: neutral surface;
  - `--major .violations-bar__tag`: a small red-outline tag;
  - `--error`: solid `--color-danger` fill with white text;
  - `--question`: amber, as today.
- **A scorer.** The workspace with `canRecord === false` renders no `FeedbackBar` and adds `violations-workspace--readonly`, whose padding-bottom is 0.
- **Forms.** `TeamPanel` renders an open form (`yellow`, `note` or `newType`) in place of the `TypePad` element, inside `div.violations-panel__pad-slot`, the same wrapper the pad uses. The form's first field gets `autoFocus`. The form's buttons row comes first in the form, with Save and Cancel in a `violations-form__actions` row at the top right. Closing the form puts the pad back in the same slot.
- **Scrolling the pad into view.** `div.violations-panel__pad-slot` gets `scroll-margin-bottom: calc(var(--violations-question-h) + var(--space-3))`. The panel calls `slot.scrollIntoView({ block: "nearest", behavior: reduced ? "auto" : "smooth" })`:
  - when the selected team changes (after the panel has rendered);
  - when the workspace's question opens. The workspace calls the panel's new `revealPad()` on its `backRef` handle.

  `reduced` comes from `matchMedia("(prefers-reduced-motion: reduce)")`.
- **The keyboard.** Where `window.visualViewport` exists, an open form listens for its `resize` event and calls `scrollIntoView({ block: "nearest" })` on the focused element and on the Save button.

- [ ] **Step 1: Write the failing tests.**
  - `violationsPanel.test.tsx`:
    - Opening Yellow card… removes the type pad from the DOM and the form takes its slot.
    - Cancel brings the pad back.
    - The form's first field has focus.
    - The New type tile opens the New type form in the slot.
  - `violationsWorkspace.test.tsx`:
    - A scorer's workspace has no element with class `violations-bar`.
    - Selecting a team calls `scrollIntoView` on `.violations-panel__pad-slot` (stub `Element.prototype.scrollIntoView` with `vi.fn()`).
- [ ] **Step 2: Run the tests and see them fail.**
  - Run: the shared vitest suite.
  - Expected: FAIL.
- [ ] **Step 3: Implement** the component changes and both CSS files' bar, state and readonly rules.
- [ ] **Step 4: Run the tests and see them pass.**
  - Run the shared, device and admin vitest suites, and `npx tsc -b` in both apps.
  - Expected: all pass.
- [ ] **Step 5: Commit.** `git commit -m "Violations: a one-line bar, the question drawn over the content, forms in place of the pad, the pad scrolled clear of the bar"`.

### Task 6: Compact rows, panel header and inspection header

**Files:**
- Modify: `frontend/packages/shared/src/violations/TeamRows.tsx`, `TeamPanel.tsx`, `InspectionReadOnly.tsx`
- Modify: `frontend/apps/device/src/styles/scoring.css`, `frontend/apps/admin/src/styles/components.css`
- Test: `frontend/packages/shared/tests/violationsWorkspace.test.tsx`, `frontend/packages/shared/tests/violationsPanel.test.tsx`

**Interfaces:**
- **Match rows.** A match row keeps `span.violations-team-row__title`. Its chips and note go in one `span.violations-team-row__line`: the chips, then `span.violations-team-row__note` with "· " and the note text. The note truncates with an ellipsis, and an empty line holds a non-breaking space.
  - The row's CSS targets about 72px: one title line and one detail line, with vertical padding of `--space-2`.
  - Match rows keep the per-type chips; they already show the per-type warning. The marker pill is for the Teams… rows (Task 2).
- **Panel header.** The panel's `p.violations-panel__latest-note` renders only when the team has a latest note. The panel is keyed by team, so this changes no position after a tap.
- **Inspection view.** One header row, `div.violations-inspection-view__header`, holds a back button reading "← {{team}}" (existing back label), then `violations.inspection.headerStatus` ("Inspection: {{status}}"). The repeated title and team line in `InspectionReadOnly` are removed when `compactHeader` is passed. `InspectionReadOnly` gets `compactHeader?: boolean`, and the panel passes true.
- **New string:** `violations.inspection.headerStatus`.

- [ ] **Step 1: Write the failing tests.**
  - A match row renders exactly one `.violations-team-row__line`, containing the chips and the note.
  - A team without a note renders no `.violations-panel__latest-note`.
  - The inspection view shows the team number once and "Inspection: Partial".
- [ ] **Step 2: Run the tests and see them fail.**
  - Run: the shared vitest suite.
  - Expected: FAIL.
- [ ] **Step 3: Implement.**
- [ ] **Step 4: Run the tests and see them pass.**
  - Run the shared, device and admin vitest suites, and `npx tsc -b` in both apps.
  - Expected: all pass.
- [ ] **Step 5: Commit.** `git commit -m "Violations: one detail line per team row, no blank note line, a one-line inspection header"`.

### Task 7: End-to-end coverage and docs

**Files:**
- Modify: `frontend/apps/admin/tests/e2e/refereeViolations.spec.ts`
- Modify: `frontend/CLAUDE.md` ("Violations on the tablet" and "Violations page and dialogs" paragraphs)
- Modify: any existing E2E assertion that relied on the old behaviour. Examples: the old secondary-row "New type", the pad order by use count, the bar's `role` attribute, the "Major recorded:" wording, and the bar on the scorer view. Run the spec first to find them.

**Interfaces:**
- **Consumes:** everything above.

- [ ] **Step 1: Write the failing E2E tests** in `refereeViolations.spec.ts`. Use the existing `referee` and `scorer` pages and the `call` helper. The tablets are 1024×768 unless a test sets 768×1024.
  1. **The thin bar.** With a hint showing, the bar's height is at most 64px at 1024×768 and at 768×1024.
  2. **The question moves nothing.** Measure every pad button's box, record minors up to the question, and measure again: every box is equal to within 1px.
  3. **The last team in portrait.** At 768×1024, select the last team row; every pad button's bottom is at most the bar's top.
  4. **Save above the bar.** At 1024×768, open Yellow card…; its Save button's bottom is at most the bar's top. With the question open as well, Save's bottom is at most the question bar's top.
  5. **Success and error look different.** "Major" (after Make it a major) and "Not saved" (by routing the record request to abort, as the spec's existing failed-save test does) have different computed `background-color`.
  6. **Another team's note.** After a major for one team and a switch to another, the button "Add note for <first team>" selects the first team.
  7. **Markers.** With a type's threshold set to 2 and two minors for 101A, Q1's match-list row shows `.violation-marker--atLimit` for 101A. After Make it a major it shows `.violation-marker--major`. Check teams shows the same.
  8. **Fixed order.** The pad's button labels are in the same order in Q1 and in a second match after recording which would have reordered them by use.
  9. **No bar for the scorer.** The scorer's workspace has no `.violations-bar`.
  10. **Names at 768px.** At 768×1024 on check teams, no team-name element's text is split inside a word. Check that each name's `getClientRects()` line count is at most its number of words.
  11. **Long label.** A type with a 40-character label recorded: the bar's height is still at most 64px.
  12. **Contrast.** The type button's computed text and background colours have a contrast of at least 4.5 (compute it in the page).
- [ ] **Step 2: Run the spec and see the new tests fail** against the pre-Task code.
  - Run: `cd frontend/apps/admin && npx playwright test tests/e2e/refereeViolations.spec.ts`.
  - For this run, check out the base commit's frontend sources with `git checkout <BASE> -- frontend/packages/shared/src/violations frontend/apps/device/src frontend/apps/admin/src`. Afterwards, restore them with `git checkout HEAD -- frontend/packages/shared/src/violations frontend/apps/device/src frontend/apps/admin/src`. BASE is the commit before Task 1.
  - Expected: the new tests FAIL there and PASS on HEAD. Record both results.
- [ ] **Step 3: Fix any existing assertion** that the intended changes broke.
- [ ] **Step 4: Run the full E2E suite once.**
  - Run: `cd frontend/apps/admin && npx playwright test` (log to a file, read the tail).
  - Expected: all pass.
  - Then run the server pytest suite, the three vitest suites and `npx tsc -b` in both apps. Expected: all pass.
- [ ] **Step 5: Update `frontend/CLAUDE.md`.** It must describe:
  - the thin bar and the question drawn over the content;
  - no bar for a scorer;
  - forms in place of the pad;
  - `orderTypes`;
  - the New type tile;
  - marker levels and `at_limit`;
  - the neutral ink tokens.
  - Also add the new E2E checks to the `refereeViolations.spec.ts` sentence.
- [ ] **Step 6: Commit.** `git commit -m "Violations polish: end-to-end checks and docs"`.
