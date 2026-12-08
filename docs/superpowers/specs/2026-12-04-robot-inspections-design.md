# Robot inspections

Status: design, for owner approval (2026-12-04).

## Why

Every robot is inspected against the game's rules before it plays. That happens at the start of every session, and again whenever a robot is changed. Today the system knows who is checked in but nothing about inspection. The organiser tracks it on paper. Referees at the field can't see who has passed, and skills runs can't be held back for robots that haven't.

This slice records each team's inspection for each session, puts a checklist on an inspector's tablet, shows the result wherever it decides whether a team may play, and stops a team that hasn't passed from running skills.

## Goals

1. A checklist for each event. It starts from the game plugin's own list when the plugin has one, and the organiser can customise it or turn inspection off.
2. One inspection per team per session, belonging to the team's check-in for that session, with four statuses: **Not started**, **Partial**, **Passed** and **Field fail**.
3. A new **Inspector** device role whose tablet opens straight to the team list and the checklist. The admin can inspect from the admin app with the same screen.
4. A history of every change: what the status became, who saved it (which tablet, or the admin), when, and the reason for a Field fail.
5. Referees can mark a Passed team **Field fail** from the field tablet and clear it again.
6. The status is visible on the field TV before each match, on the field tablet's check-teams screen, in the admin Check-In tab, on the Today tab, at the front desk (read only) and on the `checkin_status` TV screen.
7. Skills is a hard block: a team that isn't Passed doesn't appear in the skills team lists, and the server refuses to start its run.

## Non-goals

- Showing inspector notes in the referee app. The notes are stored and shown to inspectors and the admin. The referee view comes later.
- Pass / fail / not-applicable answers per item, per-item notes, student initials, inspector names, autosave. Each item is one check box.
- Several robots per team.
- Printing inspection sheets.
- A versioned, frozen copy of the checklist per inspection (approach 3 below).

## Anti-goals (failure even if it "works")

- Blocking or penalising a team in teamwork matches automatically. A team that hasn't passed can't put a robot on the field, but it is **not a no-show** and nothing about its score changes. The system only makes the status visible.
- Losing a team's Passed status because the organiser edited the checklist mid-event.
- Any real-world competition or product name in the built-in lists, sample plugins or anywhere else in the repo.
- With inspection Off: any column, mark, count or block appearing anywhere.

## Approaches considered

1. **Columns on the check-in row** (status, ticks, notes, last saved by, last saved at). Smallest build. Each save overwrites the last, so "Passed 9:10 → Field fail 11:02 → cleared 11:20" shows only its last step.
2. **An inspection record per team per session, plus a history row for every change.** The record holds the current state. The history answers who did what and when.
3. **Option 2, plus checklist versions.** Every edit makes a new version, and each inspection points at the version it used. This is exact, but the owner already ruled that edits keep statuses, so versions would rarely matter.

**Chosen: option 2** (owner, 2026-12-04).

## Behaviour (owner decisions)

### The checklist

- A game plugin may provide a checklist: an ordered list of items, each a short sentence. Different games have different lists. A list is the same for every robot playing that game, and it changes when the game changes (every season).
- Event setup offers three choices:
  - **Game's checklist** (the default when the plugin has one).
  - **Customise:** starts as a copy of the game's list. The organiser can delete, reword, reorder and add items. **Reset to the game's list** throws the copy away.
  - **Off.**
- If the game has no list, the choices are **Customise** (starting empty) and **Off**, and Off is the default.
- A customised list can be **downloaded as a file** and **imported** into another event.
- Editing the list mid-event keeps every status. New items arrive unticked on every team, and a Passed team stays Passed. Removed items disappear from everyone's ticks.

### Statuses

| Status | Meaning |
|---|---|
| Not started | Nothing saved yet, or the inspection was cancelled. |
| Partial | Saved with at least one item ticked, but not completed. |
| Passed | Every item ticked and **Complete** pressed. |
| Field fail | Was Passed, then failed at the field. It shows that the team had passed. |

### The inspector's screen

- **The team list:** the active session's checked-in teams, each showing its status. The server enforces that only checked-in teams can be inspected.
- **The checklist:** the team's number and name, the status and who last saved it, one check box per item, **Check all** at the bottom, then one **Notes** field.
- **The three actions:**
  - **Cancel:** asks first, then clears the ticks and the notes and sets Not started.
  - **Partial:** saves the ticks and notes and returns to the team list. The team has gone to fix something.
  - **Complete:** only enabled when every item is ticked. Sets Passed and returns to the team list.
- **Re-inspecting a Passed (or Field fail) team** opens the checklist with its saved ticks, which means everything is ticked unless items were added since. **Partial** or **Cancel** move the team down. **Complete** passes it again.
- Every save records which tablet (or the admin) saved it, and when.

### At the field

- On the field tablet's **check-teams** screen (scorer and referee devices), each team shows its inspection status when it isn't Passed.
  - A Passed team has a **Field fail** button. Pressing it asks for a short reason, which is required. The reason is added to the team's notes and the history.
  - A Field fail team has a **Clear field fail** button, which returns it to Passed. Referees can clear a Field fail themselves.
