# Scorer tablet: field-tool redesign

Status: draft, 2026-12-02. Branch `scorer-field-tool` (to be created).
Source: the 2026-12-02 design critique of the scorer app
(`.impeccable/critique/2026-12-02T20-51-44Z__frontend-apps-device-src-scorer.md`,
25/40, three P1s), and the owner's answers the same day.

## Why

The scorer tablet's flow (field question, check teams, score, review with
teams, saved and next) works well. The scoring screen itself is the admin's
desk form: small native checkboxes and radio buttons, 16px labels, white
panels, no alliance colour. A volunteer standing at a noisy field, sometimes
with gloves, spends most of their time on that screen. On a portrait tablet
the clock, two status lines and the Match strip push the first score control
about 1,140px down. A few exits are dead ends or mislabelled. Nothing says
when a change has been saved, and the moment of success is a lockout warning
with no final score.

## Goals (the owner's five priority issues)

1. **Alliance colour.** Each live scoring column reads red or blue at a
   glance; a "Red only" or "Blue only" tablet looks red or blue from across
   the field.
2. **Big touch controls.** Every scoring control is at least 56px and
   reads as a button, not a form widget.
3. **No dead ends.** "Stay here" stays; a skills run can be discarded from
   its scoring screen; the scorer can change Both / Red only / Blue only
   while scoring.
4. **Scoring first.** On a portrait tablet the first scoring control is
   near the top; the clock is a slim bar.
5. **Visible status and a real finish.** The scorer always knows whether
   changes are saved and why Submit can't be pressed; the saved screen shows
   the final score.

## Non-goals

- The admin app's scoring page: it keeps its current look and behaviour.
  Every new look lives in the device app's `.scorer` styles; every shared
  component change is an opt-in prop the admin doesn't pass, or is
  invisible to the admin (a class name or data attribute it doesn't style).
- TV screens, the match list's structure, check teams, the field question.
- A new visual identity: this extends the device app's existing look (its
  tokens, system font, red `#c62f2f` / blue `#2a5bd7`, dark-mode values).
- The wider accessibility list from the critique (heading levels, match-list
  colour-only sides, faded done rows, zh plugin labels). Only what the new
  controls need is in scope (see 2).
