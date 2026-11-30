# Scorer App (Tablet) — Design

**Status:** draft, 2026-11-27.

**Builds on:** live scoring (`2026-10-19-live-scoring-design.md`, which built the drafts, skills runs, bindings, timers and the shared scoring page this app reuses), per-team DQ/no-show (`2026-10-08-per-team-dq-no-show-design.md`), skills challenges (`2026-10-08-skills-challenges-design.md`), device pairing (`2026-10-13-device-pairing-design.md`) and finals (`2026-11-24-finals-admin-ui-design.md`, whose partner-picking screen already lives in the scorer app).

## 1. Who and why

A scorer is a volunteer, usually an adult and sometimes a student. They may or may not be a qualified referee. They hold a paired tablet (the device app in scorer or referee role) and score teamwork matches or skills runs. Today a paired scorer tablet shows only "Paired as …" and, during finals, partner picking. Every score has to be typed in on the admin app.

The goal: a volunteer with no training can pick up a tablet, say which field they're on, and score match after match, or team after team in skills. The teams check and agree each score before it's submitted, and the scorer never needs the admin to move on.

### How events are staffed (all must work)

- **One scorer per field.** The scorer stays on their field. After each submit the tablet moves to the field's next match.
- **Leapfrogging.** For example, three fields and two scorers. Each scorer takes alternate matches and walks to whichever field is next.
- **Red and blue split.** Two scorers share one match, one scoring red and one scoring blue. Either of them submits once both are done.
- **Skills.** A scorer at a skills field takes one team at a time.
- **Scorer as field starter.** The scorer often runs the clock too: start, end early and reset.

### Goals

- A field choice ("my field") that the tablet remembers for the session, asked for up front and changeable any time.
- Teamwork: match list → check teams → score with clock → review with teams → submit → next match.
- Skills: pick team → see runs left and scores → pick run type → field timer → score → review with team → submit → next team.
- Per-team No-show and DQ on the tablet.
- Once submitted, a scorer can't change a score. Only an admin can.
- The time left when a match or run is ended early is kept with the score, shown on review and in results, and usable by a game as a tie-breaker.
- English and Chinese for every new string.

### Non-goals

- Referee violations (a separate piece, see the memory notes on referee violations).
- A score-reveal flow on TVs (the "send to results" moment).
- Queueing teams to fields.
- Locking a match to one tablet. Two tablets on one match is a supported case, not a conflict.
- Offline-first storage across reloads. The existing in-memory queue and "Offline, changes not saved yet" banner are enough.

### Anti-goals

- A scorer screen that needs reading or training to use. Big targets, one decision per screen.
- Any path where a scorer can alter a submitted score.
- Any real-world competition brand or product name in code, strings or docs (repo rule).

## 2. Decisions taken with the owner

1. **My field.** The tablet asks "Which field are you on?" the first time it opens in a session. The choices are every field in the active session, teamwork and skills, plus "I move around (no field)". The current choice shows in a top bar on every screen. Tapping it, or "My field" in a gear (⚙) menu, changes it. It is stored with the existing binding endpoints (`PUT/DELETE /api/devices/me/binding`). "No field" means no binding, plus a per-session local flag so the question isn't asked again.
2. **Teamwork review shows the breakdown.** Each alliance's scored elements (label and value as entered), any No-show/DQ team, and the total. Teams verify against the line items.
3. **Skills has the same review step** before submit.
4. **Time left at an early end** is kept in whole seconds with the submitted score. It shows as "Stopped early: 0:07 left" on review and in results (nothing is shown when the clock ran out). Games can use it to break ties (§6).
5. Whole seconds are precise enough.
7. **Skills time tie-break comes last:** only after every existing score and attempt comparison is still tied.
8. **Red/blue split has "done" marks.** A tablet scoring one colour marks that colour done; the other tablet sees it, and Submit warns if a colour isn't marked done (§3.4, §5.4).
6. Submitted scores are final for scorers. Only an admin can change them.

## 3. Screens

Every scorer screen has a **top bar**: the field choice ("Field 2 ▾" or "All fields ▾"), the offline banner when relevant, and ⚙. The ⚙ menu holds My field, Language and the device name. Language and the device name already exist on the home screen and move here.

