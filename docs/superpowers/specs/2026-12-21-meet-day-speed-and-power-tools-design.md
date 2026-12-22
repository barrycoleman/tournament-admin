# Meet-day speed and power tools

Date: 2026-12-21. Status: approved by the owner 2026-12-21.

Sources: the 2026-10-22 admin critique (`.impeccable/critique/2026-10-22T02-22-30Z__frontend-apps-admin.md`,
items #6, #7, #9, #10, #11 and run-loop R1/R2). These are slices 4 ("meet-day speed") and
5 ("power tools") of the order the owner set after that critique.

## 1. Why

- **Meet-day speed.** The head-table operator runs every match from Match Control. Today
  each match takes mouse hunting, an out-of-order match takes Change → pick from a dropdown,
  "Back" from scoring drops the operator on the Matches tab instead of Match Control, and a
  score can be submitted while the clock is still running with no warning (the critique
  submitted at 0:55 left without noticing).
- **Power tools.** Organisers who run many events rebuild the same setup every time, and
  every page is several clicks deep. A command palette gives a keyboard jump to any team,
  match, page or common job; "start from a previous event" removes the repeat setup.

Success: an operator can run a full match loop (start → score → submit → back → start next)
without the mouse and without leaving Match Control's context; an organiser can create next
month's event from last month's in one dialog and land on a ready-to-check-in event with the
same fields, displays and tablets.

## 2. Goals, non-goals, anti-goals

Goals
- Match Control keyboard shortcuts, an Up-next list, referrer-aware Back, and a mid-clock
  submit warning on both the admin scoring page and the scorer tablets.
- A Ctrl-K / Cmd-K command palette on admin pages.
- "Copy setup from a previous event" when creating an event, with "Copy teams" and
  "Copy paired devices" options and a date shift for sessions.

Non-goals
- Team paste: **already built** (`teamCsv.ts` `expandPastedBlock`, wired in `TeamsRoute`
  through `onCellPaste`; it adds rows as needed). Only make sure it is discoverable (see §5.3).
- Named quick-start presets, exporting a template to a file, sharing templates between
  machines. (Possible later on top of §6's copy service.)
- Shortcuts outside Match Control (Skills Control, scoring forms).
- A palette for judge or front-desk users.
- A first-run wizard (rejected in the critique).

Anti-goals (a failure even if it "works")
- A shortcut firing while the operator types in an input, select, textarea, contenteditable
  or the palette, or while any modal/dialog is open.
- A destructive action from a single keystroke: End early always confirms, as it does now.
- Any match result, score, ranking, check-in, inspection record, finals data, audit history
  or login session of the old event appearing in the new one. The copy is an **allow-list**:
  a table not named in §6.3 is never copied, so tables added later can't leak.
- Colour-only distinctions in new UI (owner rule from the check-in TV work: every
  distinction also has a shape or text).

## 3. Approaches considered (event copy)

1. **Allow-list copy at create time — chosen.** On event creation the server opens the
   source file read-only and copies a named set of setup tables into the fresh file,
   remapping ids, optionally teams and devices, shifting dates. Safe by construction.
2. Copy the whole file, delete results. Less code at first, but a deny-list: every future
   table must remember to add itself, or old results leak. Rejected.
3. Export setup to a file, import it. Portable, but more to build and no gain for the
   owner's case. Can be layered on approach 1 later.

The meet-day and palette parts had one sensible way each (frontend-only on existing APIs,
except the small additions noted below).

## 4. Match Control (meet-day speed)

Files today: `frontend/apps/admin/src/routes/MatchControlRoute.tsx`,
`matchControl/useMatchControl.ts`, `routes/MatchScoringRoute.tsx`.

### 4.1 Keyboard shortcuts (owner-approved set)

| Key | Action |
|---|---|
| Space | Start the next match when none is running; otherwise Pause / Resume the running one. Also "Start driver" when the running match is waiting between periods. |
| E | End early (opens the existing confirm dialog). |
| S | Open the scoring page for the current match. |
| N | Toggle the Change-next picker (same as the button). |
| 1 / 2 / 3 / 4 | Audience screen: Match intro, In-match, Last scored match, Teamwork rankings. |
| ? | Show/hide the full shortcut legend. |

- Active only on the Match Control page, only when a session is active, and ignored when
  focus is in a text-entry control or the palette, or any modal is open, or a modifier
  (Ctrl/Alt/Meta) is held. Space must not also activate a focused button (prevent default
  when handled).
- A key whose button is disabled does nothing (no error toast).
- Each button shows its key as a small `<kbd>` hint; a one-line legend sits under the cards;
  `?` toggles the full list. Hints follow the UI language (labels translated; keys not).
- 1–4 act on the audience display group that Match Control already edits; if there is none,
  they do nothing. The other screens remain buttons only.

### 4.2 Up next

- Under the Next-match card: the next 3–5 unplayed, unstarted matches for the selected
  field set, in schedule order, after the one currently queued/next. Each row: label · field ·
  team numbers.
- Clicking a row (or focusing it and pressing Enter) queues it as the next match via the
  existing queue action (`actions.queue.mutate({ fieldSetId, matchId })`). The list updates
  live with the existing realtime data.
- The Change → pick dropdown stays for anything further down the list.
- Count: builder's call within 3–5 (5 suggested). Rows are buttons with full text, not
  colour-coded.

### 4.3 Start disabled reason

When Start is disabled because the last match's clock hasn't ended, show the reason in
text next to the button (critique R2). Copy is builder's call, e.g. "Waiting for Q6's clock
to end."

### 4.4 Referrer-aware Back

- Match Control's "Score" link (and the S shortcut, and palette match results) navigate to
  the scoring page carrying where they came from in router state
  (e.g. `state: { from: { pathname, label } }`).
- `MatchScoringRoute`'s back link uses that origin when present: "Back to Match Control"
  (or the origin's label); otherwise falls back to today's "Back to matches" →
  `/sessions/:id/matches`. A reload loses router state and falls back — acceptable.
- After a successful submit from a Match Control origin, stay on the saved view as now; the
  back link already points to Match Control.

### 4.5 Submit is blocked while the clock runs (admin and tablets)

- When the operator submits a teamwork match whose clock is still running (phase is a
  countdown or a running period — anything except `not_started` and `ended` — paused counts
  as running), Submit is blocked (owner decision 2026-12-22, replacing the earlier soft
  confirm). A notice appears: "The clock is still running (0:55). You can submit when the
  match ends." Its only button is Keep scoring, which closes it; focus goes there. There is
  no way to submit from the notice. Pressing Submit never stops the clock (the operator may
  have pressed it by accident), and the match phase, draft scores and server are untouched.
  The remaining time is the live remaining clock. Once the match ends (the clock runs out,
  or the operator ends it early), Submit works as before.
- Admin: on the scoring page's Submit. Tablets: on the scorer app's Submit (the review step
  in `frontend/apps/device/src/scorer/`), styled to the field-tool look (big touch targets).
- Saving a draft is never guarded; only the final submit.
- Skills runs are not covered (my call: an ended-early skills run is routine, and skills has
  its own End control).
- Corrections to an already-submitted match are not guarded (clock has ended by then).

## 5. Command palette (power tools)

### 5.1 Behaviour

- Ctrl-K (Cmd-K on macOS) toggles the palette from any admin page of the authenticated
  admin layout. Esc closes it; focus returns to where it was. A small search affordance in
  the header ("Search… Ctrl K") opens it too, so it's discoverable.
- Not shown to judge or front-desk roles (judge layout and front-desk routes don't mount it).
- One text box, a result list with arrow-key navigation and Enter to go, grouped by kind.
  Accessible as a combobox/listbox dialog. Translations through react-i18next.

### 5.2 What it finds

| Kind | Matches on | Goes to |
|---|---|---|
| Match | label (Q12, P3, SF1-1…) in the **active** session | that match's scoring page, with the referrer rule of §4.4 (back returns to the page the palette was opened from) |
| Team | number or name | the active session's Matches tab, filtered to that team |
| Page | every rail entry + every tab of the active session (e.g. "Rankings (Saturday Qualifier)") and "Season rankings" | that page |
| Action | fixed list: Pair a device, Generate schedule, Add teams, Make a session active, Switch event | the page and section where that job is done, focused; no action executes from the palette |

- No active session: match results are omitted and team results go to the Teams page.
- Matching: case-insensitive prefix/substring; exact match label or team number ranks first.
  Ranking details are the builder's call.
- Data comes from queries the admin app already caches (`["teams"]`, the active session's
  matches, sessions); the palette fetches what isn't cached when it opens.

### 5.3 Small additions it needs

- `SessionMatchesRoute`'s team filter becomes linkable: read and write `?team=` in the URL
  (it's local state today).
- Action targets need anchors/focus targets where missing (e.g. the pair form on Devices).
- Teams page: a one-line hint near the grid that a block can be pasted from a spreadsheet
  (the paste exists; nobody knows). Builder's call on wording/placement.

## 6. Start from a previous event (power tools)

### 6.1 Where and what the owner sees

Creating an event is two steps today: the picker's Create records the new file path and
restarts the server (`routers/picker.py` `create_tournament`), then `/events/new`
(`EventsNewRoute.tsx`) posts name + admin password to `POST /api/event`, which creates the
Event row, "Division 1" and the role credentials.

The copy options go on `/events/new`, since that is the dialog that initialises the fresh
file:

```
Create a new event
  Name            [Spring Regional 2027      ]
  Admin password  [••••••••                  ]
  Copy setup from [— nothing (blank event) — ▾]   ← event files in the picker's allowed folders
  (once a source is chosen)
  Admin password of that event [••••••••     ]   ← required; proves the owner may copy it
  New event starts on [2027-03-06]   (first session was 2026-11-07 → all dates move +119 days)
  Always copied: game, divisions, sessions, fields & field sets, display groups,
  sounds, inspection checklist, ranking/skills settings, award definitions,
  and the passwords of the other roles
  [ ] Copy teams              (team list only; no check-ins or results)
  [x] Copy paired devices     (tablets and TVs keep working, no re-pairing)
  [Create]
```

- Owner decisions: Copy teams **off** by default; Copy paired devices **on** by default;
  sessions are shifted to the new start date.
- The source list reuses the picker's allowed-directories config (`app.state.picker_config_path`,
  `list_tournament_files`), excluding the current file. A source that is damaged, from a
  newer schema version, or not a tournament file is refused with a plain message; an older
  schema is migrated **in a temporary copy**, never in place.
- The source is opened read-only; it is never modified.

### 6.2 API

`GET /api/event/copy-sources` (only while the event is uninitialised, same guard as
`POST /api/event`) lists `{ id, filename, event_name, start_date, modified_at }`. `id` is an
opaque 16-hex-char token (first 16 hex chars of sha256 of the resolved absolute path); no
response from these endpoints, error messages included, contains a full path.

`POST /api/event` gains an optional `copy_from`:
`{ source_id, admin_password, start_date, copy_teams: bool, copy_devices: bool }`.
`source_id` is resolved by re-running the same listing as copy-sources (allowed folders,
symlink rules, current file excluded), so only a listed file can be copied; an unknown id is
404 "That file isn't available to copy from." Before anything is copied, `admin_password` is
checked against the source's own admin credential; a wrong password, or a source with no
admin row, is 403 "That isn't the admin password for the event you're copying from." and the
new event is not created. Reason: both endpoints are unauthenticated until the event exists,
and a copy carries device tokens and the other roles' password hashes, so copying an old
event requires proving control of it. The new event's own admin password is still the typed
`password`. The whole create + copy is one transaction: it either fully succeeds or the file
stays uninitialised so the owner can retry. A `POST` without `copy_from` is unchanged.

### 6.2a Devices must not unpair while the new file is uninitialised (my call)

The picker's Create restarts the server onto the empty file **before** `/events/new` is
submitted. Today every device then signs in, gets 401 "no longer paired" from
`POST /api/auth/device` (no such token in the empty file), and the device app
(`useDeviceSession.ts`) clears its stored token and goes to pairing — so copied token
hashes would be useless. Fix: while no Event row exists, device sign-in (and any other
device-token path that would 401) answers **503 "event not set up yet"**, and the device
app treats it like "server unreachable": keep the token, show a waiting screen, retry.
Once the event is created, copied devices sign in normally; uncopied ones get 401 and
re-pair as usual. Tests: server unit/integration for the 503, device E2E for "keeps its
token through an uninitialised server, then signs in".

### 6.3 What is copied (allow-list)

Always:
- Event: game plugin name, inspection mode + items, device idle minutes. (Name and admin
  password come from the form.)
- Divisions.
- Event sounds.
- Ranking settings, skills settings.
- Award definitions (not winners, not finalisation).
- Role credentials for roles other than admin (hash + encrypted copy). Admin gets the typed
  password as today. The password-encryption key must be copied or the encrypted copies
  re-encrypted under the new key — builder's call.
- Sessions: label, timezone, live-score switches, qualification drops and skills attempts
  settings; `session_date` shifted. Not: active-session pointer, finalisation timestamps.
- Session playing windows, each `date` shifted by the same offset (times unchanged).
- **Not rounds** (owner decision): a session's round plan is stored only as its
  generated schedule (`schedule_generations` + matches), which depends on this event's
  checked-in teams. The organiser sets rounds in the planner per session as today.
- Field sets (name, division, purpose) and fields per session. Not: queued match, timeout
  deadline, any timer state.
- Display groups (kind, field set/field, name, division, screen, settings, rotation).

With "Copy paired devices":
- Devices (name, role, token hash, play-sounds; `paired_by` kept; disabled devices stay
  disabled; `last_seen_at` copied unchanged). Owner decision: copied tablets follow the
  normal idle rule, so on meet day they are idle until an admin enables them on Devices,
  exactly as when reopening an old event (TVs never go idle). Also copied: their display
  assignments and scorer bindings to
  fields. Copied tokens must keep working against the new file: the builder must confirm
  device auth needs nothing besides the token hash (e.g. no per-file signing key), and copy
  what else it needs if it does.

With "Copy teams":
- Teams (all roster fields, division). Not check-ins/participation, inspections,
  rankings, skills attempts, award winners.

Never: matches, alliances, score records and drafts, skills runs and set timers,
schedule generations, rankings, finals data, inspection records, participation, audit log,
auth sessions, signing keys for admin logins, backups.

### 6.4 Date shift

Offset = new start date − earliest source session date (if no source session has a date,
the earliest playing-window date; if neither, no shift and the start-date field is hidden).
Applied in whole days to every session date and playing-window date.

### 6.5 After creating

The admin lands where a new event lands today (checklist / orientation). With copied
devices, devices that waited through the switch (§6.2a) sign in to the new event; displays
resume their groups; tablets that have gone idle wait for Enable.

## 7. Open for the builder

- Up-next count (3–5), shortcut hint styling, copy wording.
- Palette ranking algorithm; whether to use a small dependency or hand-roll (prefer
  hand-rolled; the stack has no palette library).
- Exact transaction / id-remapping approach for the copy service; placing it in
  `services/` with its own unit tests.

## 8. Testing (per repo policy)

- **Backend (pytest unit + integration against a real temp-file SQLite):** copy service with
  each option combination; date shift (incl. no-date sources); allow-list guard test that
  fails when a new table exists that is neither in the copy list nor in an explicit
  "never copy" list (so adding a table forces a decision); refused sources (outside allowed
  dirs, symlink, damaged, newer schema); copied device token authenticates against the new
  file; source file unchanged byte-for-byte; role passwords work; `?team=` is frontend-only.
- **Playwright E2E:**
  - Match Control: full keyboard loop (Space start → S score → submit blocked mid-clock, End early, then submit
    → back lands on Match Control → Space starts next); shortcuts ignored while
    typing and while a dialog is open; End early still confirms; 1–4 switch the audience
    screen; Up-next click queues.
  - Scoring page: Back from Match Control vs from Matches; mid-clock block, Keep scoring keeps
    scoring, submit after clock ends has no confirm.
  - Tablet: mid-clock block on submit, no score saved, clock keeps running.
  - Palette: open with Ctrl-K and the header button, jump to match / team (filtered
    Matches tab) / page / action, Esc restores focus, absent for judge/front-desk.
  - New event from a previous one: with defaults (devices on, teams off), with teams,
    date shift visible in the sessions list, a paired TV/tablet keeps working.
