# Violations: polish after the second critique

Date: 2026-12-23. Status: draft, for the owner's review.
Builds on `2026-12-22-referee-violations-design.md` and
`2026-12-23-violations-record-flow-design.md`. Those specs still hold
wherever this one is silent.

## Why

The record-flow rework took the critique from 20/40 to 25/40. A minor is
three taps, nothing moves under a finger, and the escalation question
can't be lost. The second critique (snapshot
`frontend/packages/shared/.impeccable/critique/2026-12-23T22-51-11Z__src-violations.md`)
found what holds it back now:

- **The feedback bar is in the way.** It is 8.5rem tall (10rem in
  portrait) even when it shows a one-line hint, so it covers the last
  team row, the start of History, the inline forms' Save and, in
  portrait, the last team's type pad. On the scorer's read-only view it
  is a dead strip.
- **The bar misleads.** "Major recorded" (a success) is styled exactly
  like "Not saved" (an error). After a team switch, its "Add note" still
  writes to the previous team.
- **The markers don't answer the scorer's question.** A team one call
  from a major shows the same "●2" as any other team, and a team with a
  major looks like a team with one minor. That misses the earlier
  spec's goal that a team one call from a major stands out.
- **The accent colours collide with the alliance colours.** The type
  pad, selection tint and panel rule are device blue, including under a
  red team, where blue reads as "blue alliance".
- **The pad order changes between matches**, because it follows
  event-wide use counts, and "New type" sits on the live action row
  with the same weight as Major….

## Scope (the owner's choice)

The five P1 findings and the P2 findings in the same areas: the bar,
the markers, the colours, the pad order and New type. The admin page's
own findings (Entries table, Teams tab totals, the ⋯ menu, the delete
confirm) wait for a later pass. The owner keeps the field TV's single
dot as it is.

Findings covered: F1, F2, F3, F4, F5, F6, F7, F8, F9, F10, F11, F12,
F13, F14 (its hint and header), F16, F17, F19, F20, F34.

## Goals

1. Nothing the referee needs is ever under the bar. That covers the
   selected team's type pad, an open form's Save button, and the
   history row being tapped.
2. The bar is one line tall except while it asks the escalation
   question.
3. Success, warning and error each look different at a glance.
4. A marker says what to act on: nothing, some violations, one call
   from a major, or a major or card.
5. Red and blue mean the alliance and nothing else.
6. Each type button is in the same place in every match.
7. Everything the record-flow spec promised still holds. Nothing moves
   under a finger: the bar changing height never moves content.

## Non-goals

- The admin Violations page's table, Teams tab, ⋯ menu and delete
  confirm (F23 to F28, F35).
- History row redesign and a sticky left pane (F21, F22).
- The TV marker (F31), Undo confirmation (F18), back button styles
  (F15). These are P3s or out of this pass.
- A way for an admin to reorder types by hand.

## Anti-goals

- **Content that jumps when the bar changes.** The question appearing
  must not push the pad or rows.
- **A marker that needs a legend to read.** It must be readable at a
  glance, with words in its accessible name.
- **Losing a referee's ability to make up a type mid-match.** The
  original requirement stands, and New type only becomes quieter.

## Approaches

**The bar's height.**
1. **(Chosen) A thin bar at rest, with the question drawn taller over
   the content.** The content's bottom padding is always the thin
   height, so nothing reflows. While the question shows, the bar grows
   upward over the bottom of the content, and the selected panel is
   scrolled so its pad clears the tall height. Cost: the question
   covers some history while it is open, which is acceptable because
   the question is the thing to answer.
2. Keep a fixed tall bar and shrink its padding. This is cheaper but
   still spends about 100px on a hint. Rejected.
3. Put the bar inline under the pad. Then the question moves the
   history down, against the no-move rule. Rejected.

**Pad order.**
1. **(Chosen) Fixed order: game types in the order the game plugin
   declares them, then custom types oldest first.** Both come from
   type id order, since game types are created in declaration order.
   No server change.
2. An admin-set position, which needs a column, an API and admin UI.
   That is more than this pass needs. Parked.
3. Freeze the use-count order per session. It is still different
   between sessions. Rejected.

**Where New type goes.**
1. **(Chosen) A quiet "+ New type" tile at the end of the type pad**
   (dashed outline, half height, muted text). It is out of the
   penalties row but still one tap from a match.
2. Only in ⚙ › Teams… or the admin page. Rejected, because a referee
   could no longer make up a type during a match.

## Design

### Feedback bar (F1, F10, F11, F12, F17, F19, F20)

- **Heights.** At rest the bar is one line: `--violations-bar-h`
  becomes 3.75rem (60px) in both layouts. That covers the hint,
  "Recorded", "Major recorded", "Undone" and errors with Retry. The
  workspace's bottom padding stays `--violations-bar-h`.