- The admin can set and clear a Field fail from the Check-In tab.
- An inspector clears a Field fail by re-inspecting.
- The **field TV's pre-match screen** shows each team's status beside its number.

### Skills

- A team that isn't Passed is left out of the skills team lists on the tablet and in Skills Control.
- The block applies **only when a team is picked onto a field**: the server refuses to create a skills run for it (409, "This team hasn't passed inspection."). (Owner, 2026-12-04.)
- A run that already exists can still be timed and submitted, even if the team drops below Passed mid-run (a Field fail, a checklist edit).
- The admin's hand entry and editing of attempts is not blocked. It stays the override for corrections and paper scoresheets.

### Visibility

- **Admin Check-In tab:** an Inspection column with each team's status. It has actions to inspect, set a Field fail, clear a Field fail, and view the history.
- **Today tab:** the Inspection card (currently a placeholder) shows **Passed N / checked in**, plus Partial, Not started and Field fail counts, and links to inspecting.
- **Front desk:** the same column, read only.
- **TV `checkin_status` screen:** the inspection totals and marks from the TV readability design §9.

## Data

The schema still has one baseline migration that is edited in place before release (as the earlier slices did). The new parts go into it.

- **`Event.inspection_mode`**: `"game" | "custom" | "off"`. When an event is created or its game plugin is changed, it is set to `"game"` if the plugin has a checklist, otherwise `"off"`.
  - A game plugin change clears a customised list. The change's dry-run preview reports it as `would_reset.inspection_checklist` (true when the mode is `custom` or a customised list is stored), and the admin's confirm dialog says so.
- **`Event.inspection_items`**: JSON, the customised list `[{"key": str, "text": str}]`, used when the mode is `custom`.
  - Copying the game's list keeps the game's keys.
  - Items the organiser adds or imports get fresh keys: short random strings, unique within the list.
  - Rewording an item keeps its key, so ticks survive rewording and reordering.
- **`InspectionRecord`**: `id, session_id, team_id` (unique together), `status` (`not_started | partial | passed | field_fail`), `checked_keys` (JSON list), `notes` (text), `updated_at`, `updated_by` (device name, or "Admin").
  - A team with no record reads as Not started.
  - The record is kept if the team is later unchecked; it just stops being listed.
- **`InspectionChange`** (the history): `id, record_id, action` (`partial | complete | cancel | field_fail | clear_field_fail`), `status_after`, `actor` (device name or "Admin"), `reason` (Field fail only), `at`.
- **The effective checklist** is the plugin's list (mode `game`) or `inspection_items` (mode `custom`). With mode `off`, there is no checklist.
  - Ticks are stored by key. A key no longer in the effective list is ignored when counting and dropped on the next save.
- Every mutation also goes through the existing audit log.

## Plugin interface

- New **optional** game-plugin function: `inspection_checklist() -> list[{"key": str, "text": str}]`.
  - It is optional so existing third-party plugins keep loading. The loader doesn't require it. A plugin without it has no game list.
  - This differs from `skills_types`, which every plugin must define.
- **`tm test-plugin`**: when the function is present, check that it returns a list of objects with a non-empty, unique `key` (letters, numbers, `-`, `_`) and a non-empty `text`, and no other fields. An empty list is allowed and means no game list.
- The bundled `sample_cooperative` plugin ships a short generic list of about six items: size, weight, no sharp edges, parts from the allowed kit, team number shown, and the robot starts within the starting area.
- The design docs for the plugin interface are updated (core spec, `server/CLAUDE.md`).

## Server

### Roles

- Add `"inspector"` to `ROLES` and `PAIRABLE_ROLES`.
- Inspector is a pairable device role only. It gets no password login, which matches how the field tablets work.

### Endpoints

All paths are under the existing routers' conventions.

**Checklist setup:**
- `GET /api/event/inspection` returns `{mode, game_items | null, items}`, where `items` is the effective list. It is readable by every signed-in role.
- `PUT /api/event/inspection` takes `{mode, items?}`. Admin only. It validates non-empty texts, unique keys, and assigns keys to new items.
  - Setting `game` when the plugin has no list → 422.
  - Switching to `custom` with no `items` copies the game's list.

**Reading inspections:**
- `GET /api/sessions/{id}/inspections` returns one row per checked-in team: `{team_id, status, checked_count, item_count, updated_at, updated_by}`, plus totals.
  - Notes and ticks are not in this list. Displays and the front desk use it.
- `GET /api/sessions/{id}/inspections/{team_id}` returns the full record: ticks, notes and history.
  - Readable by inspector, admin, scorer, referee and front desk.

