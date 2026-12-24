# Frontend instructions for Claude Code

## What this is

The tournament-admin project's frontends live here as an npm workspace:
`frontend/apps/<app>/` (one per UI surface — currently `admin` and
`device`, the app a paired tablet or TV runs) and
`frontend/packages/shared/` (auth/token handling, the API client,
real-time WebSocket hook, and i18n setup — written once, shared by every
app). Each app builds to static assets the Python server
(`server/`) serves directly — see `server/CLAUDE.md`'s "Serving the admin
UI" section for how that wiring works. The admin app is served at `/`,
the device app at `/device/` (its Vite `base`), and the server answers
`/pair` with a 307 to `/device/`, so a TV only types a short address.

Read `docs/superpowers/specs/2026-09-14-admin-ui-shell-design.md` and
`docs/superpowers/plans/2026-09-14-admin-ui-shell.md` before touching the
admin app's auth/token flow, its bootstrap routing, or `packages/shared`
— they document the reasoning behind several non-obvious decisions (see
below). Later UI specs (scorer/tablet, display) live in the same
`docs/superpowers/specs/` directory as they're written.

## Stack

TypeScript, React 19, Vite 5, React Router 6 (data routers), TanStack
Query 5, react-i18next (English + Chinese from day one — every
user-facing string goes through `useTranslation()`/`t(...)`, never a bare
string literal). Vitest + React Testing Library for unit/component
tests. Playwright for E2E tests.

The teams roster screen uses `react-data-grid` and `papaparse`, and both
have sharp edges worth knowing before touching that screen. A
`react-data-grid` column only becomes editable when it has an explicit
`renderEditCell` — `editable: true` on its own is inert in the version
this project uses, despite what the prop's name suggests (text columns
pass the library's own `renderTextEditor`). Its `width: "max-content"` is measured once, from whatever rows are
rendered then (often none), so the roster sizes its columns itself:
`src/gridColumnWidth.ts` works out each column's minimum and ideal width
from every row, and shares the grid's measured width
(`useContentWidth`) out, giving spare room only to columns with data.
`papaparse` does double duty:
it parses uploaded CSV files *and* the tab-delimited text a
spreadsheet paste puts on the clipboard, so there is one parser, not two.
And `react-data-grid` isn't testable under jsdom as-shipped:
`apps/admin/vitest.setup.ts` installs a `ResizeObserver` (jsdom has none,
and the grid virtualizes every row and column away without one), a
no-op `Element.prototype.scrollIntoView`, and a shim that rewrites the
CSS-nesting `&` selectors the grid uses into `:scope` (jsdom's selector
engine throws on them). Don't delete those shims to "clean up" the setup
file — the grid's component tests stop rendering anything without them.

## Workspace layout and setup

```
frontend/
  package.json          # workspace root (workspaces: apps/*, packages/*)
  apps/admin/            # the admin UI
  apps/device/           # the paired-device app (base /device/)
  packages/shared/       # framework code shared across apps
```

`npm install` from `frontend/` installs both packages. Per-package
commands (`dev`, `build`, `test`, `test:e2e`) are run from that package's
own directory, e.g. `cd frontend/apps/admin && npm run dev`.

**`packages/shared` has no build step.** Apps resolve it directly from
TypeScript source via a Vite `resolve.alias` (in each app's
`vite.config.ts`/`vitest.config.ts`) and a matching `tsconfig.json`
`paths` entry — never through `node_modules` package resolution, and
never through a bundled `dist/`. Do not add a bundler step to
`packages/shared`; if you add a new app that depends on it, copy the
alias/paths pattern from `apps/admin`'s configs rather than inventing a
build.

## Running the admin app locally

```bash
# Terminal 1 — backend
cd server && .venv/bin/python -m tournament_server.main
# Terminal 2 — frontend dev server (proxies /api and /ws to the backend)
cd frontend/apps/admin && npm run dev
```

