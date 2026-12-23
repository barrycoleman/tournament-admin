# Violations: a faster record flow

Status: for owner review, 2026-12-23 (builder check done).

Builds on `2026-12-22-referee-violations-design.md` (the data, rules, routes
and permissions stay as they are). The critique of 2026-12-23
(`frontend/packages/shared/.impeccable/critique/2026-12-23T18-11-38Z__src-violations.md`,
20/40) found the feature "clunky" for three reasons: buttons jump under the
finger after every tap, every team is a separate screen, and every control has
the same weight. This redesign fixes those and the other 22 findings.

## Why

A referee has about 30 seconds between matches, often a stylus, and glare on
the tablet. They need to record a call for a team and see the whole match
without hunting, and they must never record something they did not mean to.
Scorers glance at the same screen before a match to warn teams.

## Goals

1. Recording happens on the match view itself: the whole match stays visible
   while recording, and switching team is one tap.
2. Nothing moves under the finger. Feedback, the "make it a major?" question
   and errors appear in one fixed place.
3. The main action (tap a type to record a minor) is the most prominent thing
   on screen; everything else is visibly secondary.
4. The escalation question is never lost, and making a major is unmistakable.
5. The at-a-glance parts tell the truth: markers sit by their team, red and blue
   look red and blue, a team one call from a major stands out.
6. The field TV marker is actually visible.

## Non-goals

- No change to the rules: counting, thresholds, the 10-minute edit window,
  permissions, realtime events, event copy.
- No offline queue (unchanged: a failed save says so and offers Retry).
- No new display surfaces; the TV rule stays "any violation shows a dot, a
  yellow card shows the card" (owner, 2026-12-23).

## Anti-goals

- Recording a minor must not take more than the 3 taps it takes today
  (Violations, team, type).
- No control may move after a tap. A test measures it.
- No confirmation for a plain minor.

## Approaches

1. **Record on the match view, two panes in landscape (chosen, owner
   2026-12-23).** Teams on the left, the selected team's record panel on the
   right; on a narrow screen the panel opens under the selected team's row.
   One screen for the whole match, one tap to switch team.
2. **Keep separate screens, fix hierarchy and feedback only.** Cheapest, but
   leaves the screen change per team, which is a main cause of the clunkiness.
3. **Type buttons on every team row, no panel.** Fastest for one tap, but four
   teams times three or more types is a wall of buttons, and notes, history
   and inspection still need somewhere to go.

## Design

### Layout: landscape (1024px tablet, admin dialog)

```
┌─────────────────────────────────────────────────────────────────────────┐
│ ← Matches            Q1 · Field 1                                       │
├──────────────────────────────┬──────────────────────────────────────────┤
│ RED  101A Gearheads          │ 103C Torque Squad       Inspection: Partial ›
│▌     102B Circuit Breakers   │ Note: Coach asked about the line…       │
│                              │ ┌───────────────────┐ ┌───────────────┐ │
│ BLUE 103C Torque Squad   ◀── │ │ Crossing the line │ │ Pinning       │ │
│▌     ⚠ Crossing 2/3 · Note   │ │       2 / 3   ⚠   │ │     0 / 2     │ │
│      104D Byte Force         │ └───────────────────┘ └───────────────┘ │
│                              │  Major…   Yellow card…   New type   Note│
│                              │ History                                  │
│                              │  Q4 · 10:03 · Minor · Crossing the line  │
│                              │  Q1 · 09:24 · Minor · Crossing the line  │
├──────────────────────────────┴──────────────────────────────────────────┤
│ Tap a type to record a minor for 103C.                    (feedback bar)│
└─────────────────────────────────────────────────────────────────────────┘
```