Finals partner picking (`PickingScreen`) keeps priority over everything below while a bracket is selecting, as today.

### 3.1 Field question

Shown when the active session has no binding for this tablet and no local "no field" flag for that session. It lists teamwork fields grouped by field set, then skills fields grouped by set, then "I move around". It is shown again if the binding is cleared (`scorer_binding_changed`, for example by an admin or a field delete). When there's no active session, it shows "Waiting for the organiser to start a session".

### 3.2 Teamwork: match list

- **With a teamwork field:** that field's matches in the active session, in schedule order. Each shows its number, its teams and a status: *not started*, *being scored*, or *done*. The **next** match is highlighted: the first not-done match on the field that isn't being scored by another tablet. "Other fields…" shows the full list.
- **Without a field:** every not-done match in the session, in schedule order, with its field. The next not-done match nobody is scoring is highlighted. A "Show done" toggle reveals submitted matches (read-only).
- **Being scored** means another device has the match open right now (§5.1). Drafts have no owner and never expire, so a draft alone doesn't count (my call); a match with a draft but nobody viewing shows *started* and can still be "next". This is what lets leapfrogging scorers skip each other's matches. The scorer can still open such a match, for example to score the other colour.
- Matches marked not played are hidden.

### 3.3 Teamwork: check teams

Match name and field, then red and blue alliances with each team's number and name and a **No-show** toggle per team. Toggling saves into the draft at once (`team:<id>:no_show`). A **"Score: Both / Red only / Blue only"** choice decides which alliance(s) the scoring page shows. It's a local view setting remembered per tablet, and doesn't change anything on the server. **"Teams are correct → Score"** goes on.

### 3.4 Teamwork: scoring

The shared `LiveScoringPage` with its clock controls (Start, Start driver, Pause/Resume, End, Reset), live merging, change flashes, the offline queue and per-team No-show/DQ. Changes for the tablet:
- It respects the Red only / Blue only choice: hidden alliances aren't rendered, but their drafts still merge.
- In Red only or Blue only view, a **"Red done" / "Blue done"** button marks that alliance's draft done. Every tablet on the match shows each alliance's state ("Blue: scoring…" / "Blue done ✓") in the header. Any later change to that alliance's items or team flags clears its done mark (my call: the mark always means "finished with what's on the sheet now"). In Both view there's no done button; the scorer is doing both.
- Its Submit button is replaced by **"Review with teams →"**.
- A match the scorer opens from "done" shows the official score read-only, with "Only an admin can change this score."

### 3.5 Teamwork: review

A large read-only score sheet for the teams to read. For each alliance (both, even in Red-only view): team numbers, each scoresheet item with its label and value, and team No-show/DQ marks. Then the alliance total, which applies flags the same way as the official score. If the clock was ended early: "Stopped early: m:ss left". Buttons: **"← Back to edit"** and **"Teams agree: Submit"**.

Submit uses the existing `POST /api/matches/{id}/submit` with its flows: plugin problems with "Submit anyway", "no score for <alliance>, save with zero?", and "Saved" when another tablet submits first. Submitting from Red only or Blue only still submits the whole match. If the other alliance isn't marked done, Submit first asks "Blue isn't marked done. Submit anyway?". If it has no draft at all, the existing "save with zero?" prompt names it. From Both view there's no done check.

### 3.6 Teamwork: saved and next

"Submitted ✓ Only an admin can change Q15 now." With a field, it shows "Up next on Field 2: Q18" and moves there automatically after 3 seconds. A "Stay here" button cancels the jump and goes to the match list. Without a field, or when the field has nothing left, it goes to the match list. The jump lands on **check teams** for the next match.

### 3.7 Skills: team list

Shown when the field is a skills field (purpose `skills`). The list shows checked-in teams for the session, searchable by number. Each shows runs left per skills type (for example "Driver 2 · Autonomous 3 left"). Teams with no runs left sink to the bottom and can't be picked. If the field already has a run (a scorer reloaded, or the admin started one), the app goes straight to that run's timer or scoring screen. A scorer without a skills binding who picks "Skills…" from the ⚙ menu or the top bar chooses a skills field first.

### 3.8 Skills: team and run type