- Game scoring layouts per game (the owner's separate later work).

## Owner decisions (2026-12-02)

- Tone: a **field tool**: bigger, bolder and alliance-tinted, not the
  admin's desk form.
- Scope: all five priority issues.
- No-show / DQ flags **stay on the scoring page**, restyled as toggle
  buttons (not moved to Check teams / Review).
- Saved screen: **"Stay here" really stays**. It cancels the countdown and
  keeps the final score on screen with "Next match" and "Back to matches".
  The automatic move to the next match stays, with a visible countdown.
- View switch: **yes**, a compact Both / Red / Blue switch in the scoring
  header; switching keeps everything already scored.
- Skills: **"Discard run" on the skills scoring screen**, asking first, like
  the timer screen's.
- Clock: **a slim sticky bar** (time, period and a "Timer ▾" button that
  opens the full controls); scoring starts right under it.

## Design

### 1. Alliance colour (scorer only)

- `LiveScoringView` adds `scoring__column--<station>` to each column
  (`red`, `blue`, else none; the cooperative shared sheet gets none). The
  admin has no rule for it.
- On the tablet a red or blue column gets a solid colour header band
  carrying the alliance name and the score, white text on the alliance
  colour, and a faint tint of that colour on the column body. Dark mode
  uses the existing dark tokens (`#ff7070`, `#8aa8ff`) with near-black text
  (`#121216`). Checked: white on `#c62f2f` 5.46:1, on `#2a5bd7` 5.87:1;
  `#121216` on `#ff7070` 6.94:1, on `#8aa8ff` 8.12:1.
- In a one-colour view (Red only / Blue only) the scoring header also
  carries the colour: a coloured band under the top bar with the alliance
  name and team numbers, so the tablet reads as that side from a distance.
- The autonomous winner's options are coloured: red, blue, and a neutral
  grey for tie (see 2).
- **Option labels translated.** `ScoresheetForm` takes an optional
  `optionLabel(field, option) => string`. `LiveScoringView` and
  `ScoreReview` pass one for the game's `autonomous.winner_field` that maps
  `red` / `blue` to `scoring.station.*` and `tie` to a new `scoring.tie`
  string (en "Tie", zh "平局"). Any other option, and any other field,
  shows as today. The admin also gets these labels (an improvement; nothing
  else changes there).
- Each radio label carries `data-option="<value>"` so the tablet CSS can
  colour red / blue / tie choices.

### 2. Big touch controls (scorer CSS, no markup change except data attributes)

The native inputs stay in the page (forms, tests and screen readers keep
working); the tablet CSS turns their labels into buttons:

- **Toggles and No-show / DQ flags**: each `.choice` becomes a 56px-high
  button with a 2px border and an 18–20px label. The input is stretched
  over the whole button at opacity 0, so a tap anywhere toggles it and
  Playwright / testing-library still find a checkbox. On: filled (flags use
  the danger colour, as the Check teams No-show button does; other toggles
  use the alliance colour inside a coloured column, else the accent), with a
  ✓ or ✕ glyph so the state never depends on colour alone.
- **Radio groups** (the autonomous winner and any other radio field): one
  row of equal segments, 56px high; the selected segment is filled.
- **Counters**: the label sits in a fixed label column with the − value +
  group aligned in a second column, so counters line up from row to row;
  buttons stay 56px; the value is 28px.
- **Flags row per team**: team number and name on one line, then the two
  flag buttons side by side at a fixed width, so red and blue columns match.
- **Focus**: the device CSS gets `:focus-visible` outlines (3px accent
  outline, 2px offset) for buttons and for a label whose hidden input has
  focus (`.choice:has(input:focus-visible)`).
- **Hierarchy**: "Score so far" moves into the column's colour band at the
  same size as the alliance name, not larger than the controls.

### 3. No dead ends

- **Saved screen** (`SavedNext`):
  - Headline "Submitted ✓" with the match label; under it the final score
    per alliance ("Red 1234A 5678B: 42") and the winner ("Blue wins" / "Tie"),
    read from the match's score rows (`useScores`), or a loading line until
    they arrive. Cooperative games show the one combined score.
  - "Only an admin can change it now." becomes a quiet second line.
  - With a next match on this field: "Up next on Field 2: Q4" and a
    countdown bar draining over the existing 3 s, with two buttons:
    "Stay here" and "Next match". **Stay here** cancels the countdown and
    stays on this screen; it then shows "Next match" and "Back to matches".
    **Next match** goes at once.
  - Without a next match (no field, or nothing left): no countdown; it
    stays on the saved screen with "Back to matches" (today it moves to the
    list after 3 s; *my call*: keep that move to the list for the no-field
    case so a roaming tablet isn't stuck, with the same countdown bar and a
    "Stay here").
  - The screen stays idle for the shell (a binding change may still
    replace it), as today.
- **Skills discard**: the skills scoring screen's timer overlay gets
  "Discard run", asking first with the same confirm and strings as the
  timer screen (`scoring.skills.discardHeading` / `discardNow`). Discarding
  returns to the team list exactly as the timer screen's discard does.
- **View switch**: on the teamwork scoring screen (not check teams, not
  review, not cooperative games, not a one-sided run), the header has a
  three-segment switch Both / Red / Blue (`scorer.view.*` strings, reusing
  Check teams' labels). It sets the same stored `scorer.view`, so Check
  teams and the next match follow it. The view state moves up from
  `LiveTeamwork` to `TeamworkScoring` so the header can own the switch.
  Switching keeps drafts; done marks are unchanged.

### 4. Scoring first (portrait layout)

- `LiveScoringView` takes `clock?: "full" | "bar"` (default `"full"`, the
  admin's). With `"bar"`, `ClockControls` is replaced by a sticky one-line
  `ClockBar`: time, period (or Paused), and "Timer ▾", which opens the full
  `ClockControls` in an overlay sheet (focus moves in, Escape or Close
  closes, focus returns), matching the skills timer strip. The bar's time
  uses the same `clockText` as today. A two-part match waiting for driver
  shows "Start driver" right on the bar (*my call*: the one clock action a
  scorer must find fast); everything else is in the sheet.
- The tablet passes `clock="bar"`.
- The done-state lines ("Red: scoring… / Blue done ✓") move into each
  column's header band as a small tag; the separate list goes. In Both view
  the tag shows only once some alliance is marked done (so "scoring…" never
  sits there forever on a single-tablet match). In a one-colour view the
  other alliances (no column on this tablet) keep a single short line under
  the header ("Blue: scoring…" / "Blue done ✓"). The review keeps today's
  one line per alliance.
- The Match strip becomes one compact row per item: label on the left,
  segments or toggle on the right, about 72px tall in all.
- The bottom action ("Review with teams →", and on review "Back to edit" /
  "Teams agree: Submit") is sticky at the bottom of the screen on the tablet
  with a solid background, so it is always one tap away.
- Phone width (under 720px): unchanged rules (alliances as tabs), with the
  new controls; tabs take the alliance colours.

### 5. Visible status

- `LiveScoringView` takes `saveStatus?: boolean`. When set, a chip next to
  the clock bar shows one of:
  - "All changes saved ✓" (nothing pending, online),
  - "Sending 2 changes…" (pending > 0, online),
  - "Offline: 2 changes waiting" / "Offline" (offline; this replaces the
    in-page offline banner on the tablet, which the shell's TopBar banner
    already covers for the device as a whole).
  The chip is `role="status"` and `aria-live="polite"`. Errors keep their
  existing `alert`.
- When Submit (or "Teams agree: Submit") is disabled, a one-line reason
  shows next to it: "Waiting for changes to send…", "Offline: changes will
  send when the connection is back", or "Submitting…".
- The tablet passes `saveStatus`; the admin doesn't.
- The skills scoring screen gets the same chip and Submit reason (the
  skills run state has the same `pending` / `offline` / `submitting`).

## Strings (en + zh)

New: `scoring.tie`, `scoring.saveStatus.saved`, `scoring.saveStatus.sending`
(with count), `scoring.saveStatus.offline`, `scoring.saveStatus.offlineWaiting`
(with count), `scoring.submitWait.sending`, `scoring.submitWait.offline`,
`scoring.clock.timerButton`, `scorer.submittedTitle`, `scorer.adminOnlyNow`,
`scorer.nextMatch`, `scorer.backToMatches`, `scorer.winner` (with side),
`scorer.tieResult`. Changed: `scorer.submitted` is split into the title and
the quiet line. Admin locales get the shared `scoring.*` additions too.

## Tests (what must be pinned)

- **Shared unit (Vitest)**: column station classes; `optionLabel` for the
  winner field only; `clock="bar"` renders the bar, opens and closes the
  sheet (focus and Escape), "Start driver" on the bar while awaiting driver;
  `saveStatus` chip states (saved, sending n, offline, offline waiting n);
  the Submit reason for each disabled cause; done tags in column headers,
  the Both-view rule; the admin default (`clock` omitted, no `saveStatus`)
  renders as before.
- **Device unit**: `SavedNext` shows the final scores and winner, the
  countdown, Stay here staying (no jump after 3 s, then Next match and Back
  to matches work), Next match going at once, the no-next-match case;
  `TeamworkScoring`'s view switch (changing it re-filters the columns, keeps
  drafts, persists `scorer.view`; hidden for cooperative and on check teams
  and review); skills scoring "Discard run" asks first and discards.
- **Playwright** (`scorerTeamwork.spec.ts`, `scorerSkills.spec.ts`): update
  the existing Stay-here case to the new behaviour; add a view switch mid
  match; a skills discard from the scoring screen; the clock bar's sheet
  starting a match; the toggles still operate by tap. A screenshot check at
  820×1180 that the first scoring control sits within the first viewport
  (its top under 600px).
- Colour-band contrast is fixed by the token pairs in 1 (all above 4.5:1);
  any new tint keeps text on it at 4.5:1 or more.

## Left to the builder

Component names and file split, exact spacing and tint strengths, the glyph
choice, and whether the clock sheet reuses the skills overlay styles.