The dev server's proxy target port is read from `VITE_BACKEND_PORT`
(default `8000`, matching the backend's own default) — see
`vite.config.ts`. `npm run build` produces `dist/`, which the backend
serves directly in production (no dev proxy needed there).

**A deployment needs both apps built.** The server serves
`apps/admin/dist/` and `apps/device/dist/` side by side; without the
device build, `/pair` redirects to `/device/`, which 404s. Run
`npm run build` from `frontend/` (the workspace script builds every app),
or `npm run build` in `apps/admin` and in `apps/device`.

To work on the device app too, start its dev server as well (Terminal 3:
`cd frontend/apps/device && npm run dev -- --port 5175`). The admin dev
server proxies `^/device/` and `^/pair/?$` (rewritten to `/device/`) to
it, on the port in `VITE_DEVICE_PORT` (default `5175`), so in
development, as in production, both apps share one origin and the
pairing QR link and `/pair` work from the admin dev URL. Keep the device
key anchored with its trailing slash: a plain `/device` prefix would also
catch the admin's own `/devices` page and hand it to the device server.

## Bootstrap ordering (why the router looks the way it does)

`POST /api/event` and `GET /api/event` are unauthenticated on the
backend — no role credentials exist until an event is created, so
there's no way to log in before then. The admin app's router therefore
checks "does an event exist yet?" *before* any token check (a root
loader that redirects to `/events/new` on a 404), never nested inside
the authenticated layout. If this read backwards to you, it's covered in
detail in the design spec's "Routing & guards" section — don't
"simplify" this back to a token-check-first design; it was tried and
breaks a fresh install completely (the user could never reach the one
screen that lets them create an event).

Ahead of even the event check comes the picker check: `router.tsx`'s
`isPickerMode()` calls `GET /api/picker/directories` and treats a 404 as
"not in picker mode" (that route only exists in the picker app the
backend builds when no tournament is resolved yet — see
`server/CLAUDE.md`'s "Tournament picker" section) and any successful
response as "still picking." Every loader that isn't the picker route
itself checks this first and redirects to `/picker` if true, so a
freshly-installed server with no tournament chosen at all lands on the
picker screen before either the event check or a token check ever runs.

`useRestartPoll` (`src/useRestartPoll.ts`) is what a picker action
(create/open/switch) waits on afterward — each of those endpoints
restarts the backend process (a real `os.execve`, not a reload the
frontend can just await), so the hook polls `GET /api/picker/directories`
every 500ms (15s timeout) until the *target* app state is reached, then
calls `onReady` (default: `window.location.reload()`). Which response is
"ready" depends on which direction the restart is going, via its second
argument (`RestartTarget`, default `"normal"`): create/open go from
picker mode into the normal app, so readiness is the route going back to
404 (`PickerRoute.tsx`'s default `useRestartPoll()` call); "Switch
Tournament" (`AppShell.tsx`) goes the other way, normal app back into
picker mode, so it passes `"picker"` and readiness is the route
responding successfully again instead. Reusing the `"normal"` (404)
condition for the switch direction is a real, easy-to-reintroduce bug,
not just a hypothetical one — the *old*, still-normal process already
404s that route before it even restarts, so waiting on a 404 there fires
`onReady` immediately, before the restart has actually happened, and the
UI reloads back into the stale still-normal app instead of the
newly-restarted picker one.

## Routes and role-gated nav

Beyond the bootstrap/auth screens above, the authenticated app
(`router.tsx`, under `AuthenticatedLayout`) is organized around sessions.
- `/` (`HomeRoute`): an admin with a missing game, no teams or no sessions
  sees the event setup checklist; otherwise it redirects to the landing
  session's Today tab (`pickLandingSession`). Any other role that reaches it
  sees only the event name. Front desk and judges are redirected earlier by
  `indexLoader`.
- Event routes: `/events/setup` (Event & game, which also holds the event
  name), `/teams` and `/teams/divisions` (`TeamsLayout`: Teams and Divisions
  as two tabs), `/devices` (Devices & displays, see **Devices & displays**
  below) and `/rankings` (Season rankings).
- Session routes: `/sessions` (the list, reached from "Manage sessions": create/edit,
  per-row Set active and Delete; Delete is disabled with a `title` explaining
  why when `SessionRead.has_scored_matches`, and otherwise asks for the
  session's name in `ConfirmDialog`), `/sessions/new` (`SessionNewRoute`: label
  and date, timezone defaulting to the browser's, then opens the new session's
  Setup tab) and `/sessions/:sessionId/{today,setup,checkin,inspection,schedule,matches,skills,rankings,finals,awards}`,
  the session tabs, all rendered through `SessionDetailLayout`'s tab-strip
  `Outlet` context (see the session-checkin and fields-schedule-ui specs).
  The layout's header carries a "Set as active session" button, shown only
  while the session is not active, which opens `MakeActiveDialog`.
  `SessionTodayRoute` has the check-in progress card, the inspection card
  (see **Inspections** below) and the readiness checklist, whose single primary button is the next
  step. `SessionSetupRoute` holds the session's label, date, timezone and
  live-score switches (`SessionSettingsForm`) above its fields and field sets.
  "Copy fields from" another session, in the empty fields state, uses
  `POST /api/sessions/{id}/copy-fields`.
- Other admin routes: `/match-control`, `/skills-control`, `/settings/roles`,
  `/backups`.
- Old addresses redirect (`routerRedirects.test.tsx`): `/displays` to
  `/devices`, `/divisions` to `/teams/divisions`, `/sessions/:id` to
  `/sessions/:id/today` and `/sessions/:id/fields` to `/sessions/:id/setup`.
- `/checkin` is a separate, non-nested route: the dedicated `front_desk`
  kiosk screen, scoped to `Event.active_session_id` rather than a session id
  in the URL.

`/device/` and `/pair` are not admin routes: they belong to the device app,
and the admin dev server proxies them to it.

**Orientation module** (`src/orientation/`): the logic that tells an admin where to go next.
- `sessionTime.ts`: pure rules for each session's span (first playing time start to last end; a session with no playing times spans its date in its timezone; one with no date is never offered), `pickLandingSession` (today's session in its own timezone, then the active one, then the next by date, then the most recent; with two on one date, the active one, then the one running now) and the banner's cutover point (halfway between the active session's span end and the next session's start).
- `readiness.ts`: `checkEventSetup` (game, teams, sessions) and the per-session readiness rows for the Today card (timezone, fields, playing times, teams checked in, schedule generated, session active, and an informational TV row), each green only when every division is ready, plus the next-step rule that picks the card's primary button.
- `useOrientationData.ts`: shared `["event"]`, `["sessions"]` and `["playingWindows", id]` queries and `browserZone()`.
- `useActiveSessionLiveUpdates.ts`: mounted once in `AppShell`; refetches the event and sessions on `active_session_changed`, including a `null` one (the active session was deleted), so the header pill falls back to "No active session" and Match Control and Skills Control leave the menu.
- `ActiveSessionBanner.tsx`: on every admin page from the cutover point until the end of the next session's span, offers "Make it active" or "Not yet". `snooze.ts` hides it for 15 minutes per browser and per session, with every `localStorage` access in try/catch (if storage throws, "Not yet" hides it for the page's life). `useNow.ts` supplies the clock.
- `MakeActiveDialog.tsx`: the one way to change the active session (banner, Today tab, session header, Schedule tab). It asks first when a match is running on the active session, and offers "Copy and make active" or "Make active without copying" when the target has no TV spots while the active session has some (with no spots on either side it is a plain confirm). Nothing changes the active session without this confirmation, and the TVs follow `event.active_session_id`, never the session being viewed.
- `NextStep.tsx`: the quiet "Next: ..." line shown after choosing the game, saving teams, adding the first field, generating a schedule and pairing a TV.
- `timezones.ts`: the timezone list for the Setup and New session forms.

The menu (`AppShell.tsx`, admin role) has three groups. Event: Event & game,
Teams & divisions, Devices & displays, Season rankings. Sessions: every session
by date (a session without a date last, and the active one marked with a live
dot), "+ New session" and "Manage sessions", with Match Control and Skills
Control nested under the active session only (Skills Control only while skills
are on). Settings: Role passwords, Backups and Switch tournament. The header
carries the event name, the active-session pill (linking to its Today tab, or
"No active session"), the 24-hour clock, the theme toggle and Log out. A
session's menu entry opens its Today tab and only changes what is viewed.

The Schedule tab is a live planner. `src/schedule/planDraft.ts` (rows,
change detection and `isDraftDirty`, what Apply sends — the first
new/changed/needs-rebuild row and every row after it — default cycle
times, and merging a server refresh into the draft), `playingWindows.ts`,
`timeline.ts`, `roundSummary.ts` and `readiness.ts` are pure and
unit-tested. `SessionScheduleRoute` loads session-wide data, shows
readiness blockers and the division tabs, and renders one `DivisionPlanner`
per division (keyed by division, so switching tabs resets its draft after
a discard prompt). It mounts the planner only once both the match format
and the playing windows have loaded, because `PlayingTimesPanel` seeds its
editor from the windows on first render. The readiness "Add playing
times" link is a same-page anchor that scrolls to and focuses
`#playing-times` itself, since client-side navigation wouldn't.
`DivisionPlanner` owns the draft (`usePlannerDraft`, dirty when a scheduled
row is edited or a new row is added, removed or edited relative to the
suggestions it started with), sends it as a dry run 400 ms after the last
edit (`usePlanPreview`, keyed by the request body), and renders
`PlayingTimesPanel` (with `PlanTimeline`), `RoundsTable`, `FitStatus` and
the Generate/Apply button, which stays disabled until the latest dry run
says the plan fits. `RoundsTable`'s cycle inputs (`CycleInputs`) keep the
text as typed and only re-sync from the row when `parseCycle` of that text
no longer equals it. Anything that changes playing times or clears a round
(`PlayingTimesPanel`, the extend action, `ClearRoundDialog`) invalidates
`["schedulePlan"]` too, because an identical request body would otherwise
reuse a stale answer. The extend action's PUT replaces every window, so it
first re-fetches the windows and, if they no longer match the ones the
overflow was checked against, sends nothing and re-checks instead (so it
never overwrites another admin's edit); "Use cycle time" and "Extend" are
disabled until the preview is settled. `useUnsavedChangesGuard` uses the data router's
`useBlocker` plus `beforeunload`. A single-division event never sends
`division_id` (the backend then uses unassigned FieldSets); a
multi-division event always sends the selected one. `useSessionMatches`
(`src/useSessionMatches.ts`) is the one `["matches", sessionId]` query both
the Schedule and Matches tabs share, kept live off `/ws/session/{id}`;
`DELETE /api/schedule` broadcasts nothing, so anything that clears a round
invalidates that key itself. Match times always render in the session's
timezone (`src/matchTime.ts`), never the browser's.

Qualification finalizing lives in `src/qualification/`: `QualificationBar`
(rendered above the Matches page's filter toolbar) offers Finalize, or the
blocker sentences when the server says it can't yet, or "finalized on ..."
with Reopen; `FinalizeDialog` collects per-played-count drops (pure logic in
`finalizeDraft.ts`). The preview query key is `["qualification-preview",
sessionId]`, kept live off `/ws/session/{id}`. Once finalized, the bar links to the Finals tab ("Set up finals").

Finals live in `src/finals/` (see the 2026-11-24 finals admin UI spec).
`SessionFinalsRoute` is a thin switch: while `qualification_finalized_at` is
null it says "Finalize qualification on the Matches page before generating
finals." with a link to `/sessions/{id}/matches`; otherwise it offers a
division picker when more than one ranking group exists and shows, per
division, the existing bracket's state or `FinalsSetup` (rankings with
Exclude…/Undo in `FinalsRankingsTable`, settings in `FinalsSettingsPanel`).
`finalsPreview.ts` is pure and mirrors the server's `auto_pairs`: captains
and invitable teams for partner picking, alliance numbers and the cut line
for automatic pairs and score-chase, plus the round names and per-round
`wins_to_advance`. `useFinals.ts` holds every finals query and mutation
(keys `["finals", sessionId, divisionId]` and `["finalsExclusions",
sessionId, divisionId]`, refetched on `finals_changed` from
`/ws/session/{id}`). The start request always sends `team_count`, never
`bracket_size`.

Rankings live in `src/rankings/`. `useRankingGroups(scope)` fetches every
division's rankings plus `division_id = null` (a single-division event's
scheduled matches carry no division) and returns only non-empty groups;
`RankingsView` renders them through `RankingTables`, with columns chosen by
`game_model` from `GET /api/ranking-settings` (`useRankingSettings`, key
`["rankingSettings"]`). The session Rankings tab invalidates
`["rankings", sessionId]` off `/ws/session/{id}`; `/rankings` (Season
rankings) invalidates
`["rankings", "season"]` off `/ws/active-session`, the only channel that
carries event-wide `ranking_updated`. Event Setup's `RankingSettingsPanel`
renders only for `cooperative_score`; its form logic (`settingsDraft.ts`) is
pure and unit-tested, and choosing a game plugin invalidates the settings
query so the panel appears without a reload.

Skills challenges live in `src/skills/`.
- **Settings:** `useSkillsSettings` (key `["skillsSettings"]`) drives everything. Event Setup's `SkillsSettingsPanel` is shown disabled, with the reason, until a game with skills types is chosen. Selecting a plugin invalidates that key, so it enables without a reload.
- **Skills page:** the session Skills tab (`SessionSkillsRoute`) appears only while skills are on. Opened directly while they are off, it says so and links to Event Setup. It holds:
  - `SessionAttemptsSettings`: the attempts line and the session override;
  - `RecordAttemptForm`: `TeamPicker` over checked-in teams (`["participants", sessionId]`, shared with Check-In), type buttons hidden for a one-type game, and the shared scoresheet;
  - `AttemptsTable`: the team filter, plus `EditAttemptDialog` for admin edit and delete.
- **Rankings:** both rankings pages use `RankingTabs`/`useRankingTabs` (Teamwork, each type, Overall Skills). A skills tab renders `SkillsRankingsPanel` (key `["skillsRankings", sessionId | "season", tab]`).
- **Live updates:** every skills event reaches `/ws/active-session`, so skills UI listens there through `useSkillsLiveUpdates` / `handleSkillsEvent`, mounted once in `SessionDetailLayout` (which also keeps the Skills tab live); session tabs must not mount it again.
- **Scoresheet forms:** they come from `@tournament-admin/shared`'s `ScoresheetForm`, which takes the caller's `t` (`useScoresheetT`) and knows nothing about skills. The future scorer app reuses it for skills and teamwork. A 422's per-field `violations` reach it through `ApiError.body` (`violationsByField`).

**Live scoring (shared).** `packages/shared/src/scoring/` holds the draft types, `api.ts`, `mergeDraft.ts` (`mergeIncoming`: a newer version wins and still-pending local items stay on top; `changedByOthers` picks the items to flash for 2 s), `useLiveDraft` / `useSkillsRun` (one PATCH in flight, changes queued in order; 5xx, 408 and 429 are retried and never drop a change; the "Offline, changes not saved yet" banner shows while changes are queued and the socket is down; a flush then a refetch on reconnect; "Saved" after any Submit, including another device's `match_submitted`; "This match is no longer available" when the match disappears), `LiveScoringPage` (Submit on a 409 for a missing alliance asks "<alliance> has no score. Save it with zero points?"; confirming fills the defaults and submits after the queued changes flush), `ClockControls` and `SkillsRunPanel`, all taking the caller's `t` like `ScoresheetForm`. Match-scope scoresheet items (the autonomous winner) render once in a "Match" strip above the side sheets in every view, written through the red alliance's draft (`matchFields`, `sideFields`, `matchStripAllianceId`), and the autonomous win point toggle is hidden on a finals match. `LiveScoringView` has three opt-in props the admin does not pass, so its page is unchanged: `clock` (`"full"` by default; `"bar"` renders `ClockBar`, a sticky `div.clock-bar` with the clock (`data-testid="scoring-clock"`), the phase, "Start driver" while the match awaits driver control and a "Timer ▾" button that opens a dialog with the full `ClockControls` and "Close"), `saveStatus` (a chip, `p.save-status`, instead of the in-page offline alert: "All changes saved ✓", "Sending N changes…", "Offline" or "Offline: N changes waiting"; a disabled Submit says why in `p.submit-reason`) and `onReviewingChange`. Each alliance column carries `scoring__column--red` or `--blue`, its done state shows as `span.scoring__done-tag` in the column header, and a short done list remains only for an alliance without a column on this tablet. The autonomous winner's options are translated ("Red", "Blue", "Tie"). They are built for the admin app and the scorer tablet. `packages/shared/src/display/skillsClock.ts` holds the skills timer rules (`skillsClockPhase`, `skillsClockSeconds`, `skillsClockActions`) that both apps use. Starting a skills timer begins a `skillsCountInSeconds` (3 s) count-in: the server reports phase `countdown` with `count_in_until` (or `count_in_remaining` while paused), the clock stays at the full run time, and the run clock starts when the count-in ends. The phase is always taken from the clock at now, never from the stored label alone.

`AppShell.tsx`'s nav is gated per role, the same pattern repeated for
each: `role === "admin"` renders the full admin nav (the three groups above); `role === "front_desk"` renders a separate, minimal `<nav>`
with just a Check-In link to `/checkin`. Adding a nav item for a new role
means adding another `role === "..."` block here, not extending an
existing one — the two blocks are deliberately not merged, since each
role's shell is meant to show only what that role can actually use.

`front_desk` additionally gets its own index-route redirect:
`routeGuards.ts`'s `indexLoader` (attached only to the `index: true`
child route under `/`, not the shared parent `rootLoader`) reads the
stored JWT directly (`getStoredTokens`/`decodeAccessTokenPayload` — the
same synchronous, context-free pattern `hasValidTokens()` already uses,
since loaders run outside the React tree and can't call `useAuth()`) and
redirects straight to `/checkin` if the role is `front_desk` (and a judge to
`/judge/awards`), instead of landing on the admin home, whose setup checklist
and Today tab are admin-only. It's kept in its own module rather
than inlined in `router.tsx` specifically so it can be unit-tested
without importing `router.tsx` itself — that file's module-level
`createBrowserRouter(...)` call kicks off a real navigation attempt as
soon as it's imported, which isn't safe to trigger from a plain Vitest
unit test under jsdom.

**Inspections** (`src/inspection/`, see the 2026-12-04 robot inspections spec). The checklist screen (`InspectionChecklist`), the status badge (`InspectionBadge`), the types and `statusByTeam` / `isPassed` (a null map, inspection off, counts every team as passed) live in `packages/shared/src/inspection/`, so the admin and the inspector tablet share them. Query keys: `["inspectionSettings"]` (`useInspectionSettings`, `GET /api/event/inspection`), `["inspections", sessionId]` (`useInspections`, the list with totals) and `["inspections", sessionId, teamId]` (`useInspection`, ticks, notes and history); `useInspectionMutation` sends the admin's save, field fail and clear (the server records them as "Admin"), writes the detail into the cache and refetches the list. Live events: `inspection_changed {session_id, team_id}` invalidates `["inspections", sessionId]` and `inspection_checklist_changed` invalidates `["inspectionSettings"]` and every `["inspections"]` (`handleInspectionEvent`); `useInspectionLiveUpdates` listens on `/ws/session/{id}` and is mounted once in `SessionDetailLayout`, while the front desk and Skills Control handle the same events on `/ws/active-session`. Anything that checks a team in or out also refetches the list, since it holds only checked-in teams. Event Setup's `InspectionSettingsPanel` chooses the mode and edits the custom list. The session Inspection tab (`SessionInspectionRoute`, shown after Check-In only while the mode isn't off) is the tablet's team list and checklist; `?team=<id>` opens a team, and the checklist renders only once its detail has loaded, keyed by team id, so a background refetch never drops unsaved ticks. The Check-In grid gets an Inspection column (badge plus a row menu, `InspectionRowMenu`, in a portal because grid cells clip: Inspect, Field fail with `FieldFailDialog`'s required reason, Clear field fail, History with `InspectionHistoryDialog`). The Today tab's `InspectionCard` shows "N of M passed", a progress bar, the Partial / Not started / Field fail counts and a link to the tab, or the off note with a link to Event setup. The front desk shows the badge read only, and Skills Control's Start run leaves out a team that hasn't passed (`eligibleTeams`' `passed`). The tablet and admin team lists share `orderInspectionTeams` (still to inspect first, then by number). A failed refetch never unmounts an open checklist: the Inspection tab shows its error page only when nothing has loaded, and otherwise a "Couldn't refresh" notice above the last data. With inspection off, none of this shows.

**Match Control** (`src/routes/MatchControlRoute.tsx`, `src/matchControl/`, menu entry "Match Control" under the active session, route `/match-control`): the operator page for the active session. One tab per field group (the choice remembered in the browser), each with a Next match card (the override from `PUT /api/field-sets/{id}/queued-match`, with Change and Clear), a Timer card (Start, Start Driver, Pause, Resume, End Early, which asks first, and Reset, which asks whether to reset the period or the whole match), a Saved Match card (the last fully scored match with its scores), one button per audience screen with the selected screen's settings below, a Time-out control (length and Cancel) and the Play sounds switch. The next-match rule is the shared one in `packages/shared/src/display/matchOrder.ts`, so the page and the displays agree. It refetches on the match, score, `display_changed` and `field_set_changed` events on `/ws/active-session`, so two admins see the same state. "Score" on the current match opens the scoring page, "Hide live scores" / "Show live scores" flips the session switch for its round, and "Match over — waiting for the score." clears on `match_submitted`.

**Scoring route** (`/sessions/:sessionId/matches/:matchId/score`, `MatchScoringRoute`): `LiveScoringPage` for an unsubmitted match. A submitted match is read-only with "Correct score", which posts `POST …/score` per alliance, in any session. The Matches tab's "Score" opens it (a completed match's button reads "View score").

**Skills Control** (`src/routes/SkillsControlRoute.tsx`, `src/skillsControl/`, menu entry "Skills Control" under the active session (while skills are on), route `/skills-control`): one card per skills field set of the active session, with the type (locked while any run exists), the set timer and its Start / Pause-Resume / End / Reset, and a row per field (`aria-label` is the field name) with team, type ("Set timer" or "Alone · m:ss"), state (No run, Ready, "Starting… N" during the count-in, Running, Paused, Ended, or Submitted from the field's newest attempt), Score (`SkillsRunPanel` in a modal), Discard (asks first) and the field's own timer buttons. "Start run" offers checked-in teams that have passed inspection (while it is on), are not on another skills field and have an attempt of that type left; a type other than the set's starts the run on its own timer. The page refetches a set on `skills_run_changed` (key `["skillsSet", id]`) and attempts on `skills_changed`. With no skills set it links to the Setup tab's fields.

The Setup tab's fields section has a Purpose select per set and separate "Teamwork field sets" / "Skills field sets" sections; the server's 409 shows on the card, and the schedule's readiness check ignores skills sets. The Setup tab has the two live-score switches (the New session page does not; new sessions take the server defaults). On Devices & displays, a scorer's or referee's binding shows in the Group column as "Scoring · <field>" with Clear, and the list refetches on `scorer_binding_changed`. On the Skills page an attempt scored on a skills field shows the field's name.

**Awards** (`src/awards/`): the session Awards tab (`/sessions/:id/awards`) lists a session's awards in ceremony order with each slot's winners and status, and lets an admin add, edit, reorder, copy, delete, override, finalize and export them. `AwardsView` takes a `mode` (`admin` or `judge`) and a realtime `channelPath`, and refetches on `awards_changed` and on anything that moves a result (`AWARD_REFRESH_EVENTS`). Judges log into the same app and see only `/judge/awards` (judged awards, choose and clear winners), `/judge/rankings` (session rankings) and `/rankings`, always for the active session; `JudgeLayout` provides the session and the `/ws/active-session` channel, because the per-session channel is admin-only. `AuthenticatedLayout` sends a judge anywhere else back to `/judge/awards`.

**Game plugin gating** (`src/gamePlugin/`): until the event has a game plugin, `useGamePlugin` reports none, `GamePluginBanner` (in the admin layout, hidden from judges) links to `/events/setup#game-plugins`, and `RequiresGamePlugin` swaps a screen for `NeedsGamePlugin` (an admin gets a link to Event Setup, anyone else a plain note). `router.tsx` wraps session Matches, Rankings and Skills, season `/rankings` and `/judge/rankings` in it; award forms disable the Performance kind and any source that cannot produce a winner. `AppShell` calls `useGamePluginLiveUpdates`, which refetches everything the plugin shapes on the `game_plugin_changed` broadcast, so open pages unlock live. Event Setup's plugin section has three states: nothing selected ("Select for this event"), selected and unused ("Switch to this" and "Clear selection", each first asking the server for a `dry_run` preview and confirming what will reset in an `alertdialog`), and in use (matches or skills attempts exist: no buttons, just the locked note). The skills settings form re-seeds from server values that change under it, because a plugin change resets them.

**Devices & displays** (`src/routes/DevicesDisplaysRoute.tsx`, `src/devices/`, menu entry "Devices & displays", route `/devices`; `/displays` redirects here). One page, top to bottom:
- `ServerInfoPanel` (one QR code per LAN address from `/api/server-info`, each linking to `http://<address>:<this page's port>/pair` via `deviceUrl`, so it follows whatever port the server, or the dev server, is on) and `PairDeviceForm`. The form takes a code typed loosely (case, spaces and dashes are normalized), checks it as soon as it has six characters and fills in the server's suggested name (replacing only an earlier suggestion, never one the admin typed), then pairs it with a role (default `display_device`) and name. For a TV a "Shows" picker lists the selected session's spots (each field set's audience screen, each field, each pit group, or "Nothing yet") and pairing assigns it in the same step; pairing a TV with nothing chosen shows a "Choose what it shows" next step. The page reads `?pair=<code>` to prefill the form, which is what the device's QR link opens.
- A "Spots for" session picker (defaults to the active session; it changes only this page's view) and, when there is no active session, a warning with a link to fix it.
- `DisplaysTable`: one row per paired display device with its name, a dropdown that changes what it shows in the selected session, its connection ("Connected", or "Not connected" with last seen), Identify (TVs only; on a TV that is not connected it shows a message instead of calling the API), and Edit, Disable/Enable and Delete. Connection comes from the server's live-socket tracking (`online` on `/api/displays`), is shown for TVs only and sits beside the status (active, idle, disabled), not instead of it. `CopySpotsPanel` ("Copy spots from another session") appears only while the viewed session has no spots, because the server refuses a copy into one that has any, and afterwards lists the displays it could not place.
- `SpotsSection`: each audience group's screen, settings and sounds, and the pit groups (`PitGroupEditor`: one screen or a rotation of screens with settings and, for screens that don't scroll, seconds; reorder, add, remove; delete asks first), plus the "unplaced" warnings. Screen labels are admin i18n keys, one per registry key.
- `OtherDevicesTable`: scorers, referees and other roles with role, status and last seen, a scorer's or referee's binding in the Group column as "Scoring · <field>" with Clear, Edit (`EditDeviceDialog`), Disable/Enable and Delete (`ConfirmDialog`). `IdleTimeoutForm` (15 to 1440 minutes) is at the bottom.
- The page refetches on `devices_changed` and `scorer_binding_changed` on `/ws/active-session`. The server sends `devices_changed` to admin sockets when a device's first socket opens or its last closes, so a TV's connection state updates without a reload.
A signed-out admin who opens `/devices?pair=...` returns there after signing in: `returnPathAfterLogin` in `routeGuards.ts` sends an admin back to the page they came from (and a judge only to a judge page) through `safeReturnPath`, which refuses anything but a same-app path. Only a signed-out visit or an expired session records that return path: clicking Log out calls `noteExplicitLogout()` first, so `AuthenticatedLayout` redirects to `/login` with no `from` (the page belonged to the user who left), and the next sign-in clears the flag. The sign-in page links to `/pair` with a plain `<a>`, not a router `Link`, because `/pair` belongs to the device app.

**Device app** (`apps/device/`): a small React app with no router, built with Vite `base: "/device/"`, which the server serves at `/device/` with its own SPA fallback. It keeps its device token under its own `localStorage` key `tournament-admin.device.v1` and makes every request through its own fetch helper in `src/deviceApi.ts`, never the shared `apiRequest`, and never reads or writes the admin's `tournament-admin.auth.v1` — the two apps share an origin, so pairing the browser an admin is signed into must leave the admin signed in. `useDeviceSession` picks one of three screens: pairing (`PairingScreen`: the code in two groups of three, a QR link to `/devices?pair=<code>`, a countdown and automatic renewal counted from the response's `expires_in` on the device's own clock, never by comparing `expires_at` with it, because a TV's clock may be wrong), home (`HomeScreen`: "Paired as" with the name and role), and blocked (`BlockedScreen`: "This device is disabled.", rechecked every 30 s). A sign-in refused as unknown clears the token and goes back to pairing; a server it can't reach shows "Can't reach the server. Retrying…" and retries. While signed in, `useDeviceSocket` holds `/ws/active-session` open; a `4403` close (the device was disabled, deleted or changed) makes it sign in again, which lands on the right screen. A device on the blocked screen holds no socket, so it notices being enabled or deleted only at its next 30 s recheck. A `1008` close (the server refused the socket) is handled like `4403`: the device signs in again, which rechecks its state. While the server is unreachable (a failed request or a socket that cannot connect or has dropped) the pairing, loading and home screens show the "Can't reach the server. Retrying…" banner; display mode shows a small corner badge instead, so the picture stays on screen. If `localStorage` refuses the device token (a private window, a full quota) `storeDeviceToken` keeps it in a module-level in-memory variable, so the page carries on and only a reload needs pairing again; `getDeviceToken` reads storage first and falls back to that variable.

**Display mode** (`apps/device/src/display/`, see the display groups design): a paired device whose role is `display_device` renders `DisplayApp` (TanStack Query provider, the event bus, the server clock, the screen frame) around `DisplayRoot` instead of the "Paired as" home screen; judge and check-in devices keep that placeholder, and scorer and referee devices run `ScorerApp` (see **Scorer tablet** below). `DisplayRoot` reads `GET /api/displays/me` and mounts, by group kind, `FieldDisplay` (a field group: Next Match with large alliance bars and the start-time colour bands, In Match, Match over, Done), the group's current screen (an audience group) or `RotationRunner` (a pit group, which also runs a single screen). `useDeviceSocket` hands every message to an event bus (`events.ts`; `RECONNECTED` is emitted on each socket open) and `useLiveRefresh` holds the live-event refresh map: each event invalidates the query keys it makes stale (`display_changed`, `field_set_changed` and `active_session_changed` refetch `me`; match, score, ranking, skills and finals events refetch their data), and a reconnect or `game_plugin_changed` invalidates everything. `display_identify` for this device shows its name full-screen for 10 s. `useServerClockOffset` measures the offset from `GET /api/time-sync` (half the round trip), re-measures every 10 minutes and on each reconnect, and every countdown uses `useServerNow`, because a TV's clock may be wrong. Times are shown in the session's time zone, never the TV's; a session with no time zone shows UTC labelled "UTC" (as the admin does), and a display waits only while the sessions are still loading. The screen registry is `src/display/screens/registry.ts`: one module per key from `@tournament-admin/shared`'s `ScreenKey` list, each exporting `{key, Component, scrolls}`; an unknown key (an older device app after a server update) shows Logo. Each screen fetches its own data from the existing REST endpoints. `useAutoScroll` scrolls a long list at reading speed, pauses at the top and bottom, loops, and reports once when it has reached the bottom; `RotationRunner` moves a scrolling entry on at that signal and a list that fits, or a non-scrolling screen, after the entry's `seconds`. `TimeoutGate` replaces a group's picture with a full-screen "Time-out" countdown while its field group's `timeout_deadline` is in the future. `TvSounds` plays the cue sounds for any non-pit TV whose own Sound switch is on (`me.device.play_sounds`), following its timer (`useFollowedCues` in `useCueStream.ts`: the field set's match clock and time-out, the field's match, or a skills timer), through the shared `SoundPlayer` (decoded buffers from `GET /api/sounds/{slot}/audio`, falling back to `?default=1`, reloading a slot when `sounds_changed` changes its row in `["sounds"]`), and shows a small "Click to enable sound" note until someone clicks once when the browser blocks autoplay. The cue rules, `useCueTrigger` and the player live in `packages/shared/src/cues/`. `CueFlash` (mounted beside the picture in `GroupView`, whatever the Sound switch, on field TVs, skills TVs and a teamwork audience TV on In Match) follows the same timer and shows each cue's flash: a border pulsing twice (1.5 s) and a banner (2 s, its text shrunk to fit) over the bottom bar on a match TV, with the live totals raised above it only while it shows (the `display--flashing` class on the display root), or over the title band on a skills TV, amber with the moment's label, white MATCH OVER / TIME on a run-out, red MATCH STOPPED / STOPPED on an early end or a reset; being outside the screen, a reset's banner stays while the screen changes under it. A screen that fails to load shows its title and "Waiting for data" and keeps retrying; a display never goes blank. The pure match-order and clock rules both apps use (a field group's next match, the earliest match not fully scored, the countdown colour bands, `formatClock`) live in `packages/shared/src/display/`, together with the screen-key list and the read types. `useLiveScores(fieldSetId)` reads `GET /api/displays/live-scores` once (and again on every reconnect, like every read) and applies `live_score` events. In Match (`InMatchView`: teams by side across the top, the clock in `FitText` filling the middle, the period name or, inside a game window from the match format's `moments`, an amber `WindowTag` with that window's label under it, and a full-screen count-in overlay) shows each side's total, or one combined total for a cooperative game, with a "Live" tag in the bottom bar either side of the match name while the server sends one, hidden by the match's own phase as well as on `cleared`, and never once the match has ended. A field group on a skills set runs `SkillsFieldDisplay` (with the shared `CountInOverlay`, `data-testid="count-in"`, over the full run time during the count-in, as `SkillsSetDisplay` and the match TV do; cues beep on 3, 2 and 1 and `start` when the run clock starts, a reset or End in the count-in is a `stop`; waiting, the loaded team and full run time, the countdown with the live total, "Run over" with the breakdown, then "Final score" from the newest attempt on that field, detected against the newest attempt seen while the run showed, so a discard goes back to waiting). An audience group on a skills set always runs `SkillsSetDisplay` (name, type, shared countdown, no scores, no In Match switch). `skills_run_changed` refetches `["skillsSet"]`. The Last Scored Match and Match Results screens show "Won Autonomous" (or "Autonomous Tie" on both sides) and an "AWP" tag under each side (`AutonomousTags`, test ids `auto-won`, `auto-tie`, `auto-awp`): the winner is read once per match from the match-strip alliance's score row (`matchAutonomousTags`), the AWP comes from the side's own row, and it is hidden on a finals match and when every team on the side is a no-show or disqualified.

**Scorer tablet** (`apps/device/src/scorer/`, see the 2026-11-27 scorer app spec): `ScorerApp` shows `PickingScreen` while a finals bracket is selecting alliances, and otherwise `ScorerHome`. Every screen has `TopBar`: the field button ("Field 2 ▾" or "All fields ▾", which asks again), the offline banner (`TopBar` measures its own height with a `ResizeObserver` and publishes it as `--scorer-topbar-height` on the document root, removed on unmount, so the sticky clock bar and skills strip sit below it; they fall back to 65px) and the ⚙ menu (My field; Skills…, shown off a skills field while the session has one, which asks the field question for skills fields only; Language; the device name; it closes on a tap outside or Escape). The language choice is kept in `localStorage` under `device.language` (`src/language.ts`) and applied at start-up by `i18nSetup.ts`. `useScorerField` reads the binding (`GET/PUT/DELETE /api/devices/me/binding`) and the active session's fields with their set's purpose, and keeps "I move around" as a per-session flag in `localStorage` (`scorer.roaming.<sessionId>`, every access in try/catch); it refetches on `scorer_binding_changed` and `active_session_changed`. `ScorerHome` shows "Waiting for the organiser to start a session", `FieldQuestion`, `TeamworkFlow` (a teamwork field or roaming) or `SkillsFlow` (a skills field). A skills timer in its count-in reads "Starting… N" ("Paused" if paused) on the timer screen and the scoring screen's strip and sheet, with the phase taken from the clock at now, then "Running". A flow reports `onIdleChange(false)` while a match or run is open, and the shell holds the current screen until it reports idle again (the flow is keyed by session and field, so a change starts it afresh), so a binding cleared by an admin or a session change never interrupts scoring; the tablet's own "My field" leaves the flow at once. `scorerApi.ts` holds the tablet's requests (binding, fields, `GET /api/sessions/{id}/scoring-status`, `POST/DELETE /api/matches/{id}/viewing`) through `deviceApi`'s `sendAuthorized`. `TeamworkFlow` (state `list` / `check` / `score` / `saved`; idle on `list` and `saved`) shows `MatchList` (statuses not started / started / being scored / done from the scoring status, which it reads again on `score_saved`, `match_submitted`, `match_viewers_changed`, `match_phase_changed`, `match_reset`, a first `score_draft_changed` and every 30 s, since presence expires on the server without an event; the next match comes from `nextMatch.ts`), then `TeamworkScoring`, which holds one `useLiveDraft` for both check teams (`CheckTeams`: No-show toggles and the Both / Red only / Blue only view kept in `localStorage` under `scorer.view`) and scoring (the shared `LiveScoringView` with `reviewStep`, `clock="bar"` and `saveStatus`, so the clock is a sticky bar whose Timer sheet holds Start, Pause, End and Reset, and the offline state is the save-status chip; done marks sit in each column header; on the score screen a `div.view-switch` of three `aria-pressed` buttons, Both / Red only / Blue only, changes the side mid-match, keeps the drafts and persists `scorer.view`; it is hidden for a cooperative game and on check teams and review), and `useViewing` (POST on open and every 30 s, DELETE on leaving and on `pagehide`, sent in order per match). A match already submitted when opened shows its official score read-only. The tablet shows the same Match strip in Both, Red only and Blue only, so two tablets on one match see one Autonomous Winner value. `SavedNext` shows "Submitted ✓ Q4", "Only an admin can change it now.", each side's team numbers and final score (one combined score for a cooperative game, a loading line until every alliance has a row; the score rows are read again when the screen opens), the winner or "Tie" for head to head and "Up next on Field 1: Q7", with a 3 s countdown bar (decorative, `aria-hidden`, static under reduced motion). When it ends it moves to the field's next match's check teams, or to the list without a field or next match. "Stay here" cancels the jump and stays on the saved screen, which then offers "Next match" and "Back to matches" (focus moves to the first of them); "Next match" goes at once. A skills run's timer sheet, on the timer screen and on the scoring screen, has "Discard run" (asks first, uses no attempt, returns to the team list) and both show the save-status chip. The tablet look is a field tool: red and blue columns get a solid header band in the alliance colour, native checkbox and radio inputs are stretched invisibly over 56px button-like labels (still checkable by role), and the device app draws a 3px accent focus ring for them (the input hiding and checked fills sit in `@supports selector(:has(*))`, so a browser without `:has()` keeps the native controls); all of it is CSS under `.scorer`. The save-status chip sits inside the sticky clock bar (`ClockBar`'s `status` prop). The shared page's requests go through `createScoringRequest` (the shared `ApiError` for a refused request, `Unreachable` for one that never arrived), and its styles, which use the admin app's class names, are repeated for the tablet under `.scorer` in `src/styles/scoring.css`; the `scoring.*` and `scoresheet.*` strings are copied into the device locales. Changes queued when a scorer leaves a match keep going out while the server answers (a match draft's queue drains after unmount, without retrying, and a newer page on the same match reads and sends only once that drain is done, waiting at most 10 s; a skills run's queue never drains, since its PATCH names the field, not the run). A match deleted or marked not played while open sends the flow back to the list with "This match is no longer available.", and `useViewing` also posts again when a page comes back from the back-forward cache. **Violations on the tablet** (see the referee violations spec and the 2026-12-23 violations record flow spec): `MatchList` rows show each team's `ViolationMarker` (with `showCount`, as a small pill; the field TV leaves it off) right after its number, at one of four levels from `markerLevel` (`violation-marker--some`: a dot and the count; `--atLimit`: a ⚠ and the count when any type's current minors are at its threshold, from the server's `TeamTotals.at_limit` or `summaryAtLimit` for a team summary; `--major`: "M" with the majors and the current minors; `--card`: the card in a red outline), with the level in its accessible name, the teams in fixed column slots (first and second red, first and second blue, so a 1-on-1 match lines up under a 2-on-2 one; the list picks side by side or red above blue from its own width with a container query, so every row matches), from `useViolationSummaries` (`["violations", "summaries", sessionId]`), and a fixed-width "Violations" button whose accessible name carries the count (`violationsLabel.ts`: "Violations (2)", "Violations (yellow card)", "Violations (yellow card, 2)"); `CheckTeams` shows the marker after the team's name as a button (its name carries the level) that opens the view with that team selected; each team's inspection badge and No-show / Field fail buttons wrap as one group (to the right of the name when wide, where the name keeps at least 12rem so it takes one or two lines, on their own line under the name at 768px); the marker button draws the only outline, its pill none. The button opens `MatchViolationsScreen`, the shared `ViolationsWorkspace` (two panes from 900px of its own width, the panel under the selected row below; for a referee, a feedback bar fixed to the bottom of the screen, one line high at rest (`--violations-bar-h`, 3.75rem), with the escalation question drawn over the content at `--violations-question-h` (8.5rem, 10rem in the narrow layout) so nothing under it moves, and the content's bottom padding always the question height plus `--space-3`; all its tablet CSS under `.scorer` in `scoring.css`). TeamworkFlow state `violations` carries `from` (`list`, `check` or `saved`, which names the back button "← Matches", "← Check teams" or "← Saved"), an optional `teamId` and, from check teams, `checkId` (the match open underneath); from check teams the scoring screen stays mounted but hidden so its drafts survive, and a submit or the match going away meanwhile is kept in `then` and applied on leaving. After every submit the flow keeps the match for 2 minutes (`RECENT_VIOLATIONS_MS`, memory only) and the saved screen, check teams and the list offer "Violations for Q1". `ScorerHome` provides a `ViolationsLeaveContext` (`violationsLeave.ts`): every open workspace registers its handle, and a field change from the top bar goes through each handle's `requestLeave`, so an unanswered escalation question is asked first (a titled `dialog.violations-leave` with Stay first). `canRecord` is `device.role === "referee"`; a scorer's view has no type pad and no feedback bar. The ⚙ menu's "Teams…" opens `TeamsViolations` (the workspace over every team, below the top bar so its offline banner stays visible; shown only while there is a session, and closed if the session goes away). `useViolationsApi` wraps the scoring request, so a refused call throws the shared `ApiError` the panel's 409 flows read; `useViolationsLive` (mounted in `ScorerScreens`) invalidates `["violations"]` on `violations_changed` and `violation_types_changed`. The field TV's dot and card take `--tv-marker-fill` and `--tv-marker-ring` from `.display` in `display.css`. The workspace takes the stable `t` from `useScorerT`; a fresh function each render would refetch in a loop. The shared workspace (`packages/shared/src/violations/`: `ViolationsWorkspace`, `TeamRows`, `TeamPanel`, `TypePad`, `FeedbackBar`) keeps one panel instance in the narrow layout too (a `div.violations-workspace__panel` the workspace owns, portalled into and moved after the selected row by `TeamRows`' `afterRender`, so a team switch never remounts it), runs one write at a time per panel and one for the bar (a `busy` flag disables the type buttons and every form's Save, and the bar's Undo, Retry and Make it a major, while one is in flight), orders the pad by type id (`orderTypes`, so a type's place never depends on how often it is used; `useViolationTypes` reads the types once per workspace, for a scorer too, and later reloads keep that order through `keepNewOrder`, dropping archived types and adding new ones last, so a button never moves under a finger), ends the pad with a quiet "+ New type" tile that opens the new-type form (disabled in Major… mode), and on a 422 "That type is archived." says so in the bar and reloads its types. The selected team's panel reads that team again whenever the host's live data for it (its match summary row, or its totals) changes, so another device's entry reaches the pad and history; a scorer's panel shows the team's current counts as chips where the pad would be; "Already made a major." expires after 5 s like the other messages, deleting the question's minor from the history closes the question, and the hosts pass `connected` (the tablet's `!unreachable`, the admin's `/ws/active-session` state) so a reconnect clears a save error. `FeedbackBar` holds two live regions that are always present (`role="status"` for hints and confirmations, `role="alert"` for the question and errors) and one state class, `violations-bar--hint`, `--recorded`, `--major`, `--already`, `--error` or `--question`, each looking different (the error a solid `--color-danger` fill with `--violations-ink-text`); in landscape with nothing selected it is empty, and it shows no hint while a form takes the pad's place (the panel reports an open form through `onViewChange`); a message's text takes the room its buttons leave and ellipsises, so the buttons always keep one line inside the bar; a major reads as a "Major" tag then "<type>, <team>."; Undo and Add note name the team when it is not the selected one ("Undo for 103C", "Add note for 103C", which selects that team and opens its note form); the question's buttons are Undo, a gap, Keep as minor and Make it a major. A form (new type, Yellow card…, Note, an entry's edit) replaces the pad inside `.violations-panel__pad-slot`, and Cancel or Save gives focus back to the control that opened it. The panel scrolls the pad clear of the question (`revealPad`, the slot's scroll margin being the question height) once a switched-to team's own data has loaded. Each team row has one fixed-height detail line (chips, the latest note, or a blank line), so a first chip never moves the rows; the panel's latest-note line is decided once per team when its pad is first shown (a note added later reaches the row and the history, and the header line at the next selection); the inspection link sits in a one-line header. The violations surfaces use neutral ink, not the accent, for type tiles, selection, primary buttons and links: `--violations-ink` and `--violations-ink-text` (in `device.css`'s `:root` with dark-mode values, and under `.admin-violations` in the admin's `components.css`). While Teams… is open the tablet's flow underneath is `visibility: hidden` (`scorer-body--covered`), so its feedback bar never sits over the Teams bar. A field change (the field button, My field or Skills…) with Teams… open first asks Teams…' own workspace to leave, closes Teams… and only then runs the leave guard and the unsaved-changes question, so a match view's leave question (or `LeaveConfirm`) is asked uncovered (`TeamsViolations` takes a `handleRef` for this). Its handle (`ViolationsWorkspaceHandle`) has `requestLeave(leave)` (asks about an open escalation question first) and `stepBack()` (closes the selected panel's innermost open part: a form or open history row, major mode, then the inspection view; false when nothing was open).

**Backups** (`src/routes/BackupsRoute.tsx`, admin nav "Backups"): folder (Change / Use default), last backup and last error, Back up now, and the backups table with Restore. Restore reads `boot_id` from `GET /api/time-sync`, posts the restore, then waits with `useRestartPoll(..., "restarted")`, which polls time sync until a different `boot_id` answers (the picker-route check can't tell a normal-to-normal restart apart). While the restart poll is waiting, Restore, Back up now, Change and Use default are disabled; a `restore_error` from `GET /api/backups` (a startup swap that failed or was cancelled) shows as an `alert alert-danger`, and the status line falls back to the newest listed backup's time when the server has made none since it started. The picker page shows a damaged file's backups when `GET /api/picker/damaged` answers, and a timed-out alert if its restart poll gives up.

**Violations page and dialogs (admin, see the referee violations spec and the 2026-12-23 violations record flow spec):** `/violations` (Event group, "Violations", also in the command palette) is `src/violations/ViolationsRoute.tsx` over `useViolationsAdmin.ts`, in three tabs (`role="tablist"`, arrow keys move between them; the route holds the tab shell, the shared team search and the Entries filters, and each tab is its own file: `EntriesTab.tsx`, `TeamsTab.tsx`, `TypesPanel.tsx`). Entries: every entry newest first with Team (search), Match, Type, Level and Session filters (the Match filter is sent to the server as `match_id`, its options grouped by session; the others filter on the client), a Match column joined on the client from each session's `["matches", sessionId]` query, the time as `formatViolationTime` gives it (the time alone for today, else the date too), and one "⋯" button per row (`RowMenu.tsx`: Edit, Delete; Enter, Space or Down opens it on its first item, the arrow keys, Home and End move, Escape closes it and gives focus back; the menu sits in a portal) — Edit keeps the time, match and team cells, Delete asks first through `ConfirmDialog`. Teams: every team with its totals (`GET /api/violations/summary`) and the team notes (one `GET /api/teams/{id}/notes` per team, with Edit and Delete via `PATCH/DELETE /api/team-notes/{id}`); a team's number opens `TeamsViolationsDialog`, the workspace over every team with that team selected, so an admin can record outside a match (entries show "Admin"), with the active session for its inspection link. Types: rename and threshold in one edit row, Archive, archived types under "Archived" and restorable; a 409 duplicate label shows the server's detail inline; the types read uses `?include_archived=true`. All violations queries sit under the `["violations"]` key, so the workspace's `onChanged` and `useViolationsLive` (`violations_changed` and `violation_types_changed` on `/ws/active-session`) refresh the lot; `TeamsViolationsDialog` takes the page's `connected` and opens no socket of its own, while `MatchViolationsDialog` (on pages that don't listen) opens one. `createViolationsApi` takes the admin's `apiRequest`, which throws the shared `ApiError`. `MatchViolationsDialog` (match scoring page and Match Control's current-match card, also on Match Control's V key; Match Control keeps the id of the match it was opened for, so a match starting meanwhile doesn't take the entries) and `TeamsViolationsDialog` share `WorkspaceModal`: a `Modal` with class `dialog--violations` (fixed height) holding the shared `ViolationsWorkspace` with `canRecord` and the stable `useScoresheetT` as `t`. Esc (the Modal's cancel) calls the workspace's `stepBack()` and, when nothing was open, `requestLeave(onClose)`, so it steps back form, then inspection view, then the dialog, asking first about an open question. `Modal` handles Escape on its keydown (cancelling the browser's close request, which after a second Escape with no click between could no longer be prevented), leaving an Escape a nested dialog or control already handled; if the browser still closes it while mounted it opens again, puts focus back (`focusAfterReopen`, the panel heading here) and re-raises any dialog open inside it. The admin's workspace CSS sits under `.admin-violations` in `components.css`: the same layout as the tablet's, the feedback bar `position: absolute` at the dialog's bottom edge instead of the viewport's, with the tablet's bar and question heights (`--violations-bar-h`, `--violations-question-h`) and the ink tokens (`--violations-ink`, `--violations-ink-text`, with dark-theme values), the workspace scrolling inside the dialog with bottom padding of the question height plus `--space-3`, and the leave question's `dialog.violations-leave` and its `::backdrop`.

## Auth & token handling

Both the access token and the rotating refresh token live in
`localStorage` (`packages/shared/src/tokenStorage.ts`). A silent
background timer refreshes the access token ~30 seconds before it
expires; `api-client.ts` also refreshes reactively on any `401` and
retries once. `refresh.ts` intentionally calls the raw `fetch` API
directly rather than going through `api-client.ts` — this breaks a
would-be recursion (api-client's 401 handler calls `refreshTokens()`; if
`refreshTokens()` itself used `api-client`, a 401 on the refresh
endpoint could call back into itself). `refresh.ts` also coordinates
concurrent callers onto a single in-flight request, since the backend's
refresh token is single-use (one-shot rotation) — without that, two
requests failing with 401 around the same moment would both try to
redeem the same now-stale refresh token, and only one would succeed.
Explicit logout always calls `POST /api/auth/logout` (server-side
revocation) before clearing local state, and always clears local state
even if that call fails.

## Testing

Unit/component tests: Vitest + React Testing Library, run via `npm test`
in each package/app. Type-check with `npx tsc -b` in `apps/admin` and in
`apps/device` (no package defines a `typecheck` script, so
`npm run typecheck --workspaces --if-present` checks nothing). E2E: Playwright, run via `npm run test:e2e` from
`frontend/apps/admin/` — this starts both the real backend
(`python -m tournament_server.main`, via `playwright.config.ts`'s
`webServer` entries, against a temp-file SQLite DB) and the real Vite
dev server, and drives the actual built UI in a real browser. No mocking
at the HTTP/WebSocket boundary, consistent with the rest of this
project's testing policy.

**All E2E spec files share one backend process and one event** (this
project's single-event-per-process model), so they all import a shared
`E2E_EVENT_NAME`/`E2E_EVENT_PASSWORD` pair from
`tests/e2e/fixtures/testEvent.ts` rather than each assuming its own —
whichever spec file actually runs first creates the event, and every
other file's `beforeAll` tolerates the resulting `409` and logs in with
the same shared password. `playwright.config.ts` pins `workers: 1` and
`fullyParallel: false` so this ordering is deterministic
(`bootstrap.spec.ts` — the only spec that tests the fresh-install flow —
needs to run before an event exists). If you add a new E2E spec file
that needs the event to exist, import the shared constants; do not
invent a new password.

A spec that adds many teams to the shared event (checked-in teams can't
be deleted) must sort after `team*.spec.ts` — the team-grid specs assume
a small roster and break once their new row is virtualized out of view.
That is why the schedule spec is named `z_sessionSchedule.spec.ts` (it also
deletes any extra divisions earlier specs left, to start single-division).

A scenario the shared event can't host (its game plugin can't change once
chosen) starts its own backend and Vite server with
`tests/e2e/fixtures/isolatedServer.ts`, as `cooperativeRankings.spec.ts`
does on ports 8125/5185, `finalizeQualification.spec.ts` on 8127/5187, and
`skillsChallenges.spec.ts` (the shipped sample game, with skills on) on
8128/5188, `awards.spec.ts` on 8129/5189, and `gamePluginGating.spec.ts` on 8130/5190, `backups.spec.ts` on 8131/5191, and `devicePairing.spec.ts` on 8132/5192 with the device app's dev server on 5193 (pass `devicePort` to `startIsolatedServer` and it also starts `apps/device` and points the admin dev server's `/device/` and `/pair` proxy at it). `displays.spec.ts` (display groups: Match Control, the Devices & displays page and the device app's display mode) uses 8133/5194 with the device app on 5195. `liveScoring.spec.ts` (live scoring: two admin browsers and an API-paired scorer tablet on one match, live totals on displays, finals hidden by default, offline catch-up, Skills Control with a skills field TV that shows the count-in overlay and then the countdown, an earlier session's correction) uses 8143/5204 with the device app on 5205. `orientation.spec.ts` (the sessions-first golden path from an empty event, the next-session banner under `page.clock`, and the old-URL redirects) uses 8153/5214 with the device app on 5215. `tvScreens.spec.ts` (the TV readability screens at 1920×1080 and 1280×720, with the `expectFits` overlap/clipping check from `fixtures/tvFits.ts`, and screenshots saved to each test's output folder) uses 8173/5234 with the device app on 5235, and `tvScreensCooperative.spec.ts` (the same screens for a cooperative game) uses 8183/5244 with the device app on 5245. `tvBracket.spec.ts` (the elimination bracket screen: a single-elimination tree under the example game, and a score-chase table under the shipped sample game) runs two isolated servers, 8193/5254 with the device app on 5255 and 8194/5256 with the device app on 5257. `tvCues.spec.ts` (in-match cues under the `cue-game` test plugin: sounds asserted from the `tv-cue` window events into `window.__cues` with `AudioContext` stubbed by an init script, flashes noted by a `MutationObserver`, the banner kept off the clock, bands and totals, skills set cues (three beeps in the count-in, then start), an organiser upload reaching an open TV, and Match Control's "Play sounds on this computer") uses 8203/5264 with the device app on 5265. `scorerTeamwork.spec.ts` (the scorer tablet's teamwork flow: field question, check teams with a no-show, the clock started from the clock bar's Timer sheet, review, submit and auto-jump, Stay here keeping the saved screen until Next match, the view switch mid-match and the 820×1180 position of the first controls, two leapfrogging tablets, a red/blue split with done marks, a submitted match read-only, offline catch-up shown by the status chip, and an admin clearing the binding mid-match) uses 8223/5284 with the device app on 5285. `scorerSkills.spec.ts` (the scorer tablet's skills flow under the shipped sample game: team list with runs left, team and run type, field timer that reads "Starting…" and then counts down from the full time, with a reset and early end from the scoring page's timer strip, review with time left, submit and next team, a used-up type that can't be picked, a reload mid-run, Discard run from the scoring screen's timer sheet, and a roaming tablet reaching a skills field through Skills…) uses 8233/5294 with the device app on 5295. `alliancePicking.spec.ts` (partner picking end to end: the admin Finals page, a scorer tablet paired in the device app, and an audience TV on the alliance selection screen, with invite, decline, accept on a team's behalf, Undo, and `expectFits` at 1920×1080 and 1280×720) uses 8213/5274 with the device app on 5275. `finalsSetup.spec.ts` (the Finals set-up page: the unfinalized message, the Matches page's "Set up finals" link, Exclude, captains and the cut line, games per round and ticked fields through to Match Control, and score-chase runs from the bottom) runs two isolated servers, 8214/5276 with the device app on 5277 for the example game and 8215/5278 for the shipped sample game. `inspector.spec.ts` (the inspector tablet under the shipped sample game: Partial then Complete, re-inspecting, Cancel, and an offline save that keeps the screen) uses 8243/5304 with the device app on 5305. `fieldInspection.spec.ts` (inspection at the field: the field TV's marks, a referee's field fail and clear, the skills list and the refused direct start, the check-in TV totals, and nothing shown with inspection off) uses 8253/5314 with the device app on 5315. `inspectionSetup.spec.ts` (Event Setup's Inspection section: customise, download, import, reset, and off) uses 8263/5324 with the device app on 5325. `adminInspection.spec.ts` (the admin's inspection views: the Inspection tab and the Today card, field fail, History and clear from Check-In, a tablet's save reaching Check-In live, Skills Control's team list, the read-only front desk, and turning inspection off) uses 8273/5334 and starts no device app (it pairs its inspector through the API). `passwordAttempts.spec.ts` (the sign-in page after five wrong passwords) uses 8313/5374; it needs its own server because every spec connects from 127.0.0.1 and wrong tries there would slow the other specs' sign-ins. `newEventFromPrevious.spec.ts` uses 8303 with Vite on 5364 and 5365. `refereeViolations.spec.ts` (a referee and a scorer tablet on the example game's violation types and inspection checklist: a team at its limit and then with a major shown as `violation-marker--atLimit` and `--major` on the match list and check teams, a major's "Add note for 101A" selecting that team from another (with it and "Undo for 101A" inside the bar at 768×1024), a minor in three taps with every pad button measured before and after each tap (the question drawn over the content moves none of them) and the selected row's height kept through its first chip, an empty landscape bar with nothing selected and a bar at most 64px tall at 1024×768 and 768×1024, the type buttons' text contrast of at least 4.5, the escalation question in the bar and Make it a major with its "Major" tag, Major… mode, eight types on a 768×1024 tablet with the last one above the bar, the last team's pad above the bar and above the question at 768×1024, a form's Save above the bar and above the question at 1024×768, a 40-character type label keeping the bar thin, a failed save and Retry (its background unlike a major's, Retry inside the bar at 768×1024), a kept minor's warning chip on the scorer's read-only view (with no bar), the panel's Inspection view, the ⚙ menu's Teams…, check teams' team names on at most two lines at 1024×768 and never split inside a word at 768×1024, the marker's pill without a border of its own (screenshots of check teams at 1024×768 and 768×1024 in the test's output folder), the pad in the same type-id order in a second match after entries that would have reordered it by use, a field change with Teams… open over a match view's open question (Teams… closes and the leave question's Keep as minor is topmost), the field TV's marker colours and pixels, the admin's Violations page tabs, ⋯ then Delete and recording from the Teams tab, and the scoring-page dialog with Esc stepping back) uses 8323/5384 with the device app on 5385. `zz_seasonRankings.spec.ts` runs last for the same
reason as `z_sessionSchedule.spec.ts`.

`playwright.config.ts` uses `channel: "chrome"` — the machine's installed
Google Chrome — rather than Playwright's own managed Chromium download,
because `npx playwright install` fetches its browser build from
`cdn.playwright.dev`, which stalls or times out on restricted-network
sandboxes (confirmed in this project's own dev environment) even though
small requests to the same host succeed. This means `npm run test:e2e`
needs Google Chrome installed on whatever machine runs it, but needs no
separate `playwright install` step. If your machine doesn't have Chrome
and does have normal internet access, switch `channel: "chrome"` back to
the default (remove the `channel` option, then run
`npx playwright install chromium` once).