Team number and name, then per type: runs used, runs left, best score. Below that, the team's skills total for this session (the sum of the per-type bests, as rankings define it). There's one big button per type. A type with no runs left is crossed out and disabled. Tapping one creates the run (`POST /api/fields/{id}/skills-run` with `team_id`, `skills_type`, and `follows_set: false` when the type differs from the set's) and opens the timer. "Back" before tapping uses nothing.

### 3.9 Skills: field timer

Team, type, a big countdown, and Start / Pause-Resume / End / Reset for this field. If the run follows its set's timer, the set timer is shown and the buttons act on the field only after a confirm: "This field will leave the shared timer". This matches the admin's Skills Control. **"Go to scoring →"** is always available. **"Discard run"** (with a confirm) deletes the run and uses no attempt.

### 3.10 Skills: scoring

`SkillsRunPanel`'s sheet, with a timer strip at the top showing the countdown. Tapping the strip opens the timer controls in a sheet over the page, so Reset or End never needs leaving. Scoring continues after the timer ends. **"Review with team →"** goes on.

### 3.11 Skills: review, saved, next

The same layout as §3.5 for one team: "<team> · Driver run 2 of 3", each item with its value, the run score, and "Stopped early" when it applies. **"Teams agree: Submit"** uses `POST /api/fields/{id}/skills-run/submit`. The saved screen shows the run score, the type's best and runs left, then **"Next team"** goes back to the team list. No auto-jump: the next team isn't known.

## 4. Who can change what

- The server already refuses a scorer's `POST …/score` when a score exists, and refuses PATCH and Submit after submit (409). No scorer endpoint edits a submitted skills attempt. The scorer app never offers an edit path for submitted scores.
- The cooperative mirrored record stays as it is. A cooperative match's single Submit writes both mirrored records once. That is one submission, not a change, so it fits the rule.
- A test pins the rule: every scorer/referee-role request that would modify a submitted match score or skills attempt is refused. That covers `POST …/score`, `PUT /api/skills/attempts/{id}`, `DELETE /api/skills/attempts/{id}`, draft PATCH after submit, and submit twice.

## 5. Server changes

### 5.1 Who has a match open

A lightweight presence so "being scored" works before anyone has touched a counter.
- `POST /api/matches/{id}/viewing` (scorer/referee device) records that the device has the match open. Repeat it every 30 seconds while the check-teams, scoring or review screen is open. `DELETE` the same path on leaving.
- Kept in server memory per match (device id → last seen). It expires after 75 seconds without a repeat, is not stored in the database, and is cleared on submit.
- A change emits `match_viewers_changed {match_id}` to admin, scorer and referee sockets.
- `GET /api/matches` (or a scorer-specific list, at the builder's choice) includes, per match, `has_draft` and `viewer_device_ids`. Each tablet works out "being scored by another" from `viewer_device_ids` alone; `has_draft` only drives the *started* label.

### 5.2 Time left with the score

- **Teamwork:** `matches.remaining_seconds_at_end` already holds the whole seconds left when End was pressed early. It must survive to the official result. Copy it at submit onto the match's result: a new nullable `matches.seconds_left_at_finish` (int) is set at submit (and by the admin's `POST …/score` when the clock ended early) and never cleared by a timer reset. A whole-match admin reset after submit doesn't happen in normal flow; if it does, the stored value stays until the score is corrected.
- **Skills:** add nullable `skills_attempts.seconds_left` (int). The run's own or set timer's `remaining_seconds_at_end` is copied at run submit. Admin-entered attempts may set it (an optional field on the admin skills attempt form, en and zh).
- Both are returned on the existing read endpoints, shown in the admin Matches page and Skills page, and on the TV results screens as "0:07 left" when set.
- The baseline migration is edited in place (repo convention).

### 5.3 Using it to break ties

The game plugin opts in. It is never applied unless the game says so.
- **Skills:** each `skills_types()` entry may carry `time_left_breaks_ties: bool` (default false). Owner decision: time left is the **last** tie-breaker. The existing ranking key (score, then per-type bests, then deeper attempts up to `depth`) is unchanged; time is appended as the final key element. On a type tab it is the time left of that type's best attempt (when several attempts share the best score, the one with most time left counts as best). On the overall tab it is the sum of the time left of each opted-in type's best attempt. More time ranks higher; missing counts as 0. Teams equal on everything still share a rank, as today.
- **Finals, score-chase only:** `match_format()` may carry `finals_time_left_breaks_ties: bool`. In a score-chase finals, alliances with equal scores order by `seconds_left_at_finish`. Head-to-head finals are unaffected: both sides share one clock.
- The conformance tool accepts and type-checks both keys, and the sample plugin sets neither.

### 5.4 Done marks on drafts

`score_drafts` gains `done` (bool, default false) and `done_by` (device name, nullable). `PATCH /api/matches/{id}/alliances/{aid}/draft` accepts an optional `done: bool`; any PATCH that changes items or team flags without `done: true` clears it. The draft read and `score_draft_changed` include both fields. Submit itself doesn't check `done`; the warning is the tablet's. Cooperative games (one shared draft) have no split and no done mark.

### 5.5 Nothing else new

Apart from §5.1–5.4, drafts, submit, skills runs, timers, bindings and live events are used as built. The device app gets its own small API layer for them, reusing `frontend/packages/shared/src/scoring/`.

## 6. Frontend structure (device app)

- `scorer/ScorerApp.tsx` keeps the picking-screen priority and otherwise routes between the screens in §3 with simple state, not URLs. A reload returns to the field question, or the list, or the open run for a skills field.
- New screens live in `frontend/apps/device/src/scorer/`. The review sheet (items, flags, total, stopped-early line) is a shared component in `packages/shared/src/scoring/` so the admin app can use it later.
- Review content (my call): the plugin scoresheet has no per-item point values, so the review lists each item's label and its value as entered (counts, Yes/No for toggles, the chosen option's label), then the total from the draft's `score`. Items still at their default are listed too, so teams can see "Parked: No". Per-item points would need a plugin contract addition; not in this piece.
- Tablet layout: works in landscape and portrait from 768 px wide. Touch targets at least 48 px.