- **Left pane: the match.** Alliance groups with a solid red or blue band and
  label (the same colours as check teams), one row per team. The whole row is
  the button that selects the team; the selected row is highlighted and has a
  pointer to the panel. A row shows: number and name; then only what is
  non-zero, as chips: current minor counts ("Crossing 2/3"), majors ("Major:
  Crossing", "×2" only when more than one), "Yellow card"; then the latest
  note clamped to one line. A chip at or over its threshold has a warning style
  and icon. Fixed grid: rows never change shape because a team has a note.
- **Right pane: the selected team.** Before a team is chosen it says "Tap a
  team to record" (referee) or "Tap a team to see its history" (scorer).
  - Header: number and name, and the inspection status as a link
    ("Inspection: Partial ›") that opens the inspection sheet inside this pane
    with "← 103C" to come back.
  - Latest note, one line, if any.
  - **Type pad (referee only):** large filled buttons (at least 64px tall,
    two or three per row), label on top and a big "2 / 3" count below. At or
    over threshold the button gets the warning style. After a major of that
    type it reads "0 / 3 · 1 major". Order is fixed while the view is open
    (as today).
  - **Secondary row (referee only):** Major…, Yellow card…, New type, Note —
    smaller outlined buttons, one row.
  - **History:** compact rows "Q4 · 10:03 · Minor · Crossing the line ·
    Referee 1" (match label, time only for today's entries, date added
    otherwise), notes in the same list marked "Note". Tapping a row the caller
    may change shows Edit and Delete for that row only.
- **Feedback bar:** a fixed strip at the bottom of the view, always the same
  height, never pushing content. It holds exactly one thing at a time, newest
  wins: the hint, "Recorded…" with Undo, the escalation question, "Major
  recorded…", or an error with Retry.
- **Header:** "← Matches" (or "← Saved" / "← Check teams", back to where the
  view was opened) at the top left. No separate Close inside the panel.

### Layout: portrait and narrow (768px tablet)

One column. The rows are the same; selecting a team opens its panel directly
under its row (the other rows stay as one line each); selecting another team
moves the panel. The feedback bar is fixed at the bottom as in landscape.

### Recording

- **Minor:** tap a type. Recorded at once; the bar says "Recorded Crossing the
  line for 103C. Undo" for 5 s. The count on the button and the row chip
  update immediately (optimistic), and roll back if the save fails.
- **Major:** tap "Major…": the type pad turns red, its caption says "Tap the
  type for a major", the secondary row becomes Cancel. Tap a type: a major is
  recorded (2 taps). It sends `escalated_from_count` with the type's current
  count when that count is at least 1, so both paths get the server's
  "Already made a major." guard; with a count of 0 it sends none. The bar shows the major confirmation with Undo and "Add
  note".
- **Yellow card:** tap "Yellow card…": a short inline form under the secondary
  row with the reason (focused, optional) and Save. The bar confirms.
- **New type:** a name field (focused), threshold (default 3), Save. The new
  type joins the end of the pad.
- **Note:** a text box (focused) and Save, inline under the secondary row.
- One write at a time (as today): buttons are disabled while one is in flight.

### Escalation

- When a minor brings a type to its threshold or past it, the bar shows the
  question, in a distinct style (stronger border and an icon, not the
  "Recorded" style): "3rd Crossing the line for 103C. Make it a major?
  [Make it a major] [Keep as minor]", with one line under it: "A major is for
  the head referee. It doesn't change scores."
- The question stays in the bar until it is answered or replaced by a newer
  message. It names the team, so it can stay while the referee selects another
  team. Leaving the view with the question unanswered (its back button, the
  admin dialog's Esc, backdrop or close, or the tablet's ⚙ menu changing field)
  asks "Crossing the line
  for 103C is at 3/3. Make it a major?" once more before leaving (Make it a
  major / Keep as minor / Stay).
- "Make it a major" records the major (as today, with `escalated_from_count`)
  and the bar shows, in the danger colour, "Major recorded: Crossing the line,
  103C." with Undo. The type button reads "0 / 3 · 1 major".
- "Keep as minor" closes the question. The type stays in the warning style
  while it is at or over its threshold, on the tablet and in the match row,
  so the state is visible to everyone; the question is not asked again on this
  tablet for that team, type and count. The memory lives in the app (module
  state) until a reload; a new count (another minor, or a major resetting it)
  asks again.
