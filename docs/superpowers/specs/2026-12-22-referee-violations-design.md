# Referee violations and team notes

Status: for owner review, 2026-12-22 (builder check done).

## Why

Referees need to keep track of how teams behave across an event: small
infractions that pile up, official warnings, and notes about a robot or a
team. Today nothing in the app holds this; it lives on paper or in a
referee's head, and it isn't shared between fields or with the scorers who
talk to the teams before each match.

Referees have very little time, so recording must take a couple of taps,
and reviewing every team in a match must take one glance. Most entries are
made right after a match.

## Goals

1. Referees record violations against teams: minor, major, or a yellow card
   (an official warning). Minors of one type accumulate across the whole
   event.
2. When a team's minors of one type reach that type's threshold, the tablet
   asks the referee whether to make it a major. The referee decides.
3. Violation types can come from the game plugin, and a referee can add a new
   type on the spot by typing its name; it is selectable for everyone from then
   on.
4. Referees write free-text notes on teams.
5. One screen shows every team in a match with its violations, yellow cards
   and latest note. Referees use it to record; scorers use it read-only before
   a match, to warn teams and remind the referee.
6. From that screen a referee can open a team's inspection sheet (ticks,
   status, inspection comments) read-only.
7. Field TVs show a small indicator beside a team with violations. No other
   display shows anything.
8. Admins review and correct everything on one page.

## Non-goals

- Violations never change scores, rankings, finals eligibility or the per-team
  disqualified and no-show flags. Those stay on the score, set by whoever
  enters it. A major is a record for the head referee to act on, not an
  automatic penalty.
- No inspection photos now. The team view leaves room for them (the owner plans
  photos taken at inspection, visible to referees and maybe scorers).
- No printouts, no violation history on audience or pit displays.
- No offline queue for violations (see Offline).

## Anti-goals

- Recording must never take more than: open the match's violations screen,
  tap a team, tap a type. Anything that adds a required field, a confirmation
  for a plain minor, or a setup step before the first use fails the feature.
- A scorer must never be able to record or change a violation.

## Approaches

1. **A separate violations area (chosen).** Its own tables for types, entries
   and team notes; its own routes and realtime event; a match view on the
   tablets; an admin page; a field-TV indicator. Keeps violations apart from
   scoring, as the owner asked, and makes event-wide counting simple.
2. Violations as scoresheet items. Rejected: scores lock after submit while
   referees record afterwards, counts would be per match, and it mixes
   violations with disqualified and no-show, which the owner wants separate.
3. Tagged team notes. Rejected: loses counts, thresholds and the escalation
   prompt, which are the point.

## Owner decisions

- Levels: minor, major, yellow card (an official warning).
- A new type is just a name typed by the referee; it becomes selectable from
  then on.
- Escalation is prompted, never automatic, and counts over the whole event.
- Disqualified and no-show stay separate from violations.
- Field TVs show an indicator; no other display does.
- Referees and admins record. Scorers only view, mainly before a match.
- Referees can quickly open the team's inspection sheet with its comments.

## Design

### Data

**`violation_types`**: `id`, `label` (1-60 chars, unique case-insensitively
among active types), `threshold` (minors that prompt a major, 1-20, default
3), `source` (`game` or `custom`), `game_key` (the plugin's key, null for
custom), `archived_at` (null while in use), `created_by` (device name or
"Admin"), `created_at`.

**`violations`**: `id`, `team_id`, `level` (`minor`, `major`, `yellow_card`),
`type_id` (required for minor and major; optional for a yellow card, which may
carry just a reason in `note`), `match_id` (nullable: entries made from a team
view outside a match have none), `session_id` (the match's session, else the
active session, else null), `note` (optional, up to 500 chars), `recorded_by`
(device name or "Admin"), `recorded_by_device_id` (nullable),
`recorded_at`, `escalated_from_count` (for a major made from the prompt: how
many minors of that type the team had; null otherwise).

**`team_notes`**: `id`, `team_id`, `match_id` (nullable), `text` (1-1000
chars), `recorded_by`, `recorded_by_device_id`, `recorded_at`, `updated_at`.

All three go through the audit log as usual. Event copy (`event_copy.py`):
`violation_types` is copied (custom types carry over to the next event, with
`archived_at` kept); `violations` and `team_notes` are never copied.

### Game plugin types

A game plugin may define an optional `violation_types()` returning
`[{"key", "label", "threshold"?}]` (key `^[a-z0-9_]+$`, unique; label 1-60
chars; threshold 1-20). Like `inspection_checklist()` it is not required, and
conformance checks its shape only when present. When the event's game plugin
is chosen (and at startup, idempotently) each game type without a row gets
one with `source = game`. A game type is never deleted automatically; if the
plugin later stops listing it, it stays as it is.

### Escalation

The **count** for a team and type is the number of minors of that type
recorded after the team's most recent major of that type (all of them if
there is none), across the whole event.

When a referee records a minor and the new count is at least the type's
threshold, the response says `escalation: {type_id, count}` and the tablet
asks:

> 3rd Crossing for 1234A. Make it a major?  **[Make it a major]** **[Keep as minor]**

"Make it a major" records a major of that type for the same team and match
with `escalated_from_count = count`, which resets the count. "Keep as minor"
records nothing more; the next minor of that type asks again. The minors
themselves are never changed. An admin recording a minor gets the same
prompt.