## 7. Errors and edge cases

- Active session changes mid-scoring: the tablet re-reads the event and goes to the field question for the new session. An unsaved queue is still sent first.
- Binding cleared by an admin: the field question appears once the current screen is left. It never interrupts scoring.
- The other scorer submits while this one is on review: "Saved" (existing `match_submitted`), then the normal next step.
- A team's last attempt is used on another field at the same time: the submit 409 shows "This team has no <type> runs left" and offers Discard.
- The match is marked not played or deleted: "This match is no longer available", then back to the list.
- Offline: the existing banner and queue. Submit is disabled while changes are queued.

## 8. Testing

Per the repo policy: pytest for every server change, Vitest for components, Playwright for the golden paths and edge cases.

- **Server:** done marks (set, cleared by a later edit, in the read and event); viewing presence (record, repeat, expiry, cleared on submit, event, roles); `seconds_left_at_finish` set on submit after an early End, null when the clock ran out, kept through a later timer reset; `skills_attempts.seconds_left` from the run; tie-breaking with and without the plugin flag, time applied only after every existing comparison ties (skills best attempt, type tab, overall tab, score-chase finals); the conformance tool keys; the scorer-can't-change-submitted rule across every endpoint in §4.
- **Vitest:** the field question and top bar; the match list's next-match choice (own field, no field, skipping matches another tablet has open or a draft for); the Red only / Blue only view; the review sheet with flags and the stopped-early line; the skills runs-left and type-disable logic.
- **Playwright (device app):**
  - Golden teamwork path: pick field → check teams → mark a no-show → score → start/end the clock early → review shows breakdown and time left → submit → auto-jump to the next match.
  - "Stay here" cancels the jump.
  - Two tablets leapfrogging: the second tablet's "next" skips the match the first has open.
  - A red-only tablet and a blue-only tablet on one match: red marks done, blue sees it; red's Submit warns while blue isn't done; blue marks done and red submits without a warning.
  - A submitted match opens read-only.
  - Golden skills path: pick field → team → type → start timer → score via the timer strip with a reset → review → submit → next team, and the runs-left count drops.
  - A type with no runs left can't be picked.
  - Offline during scoring, then catching up.

## 9. Left to the builder

- Exact visual styling (follow the device app's existing scorer and picking screens).
- Whether match-list status comes from an extended `GET /api/matches` or a new scorer list endpoint.