- A 409 (another referee already made it a major) closes the question and the
  bar says "Already made a major." (today's rule, now visible).

### Scorer tablet

The same two-pane view. The right pane has no type pad or secondary row: the
team's header with the inspection link, latest note, a summary of current
counts and the history. Warning-style chips are what a scorer warns teams
about.

### Match list and check teams

- The match list shows each team's marker beside its team number in the row,
  not in a separate button. The Violations button has a fixed width and keeps
  its count in its accessible name.
- Markers everywhere show the same current counts as the chips (minors since
  the last major, plus majors), not lifetime totals.
- Tapping a team's marker on check teams opens the violations view with that
  team selected (the view takes an initial team); back returns to check teams.
- The saved screen keeps a "Violations for Q1" button after its 3 s jump: the
  next screen (check teams for the next match, or the list) shows "Violations
  for Q1" for 2 minutes, so the "right after the match" entry isn't a race. It
  follows every submit and is kept in memory only (a reload drops it).

### "Teams…" (no match)

The same two panes: the left pane is a search box and the list of teams with
their markers; the right pane is the team panel with no match.

### Field TV

The dot and card get their own colours in the display theme (dark ring, amber
fill, readable on both red and blue bands). A Playwright check reads the
computed colours and the pixels where the marker is.

### Admin

- **Match dialog** (scoring page, Match Control): the same shared two-pane
  view at dialog width. Esc steps back one level (form, inspection view, then
  the dialog). Match Control gets a "V" shortcut for its Violations button.
- **Violations page:** three tabs: Entries, Teams (totals and notes),
  Types. Entries get a Match column and a Match filter; times show as
  "Q4 · 10:03". Row actions (Edit, Delete) move into a "⋯" menu per row; the
  team stays visible while a row is edited. A team in the Teams tab opens that
  team's panel in a dialog, so an admin can record outside a match (the server
  already accepts an admin with no match; entries show "Admin"). The search
  placeholder and the header badge get enough contrast (4.5:1).

### Loading

- The panel reads that team's entries (`GET /api/violations?team_id=`), that
  team's notes (`GET /api/teams/{id}/notes`, as today) and the types once; it
  no longer reads every violation in the event.
- Markers need current counts where there is no match (match list, check
  teams, Teams lists, TV): `GET /api/violations/summary` gains
  `current_minors` (per type, minors since the team's latest major of that
  type, summed). Markers show `current_minors + majors`; a yellow card shows
  the card. A team with any minor or major always has a non-zero number (a
  major resets only its own minors and counts itself), so "any violation shows
  a dot" holds.
- The type pad's "most used first" order needs event-wide use counts: the
  types list gains `use_count` (minors and majors of that type, event-wide).
- After a write the panel updates locally at once and refetches that team only.

### Errors and offline

A failed save shows in the bar: "Not saved: Crossing the line for 103C (no
connection)." with Retry, which resends the same entry. It clears on a
later successful save or on reconnect. While the socket is down, the tablet's
offline banner shows on this view too.

### Accessibility and language

- Every row button is named by team ("103C Torque Squad, Crossing 2 of 3,
  note"); alliance labels are headings; selecting a team moves focus to the
  panel heading; the bar is a live region (`status`, `alert` for errors and
  the question).
- Yellow card and warning states have text, not only colour or shape.
- All new strings in English and Chinese, including "That type is archived."
  (today English only).

## Owner decisions

- Rework the record flow first; cover all 25 critique findings; keep the TV
  rule as specced but make the marker visible (2026-12-23).

## Calls I made (check these)

- Two panes from 900px width up, one column below.
- The escalation question survives switching team and asks once more on
  leaving, rather than blocking Close.
- "Keep as minor" is remembered per tablet (in memory, not stored on the
  server); another tablet still sees the warning style but no question.
- Major in 2 taps through a "Major…" mode on the type pad, replacing today's
  dropdown form.
- "Violations for Q1" stays reachable for 2 minutes after a submit.
- Two server changes: `use_count` on the types list and `current_minors` on
  the totals summary.
- The admin entries table joins the match label from the session's matches on
  the client; no new server field.
- The "no control moves" test compares the type pad's and secondary row's
  boxes before and after each tap, including the warning state appearing,
  with a 1px tolerance.
- Admin can record outside a match from the Teams tab (today only tablets can,
  through "Teams…").

## Testing

- Unit tests for the shared view: selection, chip rules (hide zeros, warning
  at threshold, majors wording), the bar's one-message rule, the escalation
  question surviving a team switch, "Keep as minor" memory, optimistic update
  and rollback.
- Playwright on the tablet at 1024×768 and 768×1024: record a minor in 3 taps,
  a major in 2 more, the escalation path, a second team in one tap; measure
  that no type button moves after a tap; failed save then Retry; scorer view
  read-only; TV marker pixels visible; admin dialog and Esc; the Violations
  page tabs.
- Server tests for `use_count` and `current_minors`.

## Left to the builder

Exact spacing, the warning icon, the dialog width, and how the panel animates
open on narrow screens (respecting reduced motion).