**Inspector actions:**
- `PUT /api/sessions/{id}/inspections/{team_id}` takes `{action: "partial" | "complete" | "cancel", checked_keys, notes}`. Inspector and admin.
  - It is refused when inspection is off (409), when the team isn't checked in for the session (409), or when `complete` arrives without every item ticked (422).
  - `partial` with nothing ticked and empty notes leaves the team Not started, and no history row is written. *(builder's call, confirm)*

**Field actions:**
- `POST /api/sessions/{id}/inspections/{team_id}/field-fail` takes `{reason}`. Scorer, referee and admin, from Passed only (409 otherwise).
  - It appends `"Field fail: <reason>"` as a new line of the notes. If that would take the notes past the 2000 characters a save may send, the oldest notes are trimmed so the newest text and the whole field-fail line stay.
- `POST /api/sessions/{id}/inspections/{team_id}/clear-field-fail`. Scorer, referee and admin, from Field fail only. Sets Passed.

**Skills:** run creation (`_create_run` in `services/skills_runs.py`) refuses a team that isn't Passed while inspection is on. The check does **not** go into `skills.attempt_refusal`, because that one also guards submitting a run and the admin's manual attempts, and neither of those is blocked. The skills team data the tablet and Skills Control read leaves those teams out.

### Real time

- Every change broadcasts `inspection_changed` `{session_id, team_id}` to the session.
- A checklist or mode change broadcasts `inspection_checklist_changed` to all.
- Clients refetch on these events, as they do for `participation_changed`.

### Conflicts

- Last save wins. Every save is in the history, and the checklist screen shows who last saved and when, so two inspectors on one team can see it.
- Saves are not queued offline. A save that fails shows the existing offline message and keeps the screen as it was, so the inspector can try again.

## Clients

### Shared (`frontend/packages/shared`)

- The **checklist component** (items, Check all, notes, the three actions and the Cancel confirm) lives here, so the inspector tablet and the admin app use the same screen.
- Also here: the **status badge** (text plus mark) and the query hooks.

### Device app

- **Inspector shell:** `App.tsx` routes `role === "inspector"` to a new `InspectorApp`.
  - With no active session, it waits, as the scorer shell does.
  - Otherwise it shows the team list: search by number, the status on each row, Not started and Partial teams first. Tapping a team opens the checklist.
  - It keeps the scorer shell's top bar and gear menu (device name and role).
- **Check-teams screen:** a status badge on each team that isn't Passed, plus the Field fail / Clear field fail buttons described above. The reason prompt is a small dialog with a required text field.
- **Skills team list:** teams that aren't Passed are not listed.
- **Field TV pre-match (`FieldDisplay`, TV readability §2):**
  - In each `TeamBand`, a team that isn't Passed gets its status beside its number: an amber "Partial", a grey "Not inspected", or a red "Field fail".
  - Passed teams show nothing extra, so a problem stands out. *(my call)*
- **`checkin_status` screen:**
  - It adds the totals **Inspected N / checked in**, **Partial N**, **Not started N** and the marks from §9: an amber half circle for Partial and a green shield with a tick for Passed (a different shape from the round "Checked in" tick).
  - **Field fail** gets a red circle with a cross and a red tint, and a **Field fail N** total that only appears when N > 0. *(my call; §9 left it open)*
  - With inspection off, the screen stays check-in only.

### Admin app

- **Event setup → Inspection section:**
  - The mode choice, and the list editor for Customise: reword in place, delete, move up/down, add.
  - **Reset to the game's list.**
  - **Download** (a JSON file: `{"kind": "inspection-checklist", "version": 1, "items": [{"text": …}]}`).
  - **Import**, which replaces the custom list after a confirm and sets the mode to Customise.
- **Session → Inspection route** (`/sessions/:id/inspection`): the same team list and checklist as the tablet. The Today card and the Check-In column link here.
- **Check-In tab:**
  - An Inspection column with the badge.
  - A row menu: Inspect, Field fail (with a reason), Clear field fail, and History. History is a dialog listing the changes, newest first.
- **Today tab:** the Inspection card shows the totals.
- **Front desk check-in:** the badge column, read only.
- **Skills Control:** teams that aren't Passed are not listed.
- **Devices & displays:** Inspector is in the role list for pairing.

### Copy

Every new string goes into the en and zh locales of the admin and device apps.

## Tests

**pytest:**
- Mode defaults and switching, custom list validation, key assignment and reset.
- The record lifecycle through every action, and every refusal: not checked in, inspection off, incomplete Complete, Field fail from a status that isn't Passed, and clearing from a status that isn't Field fail.
- Role checks for every endpoint.
- The history rows written.
- Checklist edits keep statuses and drop stale keys.
- The skills-run refusal at creation only. A run created while Passed can still be submitted after a Field fail. The admin's manual attempt is accepted for a team that isn't Passed.
- The broadcasts.
- Conformance checks for `inspection_checklist`: present and valid, present and malformed, absent.

**Vitest:** the checklist component (Check all, Complete enabled only when all are ticked, the Cancel confirm), badges, and the TV totals.

**Playwright E2E:**
- An inspector tablet passes a team (Partial, then Complete).
- The admin customises the checklist, downloads it and imports it.
- A field tablet sets a Field fail with a reason, the field TV shows it, and the referee clears it.
- A team that isn't Passed is missing from the skills lists, and a direct start is refused.
- The `checkin_status` screen shows the totals.
- With inspection off, nothing shows.
- An inspector save while offline shows the offline message and keeps the screen.

## Left to the builder

- Component and file names, query keys, and exact layout within the existing design language.
- The search and sort details of the team lists.
- Whether the history dialog paginates. One session's history is small.