- **The question.** The question uses `--violations-question-h`:
  8.5rem in landscape, 10rem in narrow (today's values). It is drawn
  upward over the content, so the content padding does not change and
  nothing moves.
  - When the question opens, the selected team's panel is scrolled, if
    needed, so the bottom of its type pad sits above the question. The
    scroll is instant under reduced motion and smooth otherwise.
  - A message longer than one line is clamped to one line with an
    ellipsis. Its full text is in the accessible name and a `title`.
- **The scorer's read-only view** has no bar at all and no bottom
  padding for one. Today its only messages are hints, and the
  "Current counts" heading already says what the view is.
- **Hint.** The bar shows no hint while the right pane shows its own
  "Tap a team…" placeholder (landscape with nothing selected).
  - Selecting a team changes the hint to the current action ("Tap a
    type to record a minor", or in Major… mode "Tap a type to record a
    major").
  - In the inspection view the hint is "Inspection is read-only here."
- **States, each with its own look:**
  - **hint:** muted text, no fill.
  - **recorded** (minor): neutral surface, ✓ icon, text colour.
  - **major recorded:** neutral surface, ✓ icon, and a short red
    "Major" tag before the type name. It is not a red fill.
  - **question:** amber fill and ⚠ (as today).
  - **error:** solid danger fill, white text and ⚠ icon, so it is the
    only red fill in the bar.
- **The team the message is about.**
  - A message about a team other than the selected one names it on the
    button: "Add note for 102B".
  - Tapping that button selects 102B, then opens its Note form.
  - Undo also names the team when it is not the selected one ("Undo
    for 102B").
- **Question buttons.** The order is [Undo] … gap … [Keep as minor]
  [Make it a major].
  - Undo is a text-style button at the left edge of the button group,
    separated by at least 2rem from Keep as minor.
  - Make it a major is the danger-styled primary.
  - In narrow layout the three stay on one line under the text, with
    Undo still at the left.
- **Leave dialog.**
  - While the leave question's dialog is open, the bar's own question
    buttons are hidden (the bar keeps its text), so the same question
    is not offered twice.
  - The dialog gets a title, "Leave Q1?" ("Leave?" for Teams…).
  - Stay is the default, focused first and styled as the safe
    secondary choice. The two answers keep their bar wording.
- **Live regions.** There are two persistent regions inside the bar:
  - a `role="status"` one for hint, recorded, major recorded and
    undone;
  - a `role="alert"` one for the question and errors.

  The message renders into the region that matches it, and the other
  stays empty. No element changes its role.

### Content clear of the bar (F2, F3)

- **Selecting a team** scrolls its panel, if needed, so the bottom of
  its type pad is above the bar. That scroll uses `scroll-margin-bottom`
  = bar height + `--space-3`, on a wrapper around the pad.
  - This is the one scroll allowed after a tap. It moves the page
    before the referee's next tap, not under it.
  - It doesn't apply in landscape when the pad is already visible.
- **Inline forms** (Yellow card…, Note, New type) open in place of the
  type pad, in the same box, with the pad hidden while one is open.
  - The form's first field takes focus.
  - Save and Cancel sit at the top right of the form, so they stay
    above the on-screen keyboard and the bar.
  - Where `visualViewport` reports a keyboard, the panel scrolls the
    focused field and Save into the visible part.
  - Closing the form brings the pad back in the same place.
- **Major… mode** keeps working on the pad as today.

### Rows and panel space (F13, F14)

- **Team rows.** The chip line and the note line become one line: the
  chips, then a muted "· note" excerpt that takes the rest and
  truncates.
  - An empty row reserves one line, not two.
  - The target is about 72px per row in landscape, so four rows plus a
    60px bar fit in 768px.
  - A row's height still never changes after a tap, because the line
    is always reserved.
- **Panel header.** The latest-note line under the panel heading is
  sized by its content when the team is selected. It is reserved only
  if the team has a note, so the header has no blank band.
- **Inspection view.** It has one header line, "← 103C · Inspection:
  Partial", in place of the heading, the back button and the repeated
  team line.

### Markers (F8, F9, F34)

- **Server change.** `TeamTotals` gets `at_limit: bool`: true when any
  type's current minors (since that type's latest major) are at or
  above its threshold.
  - For `TeamSummary` the client computes the same value from
    `minors[].count` and `threshold`.
  - `MarkerSummary` gains `at_limit`.
  - A pytest unit test covers `at_limit` at, under and over the
    threshold, and after a major resets the count.
- **Four levels, one component (`ViolationMarker`).** Every tablet
  surface uses the pill: match list, check teams, Teams… and the
  workspace rows.

  | Level | Shows | Accessible name |
  |---|---|---|
  | none | nothing | — |
  | some | amber-outline pill, dot and count | "2 violations" |
  | at limit | solid amber pill, ⚠ and count | "2 violations, one from a major" |
  | major or card | red-outline pill, "M" and majors count; the yellow card glyph instead when the team has a card, plus the count when there is one | "1 major, 2 violations" or "Yellow card, 2 violations" |

  - The most serious level wins: card, then major, then at limit, then
    some.
  - The count keeps meaning current minors plus majors, as today.
- **Field TV.** It keeps its plain dot and card (owner decision), and
  `showCount` stays off there.
- **Check teams.**
  - The marker becomes the same pill, as a button at least 44px tall
    with a visible border.
  - The team name column gets a minimum width of 8rem. At 768px the
    No-show and Field fail buttons wrap under the name as a group
    rather than squeezing it, so names wrap at word boundaries only.
- **Match list and Teams….** They show the yellow card glyph and the
  count when a team has both (F32 is fixed by the shared component, at
  no extra cost).

### Colours (F4, F7)

- **Type pad buttons** use a dark neutral fill (`--color-text` on
  `--color-surface-strong`, or the device's equivalent tokens) with
  white text. Active and pressed states darken.
  - The warning state stays amber.
  - Major… mode turns the pad's buttons red, as today.
- **Selection.**
  - The selected team row is marked with a neutral 3px ink outline and
    a slightly raised surface. The alliance edge stays the alliance
    colour.
  - The pointer and the panel's rule (narrow layout) are neutral ink,
    never alliance blue.
  - The admin dialog follows the same rule, with no accent orange on a
    blue group.
- **Secondary row.**
  - Penalties are grouped: Major… with a red outline, then Yellow
    card… with an amber outline.
  - After a gap comes Note with a plain outline.
  - New type leaves the row (see below).

### Pad order and New type (F5, F6)

- **Order.**
  - `orderTypesByUseCount` is replaced by `orderTypes`: active types
    by id.
  - `keepNewOrder` stays, so a type added while the workspace is open
    still goes last and nothing moves.
  - `use_count` stays in the API (the admin page may show it) but no
    longer orders the pad.
- **New type.** A "+ New type" tile ends the type pad.
  - It is half the height of a type button, with a dashed outline and
    muted text, and is not counted as a type.
  - It opens the New type form in place of the pad (as above).
  - It is hidden for a scorer, as the whole pad is.

### Admin dialog

The admin's workspace CSS (`.admin-violations` in `components.css`)
follows every change above in step:
- the thin bar at the dialog's bottom edge and the taller question over
  the content;
- neutral pad and selection;
- the new markers.

The dead band above the dialog's bar goes away with the thin bar.

## Owner decisions

- Fix the bar first. The scope is the P1s plus their P2s, with the
  admin page later.
- The field TV keeps one dot for any violation.

## Calls I made (check these)

1. **The thin bar is 60px, and the question keeps today's tall height
   drawn over the content.** Content may be covered while the question
   is open, but it never moves.
2. **The scorer's view has no bar at all.**
3. **Pad order is fixed by type id** (game declaration order, then
   custom types oldest first), not use count, and with no admin
   reordering.
4. **New type becomes a quiet tile at the end of the pad**, rather
   than leaving the tablet.
5. **A major shows as a red-outline "M" pill.** A team with a card
   shows the card and the count.
6. **Inline forms replace the pad while open**, rather than opening
   under it.
7. **Neutral dark ink for type buttons and selection**, in place of
   the device accent.
8. **`at_limit` is computed on the server for `TeamTotals`.** It is
   the one backend change.

## Testing

- **pytest:** `at_limit` on the event summary and the match summary
  (under, at, over, after a major). The integration test asserts the
  field in `GET /api/violations/summary`.
- **Vitest:**
  - `orderTypes`;
  - `ViolationMarker`'s four levels and accessible names;
  - FeedbackBar: the state classes, the two live regions, "Add note
    for 102B" selecting that team, and the question's button order;
  - forms replacing the pad;
  - the hint per state.
- **Playwright** (extend `refereeViolations.spec.ts`):
  - the bar's height at rest is at most 64px at 1024×768 and 768×1024;
  - the question opening moves no pad button (measured before and
    after, as the spec already does for taps);
  - in portrait, selecting the last team leaves its whole pad above
    the bar;
  - the Yellow card form's Save is above the bar at 1024×768;
  - "Major recorded" and "Not saved" have different backgrounds;
  - "Add note for <team>" after a switch;
  - a team at its limit shows the ⚠ marker in the match list and check
    teams, and a major shows "M";
  - pad order is the same in two matches after recording that would
    have reordered it before;
  - the scorer view has no bar;
  - check-teams names at 768×1024 don't break inside a word.
- The full E2E suite runs once at the end, because the marker and bar
  changes reach the admin dialog and the field TV specs.

## Left to the builder

- Exact token names for the neutral ink fill on the device and admin
  themes, and the dark-theme values.
- The pill's exact padding and the "M" glyph's weight, within the
  tablet's 44px target rule for tappable markers.
- How the panel measures its pad for the scroll (a ref and
  `scrollIntoView({block: "nearest"})` with scroll margin, or a manual
  calculation).
- Chinese wording for the new strings, following the existing
  `violations.*` keys.