Edge cases (designer's calls):
- Counts are always computed from the entries, never stored, so deleting a
  major makes the minors before it count again, and deleting a minor lowers the
  count.
- Two referees answering prompts for the same team and type at once: each
  "Make it a major" is sent with the count it was asked about, and the server
  refuses it (409 "Already made a major.") if a major of that type was
  recorded for the team after that minor; the tablet then refreshes.
- Undoing a minor (the toast) while its prompt is open closes the prompt.

### Who can do what

| | Admin | Referee device | Scorer device | Others |
|---|---|---|---|---|
| Read violations, notes, types | yes | yes | yes | no |
| Record violations and notes, add types | yes | yes | no | no |
| Edit or delete an entry | any | the device that recorded it, within 10 minutes | no | no |
| Rename, change threshold, archive a type | yes | no | no | no |

Display devices read only the per-team summary the field TV needs. Referees
and scorers must be paired devices (`require_paired_scoring_device`-style
refusal otherwise). "Others" are judges, front desk and inspectors.

### API (sketch; the builder fixes the exact shapes)

- `GET /api/violation-types` (active by default; `?include_archived=true`).
- `POST /api/violation-types {label, threshold?}` referee or admin. 409 for a
  duplicate active label, naming the existing type so the tablet can select it
  instead.
- `PATCH /api/violation-types/{id} {label?, threshold?, archived?}` admin.
  An archived type keeps its entries and counts; it just leaves the pick list.
- `GET /api/violations?team_id=&match_id=&session_id=&type_id=&level=`.
- `GET /api/matches/{id}/violations-summary`: every team in the match with
  minors grouped by type (count, threshold), majors by type, yellow cards,
  the latest note and the total count of notes. This is the one call the match
  view makes.
- `GET /api/violations/summary?team_ids=`: per-team counts for the scorer's
  markers and the field TV.
- `POST /api/violations {team_id, level, type_id?, match_id?, note?}` returns
  the entry plus `escalation` when it applies.
- `PATCH /api/violations/{id}`, `DELETE /api/violations/{id}` under the edit
  rule above.
- `GET/POST /api/teams/{id}/notes`, `PATCH/DELETE /api/team-notes/{id}` under
  the same rules.

Every write broadcasts `violations_changed {team_ids}` to admin, referee,
scorer and display sockets on the active-session channel.

### Referee tablet

The referee tablet runs the same app as the scorer (`TeamworkFlow`). Changes:

- **Match list and check teams:** a marker beside each team with anything on
  record: a yellow card glyph if it has one, otherwise a dot with the number
  of majors and minors. Tapping a team's marker, or a "Violations" button on
  the match row, opens the match view.
- **After submit:** the saved screen (`SavedNext`) gets a "Violations" button
  that opens the match view for the match just scored; opening it cancels the
  automatic jump to the next match, as "Stay here" does.
- **Match view** (one screen, every team in the match, by alliance):

  ```
  Q12 · Field 2                                        [Close]
  RED   1234A  🟨 Yellow card   Crossing 2/3   Major: Pinning   [+]
               Note: "arm loose last match" (2 notes)
        5678B  —                                                [+]
  BLUE  9012C  Holding 1/3                                      [+]
        3456D  —                                                [+]
  ```

  `[+]` (or tapping the team row) opens a sheet for that team:
  - the type list as large buttons (most-used for this event first), each
    showing the team's count against the threshold; tapping one records a minor
    straight away, with a 5-second "Undo" toast;
  - "Major…" and "Yellow card…" buttons, which ask for the type (optional
    for a yellow card) and an optional note;
  - "New type": one text field and Save; the new type is recorded as a minor
    for this team at once, since that's why it was created;
  - "Add note": a text field;
  - "Inspection": the team's inspection checklist read-only (status, ticks,
    comments, who and when) from the existing inspection routes;
  - the team's history: every entry and note, newest first, with Edit and
    Delete on the ones this tablet may still change.
- **Outside a match:** the ⚙ menu gets "Teams…", a searchable team list that
  opens the same team sheet (entries made there have no match).

### Scorer tablet

The same markers on the match list and check teams, and the same match view
and team sheet read-only: no `[+]`, no record buttons, history and inspection
visible.

### Field TV

`FieldDisplay` shows, beside each team on Next Match and In Match, a small
indicator: a yellow card glyph if the team has a yellow card, else a small
dot when it has any major or minor. Nothing on audience, pit or other screens.
It refetches on `violations_changed`.

### Admin app

- **Violations page** (Event group in the menu, route `/violations`): every
  entry, newest first, filterable by team (search), type, level and session;
  per-team totals; edit and delete any entry; the types list with rename,
  threshold and archive; team notes alongside.
- **Match scoring page and Match Control:** the same match view, with record
  rights, reachable from a "Violations" button.

### Offline

Recording sends one request. If it fails, the sheet keeps what was entered
and shows "Not saved. Try again." There is no background queue: a referee
records after the match and can retry, and a queue would risk duplicate
violations against a team. A tablet that is offline shows the last loaded
summary with the existing offline banner.

### Language

Every new string in en and zh. Type labels are what people typed (or what the
plugin gave) and are not translated.

## Testing

pytest for counting and escalation rules (pure functions), the type rules, the
permission table, the edit window, the plugin hook and conformance, event-copy
classification, and API tests on a real app. Vitest for the match view, team
sheet, markers and the TV indicator. Playwright: a referee records minors to
the prompt and makes a major, adds a new type that a second tablet then sees,
a scorer sees the markers and the read-only view, the field TV shows the
indicator, the admin page edits an entry, and the inspection sheet opens.

## Left to the builder

Exact response shapes, module names, the marker's glyphs and colours (within
the existing tablet look), the "most-used first" ordering details, and how
the admin page lays out types alongside entries.
