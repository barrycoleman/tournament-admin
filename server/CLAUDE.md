# Server-specific instructions

This is the core tournament server: FastAPI + SQLAlchemy 2.0 + SQLite,
one process and one database file per event. The full architecture is in
`../docs/superpowers/specs/2026-08-28-core-server-plugin-architecture-design.md`;
the root `../CLAUDE.md` has the project-wide constraints (no brand names,
mandatory testing policy) that apply here too.

## Local development

```bash
cd server
python3 -m venv .venv
source .venv/bin/activate
pip install -e ".[dev]"
pytest tests/ -v
python -m tournament_server.main   # runs the dev server, LAN-reachable on port 8000 (or the next free port)
```

## Layout

- `models/` — one SQLAlchemy model per file, one table each.
- `schemas/` — Pydantic request/response schemas, one file per resource,
  matching the `models/` file it serves.
- `routers/` — one FastAPI `APIRouter` per resource.
- `audit.py` — the only place that knows how audit logging works. It
  hooks in generically via SQLAlchemy mapper events
  (`after_insert`/`after_update`/`after_delete` on `Base`, with
  `propagate=True`), so a new model defined anywhere automatically gets
  audited — nothing needs to call into `audit.py` by hand.
- `db.py` — the SQLAlchemy `Base`, engine/session-factory helpers, and
  `init_db()`. Every model module does `from tournament_server.db import Base`.

## Plugin system

A plugin is a folder — `plugins/<games-or-schedulers>/<name>/` —
containing `manifest.json` (`name`, `version`, `kind`, `display_name`) and
`plugin.py`. Two plugin kinds exist, sharing one generic registry
(`plugin_registry/loader.py`'s `PluginKind`, `load_plugin`,
`discover_plugins`): a **game** plugin (`kind: "game"`, folder
`plugins/games/<name>/`) must define eight module-level functions —
`match_format`, `scoresheet_schema`, `calculate_score`, `validate`,
`rank_teams`, `skills_types`, `skills_scoresheet_schema`, `calculate_skills_score` (see
`GAME_PLUGIN_KIND` for the authoritative list, and
`tests/fixtures/plugins/games/example-game/plugin.py` for a complete
working example); a **scheduler** plugin (`kind: "scheduler"`, folder
`plugins/schedulers/<name>/`) must define one — `generate_schedule` (see
`SCHEDULER_PLUGIN_KIND`, and `plugins/schedulers/simple_random/plugin.py`
for a complete working example).

Skills challenges: `skills_types()` returns the game's skills types as `[{"key", "label", "run_seconds"}]` in tie-break priority order. Keys are unique, match `^[a-z0-9_]+$`, and must not be `overall` (the rankings tab that sums every type). An empty list means the game has no skills. `skills_scoresheet_schema(skills_type)` and `calculate_skills_score(skills_type, scoresheet)` take the type key. Conformance checks the types' shape, then each type's schema and its scoring (an int, deterministic on the defaults sheet), and skips the per-type checks for an empty list. `run_seconds` is a positive integer (the length of one run of that type) and the conformance tool requires it. `services/skills.run_seconds(plugin, type)` returns None for a plugin that does not give it, and starting a timer for such a type is a 409 "This skills type has no run length." A type entry may also set an optional boolean `time_left_breaks_ties`: when true, the time left (whole seconds, recorded only when a run was ended early; a missing one counts 0) is the last tie-breaker for that type's rankings tab and, summed over opted-in types, for the overall tab; it never outranks any score comparison. A game's `match_format()` may likewise set an optional boolean `finals_time_left_breaks_ties`: for score-chase finals, equal scores are then ordered by more time left before the seed. Conformance rejects a non-boolean for either key. The sample game has `autonomous` then `driver`, each a single `score` counter and each 60 seconds.

Inspection checklist: a game plugin may define `inspection_checklist()` returning `[{"key", "text"}]`, the items a robot is checked against. Keys match `^[A-Za-z0-9_-]+$` and are unique; text is 1 to 200 characters; no other fields. An empty list means "no game list". The function is optional and is not in `REQUIRED_GAME_PLUGIN_FUNCTIONS`; `services/inspection_checklist.game_checklist(plugin)` returns the list, or None for no plugin, no function, an empty list or a malformed one (logged). Conformance checks `inspection_checklist() shape` only when the function is present.

Violation types: a game plugin may define `violation_types()` returning `[{"key", "label"}]`, each entry with an optional `threshold` (an integer from 1 to 20, default 3), the minors-to-major count for that type. Keys match `^[a-z0-9_]+$` and are unique; labels are 1 to 60 characters and unique ignoring case; no other fields. The function is optional and is not in `REQUIRED_GAME_PLUGIN_FUNCTIONS`; `services/violation_types.game_types(plugin)` returns the list (threshold filled in), or None for no plugin, no function or a malformed list (logged). `ensure_game_types(db, plugin)` inserts the missing ones as `source="game"` rows; it runs when a game plugin is selected and at startup for the current plugin. Conformance checks `violation_types() shape` only when the function is present.

Match scope, station and autonomous winner: a main-scoresheet field may have `scope: "match"` (one value for the whole match, e.g. an autonomous winner); it is rejected in `skills_scoresheet_schema()` and for a `cooperative_score` game. `calculate_score` may take a second positional parameter, the station (`"red"`, `"blue"`, or `"solo"` for a score-chase finals run); `services/plugin_scoring.py` passes it everywhere a score is computed and one-argument plugins keep working, and conformance checks int/determinism for `"red"` and `"blue"` (plus `"solo"` for score-chase finals) when the station is taken. A head-to-head game's `match_format()` may declare `autonomous: {"winner_field", "win_point_field"}` (each optional): `winner_field` names a match-scope enum field whose options include `red`, `blue` and `tie`; `win_point_field` names an alliance-scope boolean field, the autonomous win point (AWP), worth one qualification win point per unflagged team and never counted in finals. Conformance rejects unknown keys, a non-head-to-head game, and a named field with the wrong scope, type or options. `services/autonomous.py` reads the declaration (`config`, `match_field_names`), and `GET /api/event/match-format` returns it as `autonomous` (null when absent). The shared value is kept by the server: a draft PATCH of a match item is copied into every other alliance draft that has no record (versions bumped, a `score_draft_changed` broadcast for each, done marks untouched). Submit takes the value from the drafts, then from records, then the default; a scorer whose value differs from an earlier submitted record is refused (409), while an admin's is copied into the other records. The per-alliance score route does the same with the posted match keys (refuses for a scorer, copies for an admin, comparing a record missing the key as holding the default), and a solo score-chase run that sends a non-default match item is refused (422).

One game plugin ships with the server, `plugins/games/sample_cooperative/`
("Sample Cooperative Game"): two teams per match share one score entered
as a single number (0-999), ranked by average, with seed-paired
score-chase finals and a 60-second, driver-only match. It exists so a
fresh install can select a game and build a schedule without writing a
plugin first, and as the smallest real example of a cooperative game.
A game plugin's `match_format()` may also declare an optional
`default_cycle_time_seconds`: an integer number of seconds, at least the
match length (`autonomous_seconds + driver_seconds`), that the admin UI
offers as a new round's default cycle time. The conformance tool rejects a
non-integer (a `bool` included) or too-short value; the sample game
declares 300. Real games' plugins are meant to be developed and distributed
separately and installed by zip (see below). `tests/test_sample_cooperative_plugin.py`
runs it through conformance and a full event.

The server scans both `<plugins_root>/games/*/` and
`<plugins_root>/schedulers/*/` at startup (`plugin_registry/discovery.py`)
and also accepts new plugins of either kind at runtime — `POST
/api/plugins/games` and `POST /api/plugins/schedulers` (each takes a zip
with `manifest.json` and `plugin.py` at its root — no wrapping folder). A
newly installed plugin is registered immediately; no restart is needed.
Startup discovery skips a broken plugin folder with a warning rather than
crashing; a zip upload that fails to install is rejected outright with a
409 (name already taken) or 422 (malformed).

Before distributing a plugin, its author should run
`tm test-plugin <path-to-plugin-folder>`, which checks the plugin's
contract and exits non-zero on any failure. It works for either plugin
kind, auto-detected from the plugin's manifest `kind` field: a game
plugin is checked for required functions present, schema shapes valid,
scoring functions deterministic and int-returning, and `rank_teams`
producing a clean 1..N ranking; a scheduler plugin is checked against the
`SCHEDULER_PLUGIN_KIND` contract (`generate_schedule` present and
returning a valid schedule shape). This conformance tool does not yet
check for anything beyond the contract itself (no checksums, no
capability scanning — that hardening is a separate, later phase per the
design spec's §9).

The plugin folder root is configurable via the `TOURNAMENT_PLUGINS_ROOT`
environment variable (default `./plugins`, resolved relative to wherever
the process was launched — a known packaging-phase gap, see the design
spec's §10). The registry holds at most one active version per plugin
`name`; installing a zip whose `name` is already installed is rejected
(409), and there is currently no uninstall/replace endpoint — swapping
or removing an installed plugin is a manual filesystem operation on the
plugins directory today.

Every key in a `scoresheet_schema()`/`skills_scoresheet_schema()` field
dict must be *present*, even when its value is `None` — e.g. a
non-enum field still needs `"options": None`, not an omitted `options`
key. This is what the conformance tool and the loader both check for;
see `tests/fixtures/plugins/games/example-game/plugin.py` for the
pattern every field in that fixture follows.

## Teams & divisions

A Team's `number` is unique within its event — a real
`uq_teams_event_number` constraint on `(event_id, number)`, not just an
application-level check. Every write path that can violate it (`POST
/api/teams`, `PATCH /api/teams/{id}`, and the bulk upsert below) wraps its
`db.commit()` in a `try/except IntegrityError` that rolls back and raises
a `409 Team number already in use`, so a duplicate number is never a raw
`500` — including when two concurrent requests both pass their
pre-commit lookup and only one can actually commit.

`POST /api/teams/bulk` is the roster-editing endpoint the admin UI's grid
saves through, and its contract is deliberately per-row: it always returns
`200`, with one result entry per submitted row (`created`, `updated`, or
`error` plus a message) — one bad row never fails the others, and the good
rows are still committed. A row carrying an `id` updates exactly that team
— including its `number`, so renumbering an existing team edits it in
place; the row errors if that `id` doesn't exist or its new number already
belongs to a different team. A row with no `id` (a new grid row, a CSV
upload) upserts by team **number**, so a row whose number already exists
updates that team instead of creating a second one (`number`/`name` are
stripped of surrounding whitespace before
both the lookup and the write, so a pasted `"1234A "` matches the existing
`"1234A"`). A row's `division` is matched to an existing division by name,
case-insensitively; an unknown name is that row's error, not a request
failure. A row can instead set `assign_random_division: true` to have the
server pick a division for it.

`services/team_assignment.balanced_assign` is the single implementation
behind every random assignment — the bulk endpoint's per-row
`assign_random_division`, and both scopes of the randomize endpoint. It is
not round-robin: it shuffles the teams *and* the divisions, then walks the
teams in that order assigning each to whichever division currently has the
fewest teams, counting as it goes. Starting from an already-lopsided
roster it therefore fills the small divisions first and converges sizes to
within one of each other, and the division shuffle makes ties break
randomly rather than always favoring the first-listed division.

The same file's `assign_sole_division(db, event_id)` handles the much
narrower, much more common case: whenever an event has exactly one
division, every team belongs to it — a team is never left showing as
unassigned purely because nothing explicitly picked a division for it,
which previously made that division's team count read misleadingly low
after a CSV upload or grid save. It is called from `POST /api/teams`,
`POST /api/teams/bulk`, and `DELETE /api/divisions/{id}` (which can bring
an event back down to exactly one division), plus once more from
`create_app()`'s startup self-heal so an already-affected database is
fixed on its next launch. It deliberately does not run from
`PATCH /api/teams/{id}`, so an admin's explicit `division_id: null` there
is never immediately undone by that same request — but it is not
durable: the next team creation, bulk upsert, division deletion, or
server restart silently reassigns that team back to the sole division,
since the sweep is event-wide rather than scoped to whichever request
triggered it. In a single-division event, "every team belongs to the
sole division" and "an explicit unassign stays unassigned indefinitely"
are incompatible; this codebase deliberately chose the former. Not
reachable through the admin UI today, since it hides every division
control entirely once only one division exists.

Giving every team in a single-division event a real `division_id`
uncovered a second, separate assumption: `POST /api/schedule`'s
eligible-team pool and `POST /api/finals/start`'s `captain_pick`
eligible-team count both treated `Team.division_id IS NULL` as "this team
isn't scoped to an explicit division" -- true by accident before
`assign_sole_division` existed, false afterward. The same file's
`get_sole_division_id(db, event_id)` (returns the event's only division's
id, or `None` if it has zero or more than one) lets both of those queries
treat an *omitted* `division_id` request parameter as "the event's sole
division" specifically for `Team` rows, while leaving every other
entity's `division_id` resolution (`Match`, `FieldSet`, `Ranking`,
`FinalsBracket` all key off their own request
parameter, never off a team's) and every multi-division event's behavior
completely unchanged.

`POST /api/divisions/randomize` takes a `scope`: `"unassigned"` only
touches teams whose `division_id` is null, leaving every existing
placement alone (what the "randomly assign unassigned teams" button
calls); `"all"` reassigns every team in the event from scratch, ignoring
where they currently are (what the admin UI offers after a division is
added or deleted).

Every event always has at least one division — `POST /api/event` seeds a
"Division 1" in the same transaction as event creation, so there is never
an observable window where an event exists with zero divisions.
`DELETE /api/divisions/{id}` enforces the other half of that invariant: it
409s rather than deleting an event's last remaining division. A database
that reaches this state some other way (a pre-existing database migrated
from before this invariant existed) is self-healed at server startup —
`create_app()` gives any event with zero divisions a "Division 1" of its
own, idempotently, independent of which migration path that database took
to get there — so the invariant holds for every event regardless of its
history, not just ones created after this landed.

## Sessions & check-in

`PATCH /api/sessions/{id}` (`routers/sessions.py`) is a partial update —
`label`, `session_date`, `timezone` are all optional and only the fields
actually present in the request body are written
(`SessionUpdate.model_dump(exclude_unset=True)`), so `{}` is a no-op
`200`, not a validation error. `label` may not be explicitly set to
`null` (422); `session_date`/`timezone` may, to clear them. `timezone` is
validated as a real IANA zone via `ZoneInfo` at write time here, same as
`POST /api/sessions` already does. `admin`-only, 404 if the session
doesn't exist.

`DELETE /api/sessions/{id}` (`admin`-only, 204) deletes a session and
everything scoped to it -- finals brackets, matches (with alliances and
score records), schedule generations, rankings, check-ins, playing
windows, field sets and fields -- through `services/deletion.py`, whose
`delete_matches`/`delete_finals_bracket` are the same helpers
`DELETE /api/schedule` and `DELETE /api/finals/{id}` use. It 409s if any
match in the session has a score record, so the rule is "unscored", not
"in the future"; an unscored finals bracket doesn't block it. Because an
unscored session contributes nothing to event-wide rankings, nothing is
recomputed. Deleting the event's active session clears
`Event.active_session_id` and broadcasts `active_session_changed` with
`null`. Every `SessionRead` carries a computed `has_scored_matches` so
the admin UI can disable Delete up front.

`POST /api/sessions/{id}/copy-fields` (`admin`-only, 201) takes
`{source_session_id}` and recreates that session's field sets (name and
`division_id`) and their fields, in id order, returning the new
`FieldSetRead`s. It 409s if the target session already has a field set
(no merging), 422s if the source has none or is the same session, and
404s for either unknown session.

`POST /api/sessions/{id}/participants` (`routers/participation.py`'s
`add_participant`) is a real upsert, not a bare insert: it looks up the
existing `(session_id, team_id)` row first and updates `checked_in` in
place if found, inserting only if it doesn't exist yet. Checking a team
in, then checking it in (or out) again, succeeds idempotently and leaves
exactly one `SessionParticipation` row — it used to rely on a
`UniqueConstraint` and 409 on any repeat call for the same team, which
made re-checking in an already-checked-in team (the common case at a
real check-in table) a hard error. The narrow `IntegrityError` fallback
(a concurrent request wins the insert race between this endpoint's own
SELECT and INSERT) re-queries and updates that row instead of 409ing
either — see the inline comment on that fallback for the one assumption
it still depends on (no participant-delete endpoint exists today).

This endpoint is also the one place a non-admin role can write here:
`front_desk` (see "Known, deliberate gaps" below) is gated in via
`require_admin_or_front_desk` instead of `require_admin`, specifically
and only on this endpoint — `GET .../participants`, `PATCH
/api/sessions/{id}`, `POST /api/sessions`, and every other
session/team-mutating endpoint stay `require_admin`/`require_any_role`
exactly as before. `tests/test_participation.py` and
`tests/test_sessions.py`/`tests/test_teams.py` pin both halves of this —
`front_desk` succeeding here, and 403ing everywhere else an admin-only
write lives.

## Match & scoring

An Event has at most one game plugin, chosen with `POST /api/event/game-plugin`
(`{name}`), changed the same way, or cleared with `DELETE /api/event/game-plugin`
(admin only). Choosing the current plugin again is a no-op (no reset, no
broadcast). The plugin is locked once any match or skills attempt exists
(`services/game_plugin.is_locked`, exposed as `EventRead.game_plugin_locked`);
a change or clear then returns 409 `The game plugin can't be changed after
matches are scheduled or skills attempts are recorded.` Any real change resets
every plugin-specific setting: skills challenges off with default attempts,
every session's attempt override cleared, and ranking settings back to the
`RankingRules` defaults. Both routes take `?dry_run=true`, which writes nothing
and returns a `GamePluginChangePreview` (`would_reset` counts plus
`awards_needing_attention`, each with reason `unavailable` or
`unknown_skills_type`) instead of an `EventRead`. A real change broadcasts
`game_plugin_changed` to every socket. A Match has Alliances (created together via `POST
/api/matches`), with the count determined by the game plugin's declared
`alliance_count` (every game plugin so far declares 2). Each
alliance holds one or more Teams through the `alliance_teams` join table.
`POST /api/matches/{id}/alliances/{id}/score` runs the event's plugin's
`validate()` (blocking on violations unless `force: true` is passed) and
stores the raw scoresheet as JSON — an alliance's actual score is always
*derived* via `calculate_score()`, never stored redundantly, so it can never
go stale relative to the plugin's logic. A Match becomes `"completed"` once
every Alliance has a saved `ScoreRecord`, which triggers a ranking recompute
for its session/division.

Once an alliance has a `ScoreRecord`, only an admin may change it. A scorer or referee re-submitting gets 409 "This score has already been submitted; ask an admin to correct it." Their first submission (from a paired device) is unchanged, and admin submissions still create or overwrite, including after qualification is finalized. Scorers edit drafts instead (see Live scoring); `POST …/score` stays the admin correction path. The one exception is a record the cooperative mirror created (`ScoreRecord.mirrored` is true): it was never submitted for that alliance, so a scorer or referee may submit it once, which clears the flag (see Cooperative scoring).

Win-point allocation (2/1/0 for win/tie/loss) and strength-of-schedule
(sum of opponents' current win points) are computed by the core server,
not the plugin — see `services/ranking.py`. The plugin's `rank_teams()`
only receives those pre-computed numbers plus each team's
`tiebreaker_seed` and handles the final sort/tiebreak. This is narrower
than the design spec's §5.1 prose ("win-point allocation" as something
`rank_teams` does), but matches the plugin interface actually built and
tested in Phase 2 — see that phase's plan for the reasoning.

A game plugin declares `game_model` in `match_format()`: `head_to_head`
(everything above — adversarial alliances, win/tie/loss ranking) or
`cooperative_score` (alliances share one combined outcome, no winner,
ranking is by average score — see the next section). `alliance_count`
(also declared in `match_format()`) is read everywhere a match's alliance
count matters — `POST /api/matches`, the scheduler-plugin contract, and
`POST /api/schedule`'s structural validation — instead of being hardcoded,
even though every game plugin so far declares `alliance_count: 2`.

Every list/read endpoint that's scoped to a session (`GET /api/matches`,
`GET /api/rankings`) takes an explicit `session_id` query parameter,
defaulting to `Event.active_session_id` via the shared
`deps.get_session_id` dependency when omitted.

No-show/DQ handling is per team. A score record's flagged teams live in
`score_record_teams` (`ScoreRecord.teams`; only flagged teams have a row),
and the score API takes them as `teams: [{team_id, no_show, dq}]` (a team
not on the alliance, or listed twice, is a 422; unknown fields such as the
old alliance-level `no_show`/`dq` are refused). `services/team_flags.py`
owns every rule: in practice and qualification a flagged team gets nothing
from the match (no win points, no strength of schedule, a 0 in cooperative
averages) while its partners keep the score, and the alliance scores 0 only
when every team on it is flagged; in finals one DQ zeroes the alliance and a
no-show team is carried along unless every team is a no-show. This zeroing
is core-server logic, never passed into the plugin's `calculate_score()`.

## Cooperative scoring

A `cooperative_score` match's alliances aren't adversarial — they share
one physical outcome. Submitting a score to either alliance via the
existing scoring endpoint mirrors the raw scoresheet data (not the team
flags or `sitting`) onto the match's other alliance, so both end up scored
identically unless a team is independently flagged afterward. A mirrored
copy is written with no team flags; mirroring into an existing record leaves
its team flags alone. A post-hoc DQ ruling is a second submission directly
to that alliance with `teams: [{team_id, dq: true}]` (see
`routers/scores.py`'s `submit_score`).

A record the mirror *creates* for the other alliance has `mirrored = True`;
mirroring into a record that already exists leaves its flag alone, and any
direct submission to an alliance sets it to `False`. Only a `mirrored`
record may be submitted by a scorer or referee once it exists, so the
post-hoc DQ above works from a scorer device the first time. A submission
mirrors unless every team on its alliance is flagged. A non-admin
submission that would mirror is also refused with the same 409, before
anything is written, when it would change a partner's submitted (not
mirrored) data; resubmitting identical data is allowed, and the overwrite
guard skips a partner whose teams are all flagged because its data never
counts (so scoring red after blue's DQ works from a scorer device). So once
a counting score is submitted, every change to its data needs an admin.

Qualification ranking for `cooperative_score` is average score, not
win/tie/loss — each alliance in a completed match is credited
independently to its own member teams. Ranking builds one `MatchRecord`
per team, so a flagged team gets `0` for that match while its partners and
the other alliance's teams keep the real score.
`Ranking.average_score`/`matches_played` hold this; `win_points`/
`strength_of_schedule` stay at their defaults and are meaningless for this
game model. A game plugin's `rank_teams()` receives a different
`team_results` shape depending on its declared `game_model` — see
`services/ranking.py`'s `_cooperative_session_stats` / `_cooperative_season_stats`
(the pure rules are in `services/ranking_rules.py`).

Ranking rules live in `RankingSettings` (`GET`/`PUT /api/ranking-settings`,
one row per event, shared by every division, created with defaults on first
read; `GET` also reports the event's `game_model`). They apply only to
`cooperative_score`: how a session drops a team's lowest matches (`tiered`,
the default, takes the drop allowance from the tier table on the team's
*scheduled* qualification matches; `none`; or `lowest` P), whether a no-show
or DQ zero may be dropped (separately for sessions and for the season — the
zero itself is always counted), and how the season combines matches (keep
best N, only matches a session counted, a minimum that zero-fills the
shortfall). Drops are earned only as the last scheduled matches are scored:
with 10 scheduled and P = 3, nothing drops until the 8th is scored. Every
rule is a pure function in `services/ranking_rules.py`, unit-tested in
`tests/test_ranking_rules.py`; `services/ranking.py` only gathers records and
writes rows. A `PUT` recomputes every session and season ranking
(`recompute_all_rankings`).

A session's qualification is closed with `POST
/api/sessions/{id}/qualification/finalize` (body `{"drops": {...}}`, one
drop count per played-match count; `GET .../finalize-preview` returns the
suggested drops and the blockers) and reopened with `POST
.../qualification/reopen`. Finalizing marks every qualification match that
was never scored `not_played` (it counts for nobody and is excluded from the
schedule) and applies the chosen drops per played count instead of waiting
for the last scheduled matches. It is refused (409) while a qualification
match is in progress, ended but unscored, or partly scored, or when the
session has no qualification matches. Reopen is refused while the session
has a finals bracket. Guards while finalized: `POST /api/finals/start` 409s
until the session is finalized; a `not_played` match cannot be scored or
started; creating a non-practice match, generating a non-practice round and
clearing a non-practice round of the schedule are refused. Correcting the
score of an already-completed match stays allowed.

`GET /api/rankings?event_wide=true` returns season standings (`Ranking` rows
with `session_id: null`), recomputed alongside the session ranking on every
score save and round clear, for **both** game models: head-to-head season
standings are total win points over every session's qualification matches
(nothing dropped), with strength of schedule from season win points. Finals
and practice matches never count anywhere. Each recompute *replaces* its
scope's rows, so a team with no qualifying match left has no row.

## Skills challenges

An event runs skills challenges when an admin turns them on (`PUT /api/skills/settings`, `{enabled, attempts}`). Turning them on needs a game plugin (409 "Choose a game plugin before setting up skills challenges.") with at least one skills type (409 "This game has no skills challenges."). `skills_settings` holds one row per event, created on the first save; until then reads return the defaults (off, 3 attempts per type). `attempts` maps a type key to the attempts each team gets per session (1-20; a missing type means 3). A session may override it (`PUT /api/sessions/{id}/skills`, `{"attempts": {...} | null}`, stored in `sessions.skills_attempts`, with `{}` stored as null). A type missing from the override falls back to the event setting (`services/skills_rules.effective_allowed`). `GET /api/skills/types/{key}/schema` returns one type's scoresheet fields.

Attempts are recorded with `POST /api/sessions/{id}/skills/attempts` (`{team_id, skills_type, data}`). Scorers and referees use it from a paired device, and an admin needs no device. It refuses:
- 409 while skills are off;
- 409 for a team not checked in for the session;
- 409 once the team has used the effective allowed number for that type (lowering the number keeps existing attempts);
- 422 for an unknown type or team, or for scoresheet violations.

`data` is validated against the type's schema before any plugin code runs (`skills_rules.scoresheet_violations`). A 422 lists `violations: [{field, message}]`. Attempt numbers are not stored. They are derived per team and type from `(recorded_at, id)`, so a delete moves later attempts up. Only an admin may `PUT` (re-score in place) or `DELETE` (give the attempt back) `/api/skills/attempts/{id}`. Other roles get 403 "Only an admin can change a submitted skills attempt." Deleting a session deletes its attempts.

Skills rankings are never stored. `GET /api/skills/rankings?tab={overall|<type>}` with exactly one of `session_id` or `season=true` computes them on each request through the pure `services/skills_ranking.rank_skills`, which Awards can reuse.
- **A type tab** ranks each team's attempts of that type, best first, compared entry by entry. A missing entry ranks below 0.
- **Overall** is the sum of each type's best, tie-broken by each type's best in plugin order, then by the sums of second-best, third-best, ... as deep as the most attempts any type allows.
- **The season** uses each team's single best session (the greatest key, and the earlier session by date then id when two are equal), never a mix.
- Equal keys share a rank (1, 2, 2, 4), ordered by team number.

## Inspections

See `docs/superpowers/specs/2026-12-04-robot-inspections-design.md`.
`services/inspections.py` holds every rule; the routes are
`routers/inspections.py`.

**The checklist.** `GET /api/event/inspection` (any role) returns `{mode,
game_items | null, items}` (`items` is the effective list, empty when off);
`PUT` (admin, `{mode, items?, reset?}`, `extra=forbid`) sets `game`, `custom`
or `off`. `Event.inspection_mode` null reads as `game` when the plugin has a
list and `off` otherwise; `game` without a game list reads as `off` and
setting it is a 422. Custom items keep their keys; new ones get short random
keys. A change broadcasts `inspection_checklist_changed {}` to every socket.

**Records.** `InspectionRecord` (one per session and team, created on the
first save that stores something) has `status` (`not_started | partial |
passed | field_fail`), `checked_keys`, `notes`, `updated_at`, `updated_by`
(the device name, or "Admin"). `InspectionChange` is its history (`action`,
`status_after`, `actor`, `reason`, `at`). A team with no record reads as
`not_started` (`status_of`). Ticks are stored by key; a key no longer in the
effective list is ignored in counts and reads, and dropped on the next save.
Editing the checklist never changes a status. Deleting a session deletes its
records and history (`delete_session_inspections`, called from
`services/deletion.delete_session`); a team with a record always has a
check-in row, which already blocks deleting it.

**Routes** (`/api/sessions/{session_id}/inspections`; an unknown session or
team is a 404):
- `GET ""` (any role): `{enabled, item_count, teams: [{team_id, status,
  checked_count, updated_at, updated_by}], totals: {checked_in, passed,
  partial, not_started, field_fail}}`, only teams checked in for the session,
  by team number (natural order). Still listed when inspection is off.
- `GET "/{team_id}"` (inspector, scorer, referee, front desk, admin): the
  record with `checked_keys`, `notes` and `history` (newest first).
- `PUT "/{team_id}"` (`device_auth.require_inspection_actor`: an admin, or a
  paired inspector device), `{action: partial | complete | cancel,
  checked_keys, notes (max 2000)}`, `extra=forbid`. Refused 409 "Inspection is
  off.", 409 "This team isn't checked in for this session.", 422 "Tick every
  item before completing." (complete without every current key). Keys are
  filtered to the checklist and de-duplicated in checklist order. `cancel`
  sets `not_started` and clears ticks and notes; `complete` sets `passed`;
  `partial` with no ticks and blank notes sets `not_started`, otherwise
  `partial`. Every save writes one history row, except a save that leaves a
  team that was already `not_started` (or had no record) at `not_started`,
  which writes nothing. Last save wins.

`device_auth.require_field_actor` (an admin, or a paired scorer or referee,
with `require_paired_scoring_device`'s refusals) returns the name a field
action is attributed to. Every save broadcasts `inspection_changed
{session_id, team_id}` via `broadcast_for_session`. Records and history go
through the audit log as usual.

## Referee violations

See `docs/superpowers/specs/2026-12-22-referee-violations-design.md`. Rules are
in `services/violation_rules.py` (pure), queries and summaries in
`services/violations.py`, routes in `routers/violations.py`.

**Tables.** `violation_types` (label, threshold, source `game|custom`,
`archived_at`), `violations` (`level` `minor|major|yellow_card`, `type_id`,
`match_id`, `session_id`, `note` up to 500, `recorded_by`,
`recorded_by_device_id`, `recorded_at`, `escalated_from_count`) and
`team_notes` (`text` 1-1000). Violations never touch scores, rankings,
finals eligibility or the disqualified/no-show flags. Event copy carries only
`violation_types`, then seeds any game types the copy lacks.

**Game types.** `services.violation_types.ensure_game_types` runs on startup,
on choosing a game and after an event copy. It adds missing game types by
`game_key`. A game type whose label (stripped, casefolded) matches an active
type with no `game_key` adopts that row (its id, label and threshold stay;
`source` becomes `game`); one matching an active type of another `game_key` is
skipped with a warning. Type create and update run their duplicate check
under `VIOLATION_WRITE_LOCK` too.

**Counting.** The count for a team and type is the minors since the team's
latest major of that type, always computed from the entries, never stored.
`POST /api/violations` returns `{violation, escalation}`; `escalation` is
`{type_id, type_label, count, threshold}` only for a minor whose new count is
at least the threshold, else null. "Make it a major" is a `major` POST with
`escalated_from_count`; it is refused 409 "Already made a major." when the
team's count is now below that number. The check and insert run under
`services.violations.VIOLATION_WRITE_LOCK`. A minor or major needs a type (422
"A type is required."); a new entry with an archived type is 422 "That type
is archived."; an existing entry keeps its archived type on PATCH.
`session_id` is the match's session, else the active session, else null.
Unknown team, match, type, violation or note is a 404.

**Routes.**
- `GET /api/violations?team_id=&match_id=&session_id=&type_id=&level=`
  (newest first), `POST`, `PATCH /{id}` (`level`, `type_id`, `note`, same
  validation, never re-prompts), `DELETE /{id}` (204). Reads carry `can_edit`
  for the caller.
- `GET /api/matches/{id}/violations-summary`: every team in alliance then
  team order with `minors [{type_id, label, count, total, threshold}]`
  (`count` since the last major, `total` all), `majors [{type_id, label,
  count}]`, `yellow_cards`, `latest_note`, `note_count`; lists ordered by
  label.
- `GET /api/violations/summary?team_ids=1,2` (all teams if omitted):
  `[{team_id, yellow_cards, majors, minors, current_minors}]` totals
  (`current_minors`: per type, minors since the team's latest major of that
  type, summed).
- `GET/POST /api/teams/{id}/notes`, `PATCH/DELETE /api/team-notes/{id}`.
- Types: `GET/POST /api/violation-types`, `PATCH /{id}` (admin); each carries
  `use_count` (minor and major entries of that type, all teams; yellow cards
  never count).

**Permissions.** Read: admin and paired scorer or referee devices; the totals
summary also allows `display_device` (`device_auth.require_violation_summary_reader`).
Write: admin or a paired referee (`require_referee_actor`). Edit or delete: an
admin any time, the recording device within 10 minutes, else 403 "Only an
admin can change this now." Judges, front desk and inspectors get 403.

**Deletes.** Deleting matches (`services.deletion.delete_matches`) nulls
`match_id` on their violations and notes; deleting a session nulls
`violations.session_id`; deleting a team deletes its violations and notes.

Every write broadcasts `violations_changed {team_ids}`
(`routers.violations.broadcast_violations_changed`).

## Awards

Awards are defined per session (`awards`, ordered by `position`). An award is `judged` (people choose the winner) or `performance` (its winners come from a source at a placement). `scope` is `event` (one slot) or `division` (one slot per division in `division_ids`; `[]` means every division). Sources live in `services/award_sources.py`'s `SOURCES` registry: `teamwork_ranking` (stored `Ranking` rows; `basis` session or season), `finals` (the session's newest bracket for the division; score chase by `FinalsResult.rank`, provisional until complete; single elimination by the round an alliance lost in, then seed), `skills_overall` and `skills_type` (`services/skills.compute_rankings`, filtered to the division and renumbered). In a single-division event the schedule, rankings and finals carry no division id, so for the sole division `teamwork_ranking` and `finals` also match null-division rows (`award_sources._division_match`). Teamwork ranking and finals require division scope; finals require session basis. Automatic winners are computed on read and stored only when an admin finalizes the session (`sessions.awards_finalized_at`), as `award_winners` rows with origin `finalized`; judged entries and admin overrides are stored as `judged` and `override` rows. While a session's awards are finalized, every award write for it returns 409 until `POST .../awards/unfinalize`, which deletes only the `finalized` rows. Admins do everything; judges may set and clear judged slots only (`PUT/DELETE /api/awards/{id}/slots/{division id|event}`); every role can read the awards, the team history, and `GET /api/sessions/{id}/awards.csv`. The CSV prefixes `'` to any cell starting with `=`, `+`, `-`, `@`, tab or CR, so a spreadsheet shows it as text instead of running it as a formula (the same guard the admin UI's team CSV export uses). Every write broadcasts `awards_changed {session_id}` with `broadcast_for_session`. A performance award can only be created or edited when it can ever have a winner (`awards.availability_error`): a game plugin must be selected, and skills sources need skills challenges on (event-scope skills awards get their own detail); changing the game plugin lists the awards this affects in the dry-run preview.

## Finals

A game plugin declares `alliance_selection` (`captain_pick` or
`seed_pairing`) and `finals_format` (`single_elimination` or
`score_chase`) in `match_format()`. A finals pair is always exactly 2
teams, persistent for the whole finals stage, regardless of the game's
qualification-stage `teams_per_alliance` — formed once via `POST
/api/finals/start` (immediately, for `seed_pairing`) or through partner
picking (for `captain_pick`, below).

**Partner picking** (`services/alliance_selection.py`, spec
`docs/superpowers/specs/2026-11-24-finals-admin-ui-design.md` §3.3). A
`captain_pick` bracket starts `selecting_alliances` with no alliances and
`bracket_size = team_count // 2`. Eligible teams are the session and
division's ranked teams minus finals exclusions, in rank order. The captain
is the highest eligible team not on an alliance; the captain may invite any
eligible team not on an alliance that hasn't declined. One invite is open at
a time (`FinalsBracket.pending_captain_team_id` / `pending_team_id`).
Accepting forms the next alliance (seed = order formed); declining marks the
team (never invitable again, but it can still captain). Each answer is a
`FinalsPick` row (`finals_picks`: `seq`, `kind` accept|decline, captain,
team, the accepted alliance), which is what undo walks back; a cancelled
invite records nothing. The last alliance (or finishing early) sets
`in_progress` and creates the games. Endpoints, all returning
`FinalsBracketRead` (which carries `selection` while selecting) and
broadcasting `finals_changed`: `POST /api/finals/{id}/selection/invite
{team_id}`, `.../accept {team_id}`, `.../decline {team_id}`, `.../cancel`
(an admin, or a scorer or referee on a paired device, `require_paired_scoring_device` like score entry), `.../undo` and `.../finish` (admin; finish needs
no captain or no invitable team left and at least two alliances, shrinks
`bracket_size` and keeps the last rounds of `wins_to_advance`). Errors: 409
not selecting (undo once started: "Finals have started — use Start over
instead."), 409 "An invite is already open.", 409 "No invite is open.", 409
when the answer names another team, 422 for a team that can't be invited, 409
undo with nothing to undo. Every change begins with a conditional UPDATE of
the bracket row (guarded on status and the invite state) and checks its
rowcount, so two answers to one invite can't both succeed.

`POST /api/finals/start` 409s until the session's qualification is finalized.

`single_elimination` brackets use `BracketMatchup` (`id, bracket_id,
round_number, position, matchup_number, alliance_a_id, alliance_b_id,
winner_alliance_id`) for the tree — which matchup feeds which is computed
from `round_number`/`position` arithmetic (`(round, position)` feeds into
`(round + 1, position // 2)`), never stored as an explicit pointer.
Seeding uses the standard recursive tournament-bracket order
(`services/finals.py`'s `_seed_order`), with byes going to the top seeds
when `bracket_size` isn't a power of two — byes only ever occur in round
1 (a property guaranteed by `bracket_capacity` always picking the
smallest power of two `>= bracket_size`), so bracket generation resolves
them with a single forward pass into round 2, not a repeated cascade.

`matchup_number: int | None` is assigned once, sequentially, in
`generate_bracket`'s own `(round_number, position)` creation loop — round
1's matchups get the lowest numbers, on up through the single
final-round matchup getting the highest. It's what
`services/match_labeling.py`'s `match_label()` uses to label a
matchup's games as `f"F{matchup_number}-{match_number}"` (see "Match
labeling" under Scheduling below; `match_number` there restarts at 1 per
matchup, not per bracket). The column is nullable, but every bracket
generated by real code always has a real value in practice; a `None`
`routers/matches.py`'s `_to_match_read` somehow still encounters (a
database that reached this state some other way) degrades to a
matchup-number-less label rather than letting `match_label()`'s
(deliberately strict) `ValueError` 500 the whole `GET /api/matches` list.

A matchup's first game is created the instant both its sides are known
(from seeding, a bye, or an earlier matchup's winner) — `submit_score`
detects `Match.finals_bracket_id` (same as `score_chase`) and dispatches
to `services/finals.py`'s `advance_single_elimination` based on the
bracket's `format`, which counts a
series' decided games (a tie counts toward neither side) against that
round's `wins_to_advance` and creates another game, decides the matchup,
or does nothing if the last completed game wasn't the last one currently
in flight (the same score-correction safety `advance_score_chase` already
has for score-chase). `wins_to_advance` is a per-round list (`POST
/api/finals/start` accepts a single int, expanded uniformly, or an
explicit list whose length must exactly match the bracket's round count)
— e.g. `[1, 1, 1, 2]` for a bracket where every round is single-game
except a best-of-3 final.

`POST /api/finals/{id}/alliances/{alliance_id}/unavailable`
(`single_elimination` only, bracket must be `"in_progress"`) marks a
`BracketAlliance.unavailable` and resolves an immediate walkover if its
current matchup's opponent is already known (mid-series or not);
otherwise the flag is simply checked later, at the moment that matchup
would otherwise get its first game.

`DELETE /api/finals/{id}` cascades the bracket and everything it created
(alliances, matchups or results, matches/alliances/scores) — 409 once the
bracket is `"complete"`, matching `DELETE /api/schedule`'s existing
cascade-delete pattern for qualification rounds.

Starting any bracket requires at least `team_count` non-excluded ranked
teams for the session and division.

A `score_chase` bracket runs its `BracketAlliance` entrants one at a time,
worst seed to best, each as a single solo `Match` (one `Alliance`
containing both of the pair's teams — there's no opponent, unlike a
qualification `cooperative_score` match's two separate mirrored
alliances). The next run is created automatically the moment the current
one's score is submitted (`routers/scores.py`'s `submit_score` detects
`Match.finals_bracket_id` and calls `services/finals.py`'s
`advance_score_chase` instead of touching qualification rankings at all).
Final standings live in `FinalsResult` (score descending, ties broken by
the alliance's own bracket seed) — not the qualification `Ranking` table,
which has no meaning for a format with no opponent.

A finals bracket runs on exactly one `FieldSet` for its entire lifetime
(chosen at `POST /api/finals/start`, auto-defaulting when the session has
only one) — each dynamically-created run round-robins across that set's
fields via `FinalsBracket.next_field_index`, the same algorithm
`routers/schedule.py` uses for qualification, just applied one match at a
time instead of one batch at a time.

**Fixed**: `recompute_rankings`/`recompute_event_rankings` exclude both
finals matches (`Match.finals_bracket_id IS NOT NULL`) and `practice`-round
matches (`Match.round_type == "practice"`) from qualification ranking. See
`docs/superpowers/specs/2026-09-26-multi-round-scheduling-design.md`'s
Phase 1.

## Scheduling

Every Field belongs to exactly one FieldSet (`field_set_id` is required,
never nullable). FieldSets in the same session run concurrently; fields
within one FieldSet process matches sequentially — only one match is ever
active per FieldSet at a time. `POST /api/fields` auto-creates a default
`"Main Fields"` FieldSet when a session has none yet, and requires an
explicit `field_set_id` once a session has more than one (ambiguous
otherwise).

Fields and FieldSets can be renamed (`PATCH /api/fields/{id}` with
`{"name"}`; `PATCH /api/field-sets/{id}` with `{"name"}`) and deleted
(`DELETE /api/fields/{id}`; `DELETE /api/field-sets/{id}`, which deletes
the set's fields with it), all `admin`-only. A delete is refused (409)
while anything still depends on it: any `Match.field_id` pointing at the
field (or at any of the set's fields), or — checked first for a set —
any `FinalsBracket.field_set_id` pointing at the set. A refused delete
deletes nothing. Clearing the schedule (`DELETE /api/schedule`) is what
frees a field up again.

`GET /api/event/match-format` (any authenticated role) exposes the
selected game plugin's scheduling-relevant format -- `round_types`,
`teams_per_alliance`, `alliance_count`, `match_duration_seconds`
(`autonomous_seconds + driver_seconds`, the match length `POST
/api/schedule` enforces as the minimum cycle time) and the optional
`default_cycle_time_seconds` (null when the plugin doesn't declare one) --
so the admin UI's schedule form can offer real round types and sensible
default cycle times before previewing. 422 with the same message `POST
/api/schedule` uses when no game plugin is selected.

`POST /api/schedule` generates matches for a `(session_id, division_id)`
via a scheduler plugin's `generate_schedule()`, assigning every match a
real UTC `scheduled_time` by flowing it through the session's playing
windows -- see "Playing windows and round placement" below for the request
shape, placement rules, rebuilds, dry runs and overflow. The scheduler
plugin decides who plays whom and which FieldSet/time_slot each match runs
in; the core server assigns `match_number` (restarting at 1 within each
round) and the literal `field_id` afterward (round-robin within each
match's FieldSet) -- see `services/scheduling.py` for the cross-session
pairing-history query the plugin receives, and `routers/schedule.py`'s
`_validate_generated_schedule` for the structural checks (correct alliance
shape, no team double-booked within a `time_slot`) applied to whatever the
plugin returns, before anything is persisted -- the same
validate-before-persist discipline used for score submission. Every
`HTTPException` raised by `_validate_generated_schedule` (and the
scheduler-plugin call's own exception handler) names the failing round's
`round_type`, so a multi-round request's error is never ambiguous.

### Match labeling

Every `MatchRead` carries a computed, human-legible `label`
(`services/match_labeling.py`'s `match_label()`, computed at
response-serialization time inside `routers/matches.py`'s
`_to_match_read`, never stored). A non-finals match (`finals_bracket_id`
is null) uses its `round_type`'s own prefix — `P1`..`P24` for
`"practice"`, `Q1`..`Q132` for `"qualification"`, or an unknown
round_type's own first letter uppercased as a fallback for a game plugin
declaring some other value. A finals match branches on which finals
concept it belongs to: a `single_elimination` series game
(`bracket_matchup_id` set) is `f"F{matchup_number}-{match_number}"`
(`match_number` there restarts at 1 per matchup — see
`BracketMatchup.matchup_number` under Finals above); a `score_chase` run
(`bracket_alliance_id` set instead) is `f"F{match_number}"` with no
suffix, since its `match_number` is already a bracket-wide,
worst-seed-first sequential counter. `match_label()` deliberately raises
`ValueError` if a `single_elimination` game's `matchup_number` can't be
resolved (pinned by `tests/test_match_labeling.py`) — but
`_to_match_read` catches exactly that exception and degrades to a
matchup-number-less `f"F{match_number}"` label instead of letting it
escape and 500 the *entire* `GET /api/matches` list (which calls
`_to_match_read` once per match in the session).

`MatchRead.is_finals` is `true` exactly when the match belongs to a
finals bracket (`finals_bracket_id` set). Finals games share the game
plugin's ordinary `"elimination"` round type, so `round_type` alone can't
tell a schedule-generated round (which `DELETE /api/schedule` clears)
from a finals game (which it never touches); the admin UI uses this flag.

Two scheduler plugins ship in this repo, at `plugins/schedulers/`:
`simple_random` (random, no optimization) and `balanced` (avoids repeat
partner/opponent pairings and same-organization pairings using pairing
history from every session in the event, falling back to minimizing the
worst repeat count once every unique pairing is exhausted). Both are real
plugins, not core code — a custom generator can replace either by
following the same `generate_schedule` contract.

Elimination brackets are a separate, later phase — no plugin contract for
bracket progression exists yet.

## Playing windows and round placement

A session owns its playing windows: the clock times matches may run in
(`session_playing_windows`, one row per `{date, start_time, end_time}`,
zero-padded `"HH:MM"` strings, each window carrying its own real calendar
date). `GET /api/sessions/{id}/playing-windows` reads them and `PUT` of the
same path replaces them all at once; both are `admin`-only, and each
returned window also carries its resolved `start_utc`/`end_utc` (null while
the session has no timezone). `PUT` is validated by
`services/playing_windows.validate_windows`: windows are sorted by `(date,
start_time)`, each must end after it starts, no two on the same date may
overlap (one may end exactly when the next starts), and a session can have
at most 50 (`MAX_WINDOWS`) -- a 422 otherwise -- and the session must have a
`timezone` (an IANA zone name) before any window can be saved. `session_date`
is display-only and is never read for scheduling. Changing the windows never
moves a match that already exists; the planner flags those rounds instead
(`outside_playing_windows`, below).

`POST /api/schedule` takes `rounds: [{round_type, target_matches_per_team,
cycle_time_seconds}]` (at least one, no repeated `round_type`, each cycle
time at least the match length); `ScheduleGenerateRequest` forbids unknown
keys so a client still sending a removed request shape fails loudly. It 422s without a session `timezone`
or without any playing windows. Every round's scheduler-plugin call runs
first, in order, each folding its just-generated matches into the in-memory
pairing history the next round sees (`_fold_generated_into_pairing_history`);
only then are time slots placed and anything persisted.

Placement (`services/schedule_timing.py`'s `place_slots` and `place_plan`)
flows each round's time slots through the windows in order, `cycle_time_seconds`
apart: a slot starts only if a match started then would finish by its
window's end, otherwise it moves to the next window's start and spacing
restarts there. Cycle time governs the interval between distinct
`time_slot`s, not raw matches -- matches sharing a slot (several FieldSets
running concurrently) all get the identical `scheduled_time`. Each round
starts on the first whole minute after the previous round's last match
ends (`ceil_minute`); once one round runs out of room, every later slot is
unplaced. A plan as a whole starts after the division's kept matches (the
latest kept match's start plus one match length, rounded up to a whole
minute) or, with none, at the first window's start. A window cannot span
midnight on its own date; a schedule running past midnight needs a window
dated the next day. A window start in a DST gap or overlap resolves via
Python's default (`fold=0`) rather than raising.

**Rebuilding.** Listing a round that already exists rebuilds it, together
with every later round (`_rounds_to_replace`): every round after the
earliest listed one must be listed too, and none of the rebuilt rounds may
have score records (422 otherwise). The deletion and re-creation happen in
one transaction, so a failure leaves the previous schedule untouched, and
the pairing history the scheduler plugin sees excludes the replaced matches.
A rebuild therefore no longer requires a `DELETE /api/schedule` first.
`DELETE /api/schedule` (one `round_type` at a time, via `_delete_round`)
still exists: it deletes that round's Matches (and their Alliances,
AllianceTeams and ScoreRecords) and `ScheduleGeneration` row, then
recomputes the division's `Ranking` rows from whatever completed matches
remain, including other, untouched `round_type`s.

**Dry runs and overflow.** `dry_run: true` runs the whole plan -- scheduler
plugin calls, placement, the overlap safety net -- and persists nothing (no
`ScheduleGeneration`, no `Match`, no commit), so it is idempotent. The
response is `ScheduleGenerateResponse`: `fits`, `rounds` (per-round
`round_type`, `schedule_generation_id` -- null on a dry run --, `match_count`,
`slot_count`, `first_start`, and `last_end`, which is null for a round that
doesn't fully fit) and `overflow`. When the plan doesn't fit, `overflow`
(`ScheduleOverflow`) carries `unplaced_slot_count`, `unplaced_match_count`,
`over_by_seconds` (how far the plan, placed as if the last window never
ended, runs past the last window's end), `suggested_cycle_time_seconds` and
`suggested_last_window_end`. The suggested cycle time is the longest
whole-second cycle for the last listed round alone that makes the plan fit,
found by binary search (placement times never decrease as a cycle time
grows, so the search is sound); it is null if not even the match length
fits, or if the last round's cycle time is already the match length. The
suggested window end is the earliest whole-minute local end for the last
window that would fit, null if that passes midnight
(`overflow_suggestions`). A non-dry-run request that doesn't fit is a 422
naming how many matches don't fit and the first round that is short, and
creates nothing.

**What a generation records.** Each `ScheduleGeneration` stores the round's
`cycle_time_seconds` and, in `time_blocks_json`
(`schedule_timing.serialize_time_blocks`/`deserialize_time_blocks`), one
entry per playing window that round's matches actually use: the window's
`date`/`start_time`/`end_time`, the `cycle_time`, the session's `timezone`
name, and `occupied_from`/`occupied_until` (UTC ISO 8601) -- the first
match's start and the last match's start plus one match length inside that
window (`occupied_by_window`). A window holding none of the round's matches
gets no entry. A row saved before occupied windows existed has no
`occupied_from` key (`deserialize_time_blocks` leaves `occupied` out rather
than reading it as `None`) and, if it also predates the `timezone` key,
decodes as `"UTC"`; this project has never had real deployed event data, so
that default only affects test data.

`routers/schedule.py`'s `_check_no_overlap_with_prior_generations` is now a
safety net, not the primary guard: since a plan starts after the division's
kept matches it should never fire, but it still compares the new rounds'
occupied windows against every other still-live generation for the same
`(session_id, division_id)` (skipping the rounds being rebuilt), converting
both sides to real UTC instants (`block_utc_bounds`) so differing timezone
frames can't hide or fake an overlap. It exists to catch rows saved before
occupied windows existed, which fall back to their requested
`start_time`/`end_time`. The 422 names both windows in local wall-clock
time. Non-overlap is enforced **per `(session, division)`**, never globally
across a session: two divisions with disjoint FieldSets are expected and
allowed to run at the same clock time (see "Multi-division scheduling"
below).

**The planner view.** `GET /api/schedule/rounds?session_id=&division_id=`
(`admin`-only) returns `ScheduleRoundsRead` for the admin UI's Schedule tab:
the scope's rounds in chronological order of their first match, each with
`round_type`, `target_matches_per_team` and `cycle_time_seconds` (from the
round's latest generation, null if none), `match_count`, `scored_count`,
`first_start`, `last_end` (the last match start plus one match length),
`locked` (the round or any later round has a scored match, since rebuilding
it would move scored matches) and `outside_playing_windows` (some match no
longer fits inside any current playing window, e.g. after the windows were
edited). The response also carries `session_last_cycle_time_seconds`, the
`cycle_time_seconds` of the session's most recently created generation in
any division, which the UI uses as one step in choosing a new round's
default cycle time.

## Multi-division scheduling

A `FieldSet` can be assigned exclusively to one `Division` via
`division_id` (set on `POST /api/field-sets`, or changed later via
`PATCH /api/field-sets/{id}`, a partial update like
`PATCH /api/sessions/{id}`: only the keys present are written, so `{}` is
a no-op, `{"division_id": <id>}` assigns, and `{"division_id": null}`
clears). `POST /api/schedule` only ever draws its
FieldSets/Fields from this assignment: a division-scoped generation
(`division_id` given) only considers that division's own FieldSets; a
no-division generation (`division_id` omitted) only considers unassigned
FieldSets. This is what lets two Divisions in the same Session each
generate their own schedule without colliding on physical fields — each
division's `time_slot` numbering is independent, and overlapping
`time_slot` values across divisions are correct and expected once their
fields are disjoint (that's parallel fields working as designed, not a
collision). Placement was already scoped per generation call; only the
FieldSet lookup itself was blind to which division a call was for.

A FieldSet's single nullable `division_id` makes true double-assignment
structurally impossible — reassigning it after the fact only affects
which *future* generation call will consider that FieldSet, never any
already-created `Match`. `POST /api/finals/start` enforces the same
guarantee as `POST /api/schedule`: an explicit `field_set_id` must have
the exact same `division_id` as the request (including `null` matching
`null` for a no-division bracket), and its own auto-select path (when no
`field_set_id` is given) is filtered by division the same way.

## Device pairing

See `docs/superpowers/specs/2026-10-13-device-pairing-design.md`. A tablet
or TV becomes a scorer, referee, judge, front-desk, inspector or display device by
being **paired**: it shows a code, an admin types the code into the admin
UI with a role and a name, and the device is signed in from then on. The
pairable roles are exactly `PAIRABLE_ROLES` (`services/devices.py`);
`admin` and `attendee` are never pairable.

**Pairing codes** live in `app.state.pairing` (`services/pairing.py`'s
`PairingStore`), in memory only, never in the tournament file, so pairing
traffic never writes the audit log or takes a backup, and a restart just
drops open codes (the device asks for a new one). A code is 6 characters
from `CODE_ALPHABET`, lives 5 minutes, and at most 50 are open at once
(opening the 51st evicts the oldest *unpaired* code first). A paired
code's token can still be collected for 60 s after the code's expiry, so a
pairing made in a code's last seconds isn't lost. `POST /api/pairing`
returns `expires_in` (seconds) alongside `expires_at`; the device counts
down from `expires_in`, never from its own clock.

```
POST /api/pairing                   — no auth; {id, code, poll_key, expires_at, expires_in}
GET  /api/pairing/codes/{code}      — admin; {code, suggested_name, expires_at}, 404 if unknown
GET  /api/pairing/{id}              — X-Pairing-Key: <poll_key>; {status: waiting|paired|expired, device_token?}
POST /api/devices/pair              — admin; {code, role, name} -> the device row (201)
POST /api/auth/device               — {device_token} -> {access_token, expires_in, device}
```

Codes are matched loosely (spaces, hyphens and case are ignored). The
`device_token` is handed over exactly once by the poll. `POST
/api/auth/device` answers 401 `This device is no longer paired` for an
unknown token, and 403 `{"detail": "This device is disabled", "status":
"disabled"|"idle", "name"}` for a device that isn't active.

The access token carries a `device_id` claim. `auth.resolve_caller` (used
by `get_caller`, so by every `require_role` route) checks a device token
against its `devices` row on **every request**: a deleted row is 401, a
disabled or idle one 403, and the role always comes from the row, never
from the token, so an admin's change applies on the device's very next
request. `last_seen_at` is written at most once a minute
(`LAST_SEEN_WRITE_INTERVAL`), and only while the device is still active,
so a request never revives an idle device; only an admin's enable does.
Signing in (`POST /api/auth/device`) and WebSocket connects are not
activity: both still check the device's status, but neither refreshes
`last_seen_at` (`resolve_caller(..., touch=False)` for sockets), since the
device app renews its token and reconnects its socket on its own and would
otherwise never go idle while left open. Pairing and enable set it.

**Status** is computed, not stored (`device_status`): `disabled` when
`disabled_at` is set, else `idle` when `last_seen_at` is at least
`events.device_idle_minutes` old (default 240, allowed 15 to 1440), else
`active`. Display devices never go idle.

**Management** (all admin-only):

```
GET    /api/devices                 — list, with computed status
GET    /api/devices/settings        — {idle_minutes}
PUT    /api/devices/settings        — {idle_minutes}, 422 outside 15..1440
GET    /api/devices/me              — any caller; the calling device's {id, name, role, status}, 404 for a non-device token
PATCH  /api/devices/{id}            — {name?, role?}; 409 on a duplicate name (case-insensitive)
POST   /api/devices/{id}/disable
POST   /api/devices/{id}/enable     — also clears idle (refreshes last_seen_at)
DELETE /api/devices/{id}            — 204; the device's next request is 401
```

Device ids are never reused (`AUTOINCREMENT`), so an unexpired access
token of a deleted device can't speak for a device paired after it.

**Scoring.** `require_paired_scoring_device` (`device_auth.py`) gates
`POST /api/matches/{id}/alliances/{id}/score` and
`POST /api/sessions/{id}/skills/attempts`: an admin needs no device; a
scorer or referee must be calling from a paired device (403 `Only a
paired device can submit scores.` otherwise), and a score is attributed to
the device's name (`ScoreRecord.submitted_by_device`).

**Audit.** `devices` is in `audit._EXCLUDED_TABLES`, so the token hash
never reaches the log. Instead pair, update (rename and role change),
disable, enable and delete each write one curated `AuditLog` entry
(`routers/devices.audit_device`, `table_name="devices"`) with the
name, role and disabled flag before and after; the idle setting writes one
too (`action="idle_setting"`, `row_pk` null, `{idle_minutes}` before and
after), alongside the generic hook's `events` update.

**Realtime.** Pairing a device and every management change broadcasts
`devices_changed` on the active-session channel. A WebSocket opened with a
device token is registered under its device id
(`realtime.register_device_socket`); disabling, deleting or changing the
role of a device closes its open sockets with code **4403**
(`realtime.DEVICE_CHANGED_CLOSE_CODE`) so the device reconnects and sees
its new state at once. A rename doesn't close them.

`realtime.send_to_device(app, device_id, event, data)` is the one way to
send to a single device: it writes only to that device's registered sockets
(`display_identify` uses it), where every other broadcast goes to a channel.

## Display groups

See `docs/superpowers/specs/2026-10-15-display-groups-design.md`. A paired
display device follows one **display group** per session; the group decides
what the TV shows. `models/display.py` holds `DisplayGroup` and
`DisplayAssignment`; the logic is `services/displays.py` and the routes are
`routers/displays.py` (plus the field-set routes below).

**Three kinds, and their lifecycle.** An `audience` group exists per field
group (`field_set_id`, named after it, `screen` starts at `logo`,
`play_sounds` default false). A `field` group exists per field (`field_id`,
no `screen`: it always runs the field display). A `pit` group is made by an
admin (`name`, nullable `division_id`, `screen` starts at
`teamwork_rankings`, optional `rotation`). Audience and field groups are
created and deleted *with* their field group or field, in the same
transaction: creating a field set or field, `POST /api/sessions/{id}/copy-fields`
for the fields it creates, and the delete routes and session deletion for the
other way (a group's assignments go with it). `ensure_all_groups`, called from
`create_app()`, creates any missing audience or field group at startup, so
tournament files from before this feature work; it is idempotent. Deleting a
division clears it from pit groups.

**`display_assignments`.** One row per `(session_id, device_id)` (unique),
pointing at a group of the same session. Only `display_device` devices can be
assigned (422). A row is dropped when its device is deleted, when the device's
role changes away from `display_device` (in every session), or when its group
is deleted.

**The screen registry** is `services/display_screens.py`: each screen key's
allowed group kinds, whether it scrolls, and a settings validator. Keys:
`match_intro`, `in_match`, `last_scored_match` (audience only),
`teamwork_rankings`, `skills_rankings`, `upcoming_matches`, `match_results`,
`schedule`, `elimination_bracket`, `logo` (audience and pit). Scrolling:
`teamwork_rankings`, `skills_rankings`, `match_results`, `schedule`.
`upcoming_matches` takes `count` (1-20, default 3) and `scope`
(`field_set` or `division`; a pit group only `division`). Every other screen
takes no settings. A rotation (pit groups only) is a list of
`{screen, settings, seconds}` with 1-20 entries and `seconds` 5-300 (default
20). An unknown key, a key not allowed for the kind, or bad settings is a 422
naming the problem. Adding a screen is a registry line, a device module
(`frontend/apps/device/src/display/screens/`) and an admin label, nothing
else on the server.

**Endpoints** (admin only unless stated; the full list is spec section 8):
`GET /api/displays?session_id=` (groups with their displays and online state,
plus unassigned displays; "online" is an open device socket),
`POST /api/displays/pit-groups` (409 on a duplicate name in the session),
`PATCH /api/displays/groups/{id}` (a field not allowed for the kind, such as
`name` on an audience group, is a 422), `DELETE /api/displays/groups/{id}`
(pit groups only; 409 otherwise), `PUT /api/displays/assignments`
(`group_id` null unassigns), `POST /api/displays/{device_id}/identify` (204,
404 for an unknown device), and `GET /api/displays/me` (display devices only,
403 otherwise: `{device, session_id, group}`, where `group` is null when
unassigned and carries `field_set: {queued_match_id, timeout_deadline}`).
`POST /api/sessions/{id}/copy-displays {source_session_id}` is refused with
409 if the target already has a pit group or an assignment, 422 if the source
is the same session or has no display setup, 404 for an unknown session. It
copies audience groups' screen, settings and sounds matched by field group
name; recreates pit groups, matching `division_id` by division name (null if
the division is gone or the event has one division); and recreates
assignments matched by field group name (audience), field group and field
name (field) or pit group name (pit), skipping devices no longer paired or no
longer displays. It returns `{unplaced: [{device_id, device_name,
source_group_name}]}` for displays whose group has no match.

**Match Control state on `field_sets`.** `queued_match_id` is the next-match
override: a plain integer, not a foreign key. `PUT /api/field-sets/{id}/queued-match
{match_id | null}` sets or clears it; the match must be on that field group
and not started (422). It is cleared when that match starts, when it gets a
complete score, and by `services/deletion.delete_matches` (schedule clear or
rebuild). `timeout_deadline` (UTC) is set by `POST /api/field-sets/{id}/timeout
{seconds}` (10-600, default 180), cancelled by `DELETE` on the same path, and
cleared by a match start; an expired deadline is simply ignored.

**The start guard and automatic switch.** `POST /api/matches/{id}/start`
refuses (409) while another match is running on the same field group (one
running match per field group; scoring another field group's match is
unaffected). On success it sets every audience group of that field group to
`in_match`, keeping its `screen_settings`, clears the override and time-out,
and broadcasts `display_changed` for each switched group and
`field_set_changed`. After the match ends the audience stays on `in_match`
until an admin picks another screen.

**Reads for the screens.** Every endpoint a screen reads allows
`display_device`. New reads: `GET /api/scores?session_id=` (each saved
alliance score with its scoresheet `data`, effective `score`, per-team
`no_show`/`dq` and `saved_at`), `GET /api/finals?session_id=&division_id=`
(the session's brackets for the division, newest first, any role) and
`GET /api/event/scoresheet-schema` (the teamwork scoresheet's fields, for
score breakdowns). `MatchFormatRead` gained `game_model`,
`autonomous_seconds` and `driver_seconds`; `MatchRead` gained
`bracket_matchup_id` and `bracket_alliance_id`; `FieldSetRead` gained
`queued_match_id` and `timeout_deadline`.

**Time.** Displays render times in the *session's* time zone, never the TV's
own: a session with no time zone shows UTC, labelled "UTC", the same as the
admin.

Tests: `tests/test_display_groups.py`, `test_display_screens.py`,
`test_displays_api.py`, `test_copy_displays.py`, `test_match_control_displays.py`
and `test_display_reads.py`, with helpers in `tests/display_helpers.py`.

## Live scoring

See `docs/superpowers/specs/2026-10-19-live-scoring-design.md`. Drafts never
count: `score_drafts`, `skills_runs`, `skills_set_timers` and `scorer_bindings`
live in `models/scoring_draft.py`, are left out of the audit log
(`audit._EXCLUDED_TABLES`), and nothing that treats "a score record exists" as
"scored" reads them. Teamwork drafts, skills runs, Submit, the whole-match
reset and the official-score route all serialise under
`services.drafts.DRAFT_WRITE_LOCK`.

**Teamwork drafts** (`services/drafts.py`, `routers/drafts.py`). One row per
alliance; a cooperative game has one shared row on the match's lowest alliance
id. `GET /api/matches/{id}/draft` returns `MatchDraftRead` (an alliance with no
draft reads as `data: {}`, `version: 0`).
`PATCH /api/matches/{id}/alliances/{aid}/draft` takes `{changes, teams?}`
(`extra=forbid`). Each item is checked alone by `item_violations`; any bad item
is a 422 `{violations}` with nothing applied. Last write wins per item by
server order; `item_meta` records the device name or "Admin" and the time, and
`version` goes up by 1. Team flags are stored under `team:<id>:no_show` and
`team:<id>:dq`. It is a 409 `SCORE_ALREADY_SUBMITTED_DETAIL` once every
alliance has a score, and a 409 for a not-played match. The score so far is
`calculate_score` with the team flags applied, and 0 when the plugin raises. A
draft or run holds only the items someone changed, so every item never touched
counts at its scoresheet default (`services/scoresheets.sheet_with_defaults`):
in the score so far, in Submit's checks, in the stored official sheet, and in a
skills run's live total and breakdown.

**Submit.** `POST /api/matches/{id}/submit` (`{force}`) locks the match row and
re-checks `is_submitted` in the transaction, so a second Submit is a 409. An
alliance with no draft is a 409 `"Alliance {id} has no draft score."` (the
scoring page asks "<alliance> has no score. Save it with zero points?" and,
on confirm, fills the defaults and submits after its queued changes flush).
Violations are a 422 `{violations: [{alliance_id, messages}]}` unless `force`.
It then writes through `services/score_submission.write_alliance_score` and
`after_scores_written`, the same path `POST …/score` uses (mirroring, per-team
flags, completion, queued override, finals advancing, rankings), deletes the
drafts and broadcasts `match_submitted`. `POST …/score` completing a match also
deletes its drafts and clears its live totals. The whole-match reset, marking a
match not played and every match deletion path delete drafts
(`delete_match_drafts`); a section reset keeps them.

**Live scores** (`services/live_scores.py`). `sessions.live_scores_qualification`
(default true; practice, qualification and skills) and
`sessions.live_scores_finals` (default false). A teamwork match is live in
`LIVE_PHASES` (`countdown_autonomous`, `autonomous`, `awaiting_driver`,
`countdown_driver`, `driver`, paused or not) and never once completed or
not played. A skills run's total is sent while its timer runs and the switch is
on; its breakdown is sent after the timer regardless of the switch, until
submit or discard. The entry points are `on_draft_changed`,
`on_match_phase_changed` (after every phase and reset broadcast, including the
auto-advance task), `on_switches_changed` and `on_skills_changed`.
`GET /api/displays/live-scores?field_set_id=` (`live_snapshot`, any role) is
the start-up and reconnect read. Displays also hide a live total by the
match's own phase, not only on `cleared`.

**Field-set purpose.** `field_sets.purpose` is `teamwork` or `skills`.
Schedule generation, finals, Match Control's reads and the audience In Match
switch use teamwork sets only. A match on a skills field is a 409 "This is a
skills field set." Changing a set to skills while it has matches is a 409
"This field set has matches."; changing it to teamwork while it has runs is a
409 "This field set has skills runs." Skills endpoints on a teamwork field or
set are a 409 "This is not a skills field." / "This is not a skills field
set."

**Skills runs and timers** (`services/skills_runs.py`,
`routers/skills_runs.py`). One `skills_set_timers` row per skills set
(`ensure_set_timer`; the type defaults to the game's first type, then the last
used) and at most one `skills_runs` row per field; the routes are in spec
§6.1. A run follows the set until its first field-level timer action
(`follows_set = false`, copying the set's state first); after that only that
field's controls move it and it may have any type. A run created while the set
timer runs gets its own timer; one created after the set ended starts the next
batch. A set Start is refused with no following run (409 "No run is following
this field set."); a type change is refused while any run exists (409 "Finish
or discard this set's runs first."). A running timer past its deadline reads
as ended. Submit re-checks the attempt limit inside the transaction, validates
with `skills_rules.scoresheet_violations`, writes the attempt with `field_id`
(now on `SkillsAttemptRead`) and deletes the run; Discard uses no attempt.
Displays may read `GET /api/field-sets/{id}/skills`.

Creating a run also refuses (409 "This team hasn't passed inspection.") a team
that isn't Passed while inspection is on (`inspections.blocks_skills`, checked in
`_create_run` after the team check and before `skills.attempt_refusal`). Only
creation is blocked: a run that exists can still be timed and submitted after a
Field fail, and the admin's manual attempts are never blocked.

Every Start counts in for `COUNT_IN_SECONDS` (3, from
`match_control.COUNTDOWN_SECONDS`) before the run clock. Internally a count-in
is the `running` phase plus `count_in_until` (and `count_in_seconds_at_pause`
while paused inside it) on `skills_set_timers` and `skills_runs`, so every
rule that checks `RUNNING` (live scores, a run created while the set runs,
field timer copying, Submit time left) is unchanged; only the read schemas
(`read_phase`) report `phase: "countdown"`, with `count_in_until` (while it
runs) and `count_in_remaining` (float seconds, while paused inside it). Start
sets `deadline = count_in_until + run_seconds`; `remaining_seconds` is the run
length during the count-in. Pause inside it keeps the rest of the count-in and
Resume restores it, so the run always gets its full length; End inside it is an
early end with the full run time left; Reset, and End or Pause after the
count-in, clear both fields. The routers call `schedule_expiry` for
`count_in_until` as well as the deadline, so clients are re-notified when the
count-in ends.

**Scorer bindings** (`services/scorer_bindings.py`, `routers/bindings.py`). One
per session and device; it belongs to its session and is not cleared when the
active session changes. `GET/PUT/DELETE /api/devices/me/binding` (scorer and
referee devices; 422 "Pick a field in the active session."),
`DELETE /api/devices/{id}/binding` (admin), and `DeviceRead.binding:
{field_id, field_name} | null`. A binding is cleared when its field is deleted.

**Role-filtered broadcasts.** `register_active_session(app, websocket, role)`
records each socket's role; `broadcast_active_session(app, event, data,
roles=…)` sends to the listed roles only (`None` means everyone, and `"admin"`
must be listed to reach admins); `send_to_devices_and_admins` carries
`scorer_binding_changed`.

Tests: `test_scoring_tables.py`, `test_field_set_purpose.py`,
`test_session_live_switches.py`, `test_realtime_roles.py`,
`test_score_submission_service.py`, `test_drafts.py`, `test_live_scores.py`,
`test_draft_submit.py`, `test_partial_sheets.py`, `test_skills_runs.py`, `test_skills_timers.py`,
`test_scorer_bindings.py`, `test_skills_attempt_field.py` and
`test_skills_display_reads.py`.

## Real-time channels and live match control

See
`docs/superpowers/specs/2026-09-11-realtime-websockets-design.md`.
Two WebSocket channels push state to clients; everything a client *does*
still goes through REST, and the socket only ever carries "this changed"
events. A client that just connected (or reconnected) refetches current
state via the existing REST endpoints — `MatchRead` already carries the
live-timing fields, so `GET /api/matches?session_id=...` is a complete
bootstrap and there is no bespoke snapshot message type.

```
GET /ws/active-session?token=<jwt>       — any authenticated role
GET /ws/session/{session_id}?token=<jwt> — admin only
```

Both are **receive-only**: the server never inspects an inbound frame,
it just drains them until the client disconnects (`routers/websockets.py`
uses the raw `receive()`, not `receive_text()`, so a binary frame is
tolerated identically rather than raising `KeyError`). Auth is the same
access token `POST /api/auth/login` issues, passed as a **query
parameter** — a browser's native `WebSocket` API cannot set custom
handshake headers, so there is no alternative. A device token is checked
against its device row on connect exactly as a request is (`resolve_caller`:
a disabled, idle or deleted device is refused with 1008, and the role comes
from the row); see Device pairing for the 4403 close. **Known, accepted
tradeoff**: that token therefore appears in standard access logs, proxy
logs and browser history in a way a bearer header would not. Not
something this phase tries to fix; a future phase wanting to close it
would need a short-lived single-use ticket endpoint.

`GET /api/time-sync` (no auth, like `/health` and
`POST /api/pairing`) returns `{"server_time": "<ISO-8601 UTC>", "boot_id": "<per-process id>"}`
so a client can measure its own clock offset and render a countdown
against absolute deadlines rather than trusting its local clock, and can
tell a restarted server from the old one (see Backups).

### Event catalog

Envelope is always `{"event": "<type>", "data": {...}}`. These names and
payload keys are the wire contract the Admin UI, scorer/tablet and Pi
display code against, so `tests/test_match_control_endpoints.py` and
`tests/test_broadcast_wiring.py` assert every one of them over a real
`TestClient` WebSocket connection — a typo in a name or key must fail a
test, not ship silently.

Match-control events (payload carries the live state directly, so a
client never needs a REST round-trip to render a countdown tick):

- `match_phase_changed` — `{match_id, phase, phase_deadline}`. Every
  phase transition, manual or automatic, including into `ended`.
- `match_paused` — `{match_id, phase, remaining_seconds_at_pause}`.
- `match_resumed` — `{match_id, phase, phase_deadline}`.
- `match_reset` — `{match_id, phase}` (`not_started` or
  `awaiting_driver`; `phase_deadline` is implicitly null in both).

Structural events (thin — identifying info only; the client refetches
the real data from the existing REST resource, keeping one source of
truth for that richer shape):

- `score_saved` — `{match_id, alliance_id}`.
- `new_match_created` — `{match_id, session_id, division_id, field_id}`.
  Fired for schedule generation *and* for matches a finals bracket
  creates as a side effect (`realtime.broadcast_new_finals_matches`,
  which diffs the bracket's match ids before/after at each of its 4 call
  sites in `routers/finals.py`/`routers/scores.py`).
- `ranking_updated` — `{session_id, division_id, event_wide}`; when
  `event_wide` is true, `session_id` is null, matching the event-wide
  `Ranking` row's own null `session_id`.
- `active_session_changed` — `{active_session_id}`.
- `skills_settings_changed` — `{session_id}`. It is `null` for an event
  settings change (active-session channel only). It is the session's id
  for an override change (that session's channel and the active-session
  channel).
- `skills_changed` — `{session_id}`. It is sent after an attempt is
  created, edited or deleted. It goes to that session's channel and always
  to the active-session channel (via `broadcast_session` plus
  `broadcast_active_session`, not `broadcast_for_session`), because Season
  Rankings listens there.
- `qualification_status_changed` — `{session_id, finalized}` (via
  `broadcast_for_session`), on finalize and reopen.
- `awards_changed` — `{session_id}` (via `broadcast_for_session`), after any
  award write, finalize or unfinalize.
- `game_plugin_changed` — `{game_plugin_name}` (null when cleared), sent to
  every socket (active-session and every per-session channel, via
  `broadcast_all`), after the event's game plugin is changed or cleared.
- `finals_changed` — `{session_id, bracket_id}` (via `broadcast_for_session`),
  after `POST /api/finals/start`, each `POST /api/finals/{id}/selection/...`,
  `POST /api/finals/{id}/alliances/{alliance_id}/unavailable` and
  `DELETE /api/finals/{id}`. These can change finals results (a walkover, a
  deleted bracket) without creating a match, so `new_match_created` alone
  doesn't cover them; the Awards page refetches on it.
- `devices_changed` — `{}` (active-session channel only), after a device
  is paired, renamed, given a new role, disabled, enabled or deleted, and
  after the idle setting changes. It is also sent to admin sockets only
  (`broadcast_active_session` with `roles=("admin",)`) when a device's first
  WebSocket opens and when its last one closes
  (`realtime.register_device_socket` / `unregister_device_socket`), so the
  admin's Devices & displays page shows a TV's connection live. The page
  refetches on it.
- `display_changed` — `{session_id, group_id}` (active-session channel only),
  after a display group is created, changed or deleted or its displays change
  (an assignment, a move, a match start switching an audience group).
  `group_id` is null for a bulk change (copy displays). Deleting a group sends
  it with the deleted group's id, so a consumer refetches rather than looking
  the group up.
- `field_set_changed` — `{field_set_id}` (active-session channel only), after a
  field group's next-match override or time-out changes, including a match start
  or a complete score clearing them.
- `display_identify` — `{device_id}`, sent only to that device's sockets (not a
  channel broadcast), when an admin presses Identify; the device shows its name
  full-screen for 10 seconds.

Live-scoring events:

- `score_draft_changed` — one alliance's full draft (`AllianceDraftRead` plus
  `match_id`: `alliance_id, data, teams, item_meta, version, score`), to admin,
  scorer and referee sockets only, after every draft change and a whole-match
  reset (empty drafts, `version: 0`). A client applies it only when `version`
  is newer than the one it holds.
- `match_submitted` — `{match_id}`, to every socket, after a Submit.
- `live_score` — `{match_id, alliances: [{alliance_id, score}]}`,
  `{field_id, score?, breakdown?}`, `{match_id, cleared: true}` or
  `{field_id, cleared: true}`, to display and admin sockets only.
- `skills_run_changed` — `{field_set_id, field_id?}`, to admin, scorer, referee
  and display sockets, when a run is created, its timer or the set's moves, its
  draft changes, or it is submitted or discarded.
- `scorer_binding_changed` — `{device_id}`, to admins and that device, on every
  binding change.

Inspection events:

- `inspection_changed` — `{session_id, team_id}` (via `broadcast_for_session`),
  after every inspection save.
- `inspection_checklist_changed` — `{}`, to every socket (`broadcast_all`),
  after a checklist or mode change.
- `violations_changed` — `{team_ids}`, on the active-session channel to
  admin, referee, scorer and display_device sockets, after every violation or
  team-note write.
- `violation_types_changed` — `{}`, same channel, to admin, referee and
  scorer, after a type is added, edited or archived.

The active-session channel records each socket's role, so these role-filtered
events go only to the roles listed above.

Routing: `realtime.broadcast_for_session` always sends on
`session:<id>`, and additionally on `active-session` when that session
*is* `Event.active_session_id` at the moment of the call. Two events
never follow that rule: `active_session_changed` is active-session-only
(it's that channel's own meaning changing), and an **event-wide**
`ranking_updated` is likewise active-session-only — it isn't scoped to
any one session, so it goes out via `broadcast_active_session` directly
and an admin watching only a `session:<id>` channel will never see it.

### Sync-to-async bridge

Every router stays a plain sync `def` (FastAPI's implicit threadpool) —
this phase deliberately did not introduce a mix of styles. Since sending
over a WebSocket is async, `realtime.broadcast_*` bridges with
`asyncio.run_coroutine_threadsafe(coro, loop)` against a loop reference
captured in `create_app()`'s **lifespan** hook, never at `create_app()`
construction time (that runs as plain sync code before Uvicorn's loop
exists). A router therefore just gains one extra plain function call.

The practical consequence for tests: a bare, never-entered `TestClient`
never runs lifespan, so `app.state.realtime.event_loop` stays `None` and
every broadcast silently no-ops. At least one `TestClient` per test must
be entered (`with TestClient(app) as client:`). *Receiving* is not
similarly constrained — Starlette's `WebSocketTestSession` moves frames
through a thread-safe `queue.Queue`, so a connection opened on a second,
even un-entered, client still receives fine.

### Phase state machine and the timer registry

`match_control.py` holds the machine:
`countdown_autonomous → autonomous → awaiting_driver → countdown_driver
→ driver → ended`, entered at `not_started`. A game plugin declaring
`autonomous_seconds == 0` skips straight to `countdown_driver` on
`start`. `COUNTDOWN_SECONDS` is a fixed 3s constant (not
plugin-configurable — no need identified). Six endpoints on the existing
`matches` router drive it, all `require_scorer_or_referee`:
`POST /api/matches/{id}/start`, `.../start-driver`, `.../pause`,
`.../resume`, `.../end`, `.../reset`. `reset` takes
`{"scope": "section" | "full"}` as a `Literal`, so a typo is a 422
rather than silently falling through to the more destructive full reset.

Timed phases auto-advance via `_auto_advance_match`
(`routers/matches.py`), scheduled onto the same captured loop and tracked
per `match_id` in `app.state.match_timers.futures`. Three things make
that registry safe rather than merely best-effort:

- **Deadline identity.** The coroutine captures the `phase_deadline` it
  is sleeping toward *before* sleeping, and re-checks it (alongside
  `paused`) after waking. Anything that changes a match's phase out from
  under a sleeping timer — reset, end, pause/resume, or a duplicate
  transition another timer already applied — also changes or clears
  `phase_deadline`, so every stale or duplicate timer becomes a no-op
  whether or not cancellation fired in time. This is what closes the
  narrow schedule/cancel race where `cancel_auto_advance` pops an
  already-completed future just before that future installs a fresh,
  un-cancelled one.
- **Replacement cancels.** `schedule_auto_advance` cancels whatever
  future it is about to overwrite, and terminal paths in
  `_auto_advance_match` pop their own entry, so the dict doesn't grow
  for matches that simply ran to completion.
- **Nothing fails silently.** The `concurrent.futures.Future` gets a
  done-callback that logs any non-cancellation exception (stdlib
  `logging`, module logger) — nothing else ever calls `.result()` on it,
  so without that a crash in the background coroutine would freeze the
  match in place with no log and no trace. The lookups that could
  plausibly crash it (missing `Event`, cleared/swapped game plugin) are
  guarded with a warning and a clean early return, mirroring
  `_recover_in_flight_matches`.

`_auto_advance_match` opens its DB session, reads what it needs, and
**closes it before sleeping**, then opens a fresh one after waking. A
driver period can run 100+ seconds; holding a `Session` open across that
happens to work on SQLite's default autocommit mode (a bare `SELECT`
takes no lock) but isn't something to depend on.

**Startup recovery** (`app.py`'s `_recover_in_flight_matches`, awaited
inside the lifespan hook so the loop already exists): any match not in
`not_started`/`ended` and not `paused` either gets its auto-advance
rescheduled with only the *remaining* time (deadline still ahead) or is
transitioned once immediately and broadcast (deadline already passed
while the server was down). Deliberately **one** step, not a cascade
through however many phases elapsed, and there is no "the server was
down too long, just end it" threshold — both are spec-level judgment
calls left open.

## Backups

`services/backups.py` owns backup files; see
`docs/superpowers/specs/2026-10-12-automatic-backups-design.md`. Snapshots
use SQLite's online backup API (never a file copy), are written to a
temporary name and renamed, and get the tournament file's permission bits.
Names are `<stem>-<YYYY-MM-DD>-<HHMMSS>-<reason>.db` (local time, `-2`... on
a same-second clash). The folder defaults to `backups/<stem>/` next to the
tournament file; a custom one lives in the picker config's `backup_dirs`
(not in the tournament file, so a restore never reverts it).
`PUT /api/backups/folder` refuses (422) a relative path, a folder that can't
be written, a folder where `chmod` to the tournament file's mode fails (a
FAT/exFAT stick can't keep backups private, and every snapshot would fail),
and a folder that is one of the picker config's `allowed_directories`
(backups would show up as tournaments). When a `BackupManager` starts it
deletes stale hidden `.<stem>-*.partial` files left by an interrupted
snapshot; `list_backups` skips a file pruned between listing and `stat`.

`app.state.backups` (`BackupManager`) holds the last backup, the last
error and the newest `audit_log` id seen; a lifespan task checks every 5
minutes and snapshots only when that id grew (a restart alone takes none).
Only the newest 50 `interval` snapshots are kept. Risky steps call
`request.app.state.backups.snapshot_quietly("before-...")` after their checks
and before their first write; `snapshot_quietly` catches every exception
(not just `BackupError`), records it in `last_error` and logs it, so a risky
step never 500s on a backup problem (`snapshot()` itself still raises).
Admin-only routes: `GET/POST /api/backups`, `PUT /api/backups/folder`,
`POST /api/backups/{filename}/restore`.

A restore checks the backup (`PRAGMA quick_check` plus the same schema
comparison as `ensure_schema_current`, opened with `?mode=ro&immutable=1`),
takes a `before-restore` snapshot, writes `pending_restore` (with a
`requested_at` timestamp) to the picker config and restarts;
`main._startup()` swaps the file in before anything opens it and removes
the old `-wal`/`-shm` first (`replace_database`). Startup ignores a
`pending_restore` older than 120 s (`PENDING_RESTORE_MAX_AGE_SECONDS`), and
the restore clears it if the restart itself fails, so a failed restart
never leaves a restore armed. A failed swap or a stale skip also writes
`last_restore_error` (`{message, at}`) to the picker config; `GET
/api/backups` returns it once as `restore_error` and clears it, so the
Backups page can say why the data is unchanged. `GET /api/time-sync` returns a per-process
`boot_id` so the admin UI can tell the restarted server from the old one.
If the tournament file fails `quick_check` at startup, the picker app
starts in damaged mode (`GET /api/picker/damaged`, `POST
/api/picker/restore`, unauthenticated like the rest of the picker). Its
restore keeps a `-damaged.db` copy of the file (plus its `-wal` if present;
both get the tournament file's permission bits; `-2`... on a name clash, never overwriting an
earlier copy) before swapping a backup in. A locked or unreadable file
(`sqlite3.OperationalError`) is not treated as damaged.

## Database migrations

Alembic runs the schema (see
`docs/superpowers/specs/2026-09-10-database-migrations-design.md`), but
**until the first release there is exactly one migration**,
`_alembic/versions/000000000001_baseline.py`, and a model change
**edits that baseline in place** instead of adding a revision: regenerate
it with Alembic's autogenerate against an empty database (it needs
`import tournament_server.db` for `UTCDateTime`), then keep the header
docstring. Nothing has been released, so no real event data needs an
upgrade path. From the first release on, every schema change adds a real
revision after the baseline, in the same commit as the model change.

Because the baseline changes without its revision id changing,
`ensure_schema_current` compares a file's tables with the models even
when it is already at head, and refuses a mismatch
(`SchemaMismatchError`: the file was made by an older build; delete it or
start a new tournament). A file stamped at a revision that no longer
exists (made before the 2026-10-12 squash of 16 migrations into the
baseline) is restamped at head if its tables match, and refused otherwise.

`ensure_schema_current` (`migrations.py`) runs automatically on every
`create_app()` call — the real server at startup, and every test fixture
alike, since they share this one entry point. A brand-new database gets
migrated from scratch; an existing pre-Alembic database whose reflected
schema exactly matches today's models gets silently stamped at the
baseline revision (no `CREATE TABLE` re-run against tables that already
exist); a database that's genuinely behind head gets an automatic,
WAL-checkpointed, timestamped backup
(`<db_path>.pre-migration-<timestamp>.bak`) before `alembic upgrade head`
runs; and a pre-Alembic database that doesn't match anything known
refuses to start, with the same "delete the file and let it rebuild"
instruction this project has already given twice. `tm migrate` is the
same check, runnable by hand (useful for scripting or an operator who
wants to migrate before switching versions without starting the server).

Alembic is invoked entirely through its Python API (`alembic.command`),
never by shelling out to an `alembic` binary, and migration
scripts/config are addressed via `importlib.resources` rather than a
path built relative to `__file__` — both deliberate choices so this
works unchanged once PyInstaller packaging (a separate, later phase)
exists, without needing rework then. `tests/test_alembic_drift.py` is
the guard against migrations and models silently diverging: it asserts
that applying only the checked-in migrations produces a schema
byte-for-byte identical (via Alembic's own autogenerate-diff machinery)
to what `Base.metadata` declares — this is what fails, loudly, if a
model changes without the baseline being regenerated (or, after the
first release, without a matching migration).

## Network binding and discoverability

`python -m tournament_server.main` binds to `0.0.0.0` (all interfaces,
including loopback), not `127.0.0.1` — required by this project's own
LAN-connected-device architecture (scorer tablets, Pi displays), which
loopback-only binding directly contradicted. `TOURNAMENT_HOST`/
`TOURNAMENT_PORT` env vars override the defaults (`Settings.host`/
`Settings.port`, `settings.py`). If the configured port is taken,
`network.py`'s `find_free_port` probes the next 10 ports in sequence
before giving up with a clear `ERROR: no free port in <range> on <host>`
(printed to stderr, non-zero exit) — no raw socket traceback. The actual
bound port (after probing) is threaded into `create_app(port=...)` so
`app.state.port` always reflects reality, never the configured default
alone.

`GET /api/server-info` (admin-only) reports `{"port", "addresses"}` —
`addresses` is this machine's own non-loopback, non-link-local IPv4
addresses (`network.py`'s `enumerate_lan_addresses`, via `psutil`'s
`net_if_addrs()`), with common virtual/container/VPN adapters (`docker*`,
`br-*`, `veth*`, `tun*`, `tap*`, `vmnet*`, `virbr*`, `utun*`, `ppp*`,
`vboxnet*`, `zt*`) filtered out by interface name, and any interface
`psutil`'s `net_if_stats()` flags as loopback dropped too, aliases
included (`lo:<label>` is judged by `lo`), since a private address added to
the loopback interface reaches no other device — a plain
loopback/link-local IP-range filter isn't enough, since a Docker bridge
or an active VPN tunnel both present as ordinary private-range IPv4
addresses that plain range-filtering can't tell apart from the real
venue LAN interface (verified against this project's own dev machine,
which has both). `psutil` was picked over a stdlib-only approach
(hostname-based lookup) specifically because the stdlib approach fails
outright on the common Debian/Ubuntu default of mapping the hostname to
`127.0.1.1` in `/etc/hosts` — not a rare edge case. The admin's Devices
& displays page shows one QR code per address, linking to `/pair` on the
port the admin page itself was reached on (equal to `port` in production;
the dev server's port in development) — filtering
is still best-effort and can occasionally miss or include the wrong
interface on an unusual setup.

## Serving the admin UI

`create_app()` serves the built admin UI (`frontend/apps/admin/dist/`,
built separately via `npm run build` — see `frontend/CLAUDE.md`) as
static assets from the same process and port as the API, with an
SPA-fallback route for client-side routing. This is entirely additive
and gated: if the resolved static directory doesn't exist,
`create_app()` mounts nothing extra and behaves exactly as before (no
frontend built yet is the normal state for a fresh checkout, and every
existing test relies on this no-op path still working).

**Build both apps for a deployment.** A self-hoster must build the admin
app *and* the device app (`npm run build` from `frontend/`, which builds
every workspace app, or `npm run build` in `frontend/apps/admin` and in
`frontend/apps/device`). With only the admin app built, `/pair` still
redirects to `/device/`, which then 404s, so no device can pair.

Resolution order: `static_dir` passed to `create_app()`, else
`TOURNAMENT_STATIC_DIR` env var (`Settings.static_dir`), else the
computed default `frontend/apps/admin/dist` (relative to the repo root,
computed from `static_ui.py`'s own path — see `DEFAULT_STATIC_DIR` in
`static_ui.py`). The
`/assets` `StaticFiles` mount only registers if an `assets/` subdirectory
is also present (a `dist/` with only `index.html`, e.g. a partial or
custom build, degrades to "no static JS/CSS served" rather than crashing
the whole server at startup — `StaticFiles.__init__` raises if its
directory argument doesn't exist).

**Registration order matters and is not optional:** the SPA catch-all
(`GET /{full_path:path}`) is registered strictly *after* every other
route, including `/health` — Starlette matches routes in registration
order, not by specificity, so a catch-all registered earlier would
shadow `/health` and any other literal route registered after it. (An
earlier draft of this feature's plan incorrectly assumed FastAPI
prioritizes literal routes over path-converter catch-alls regardless of
order; it doesn't. `test_health_still_works_with_static_dir` in
`test_static_ui.py` pins this.) The catch-all handler also explicitly
404s on any path starting with `api/` or `ws/`, or equal to `health`, as
defense-in-depth — this does not by itself make ordering safe, it only
protects a direct call against this route if something is ever inserted
between it and the routes it must not shadow.

**The device app.** `static_ui.mount_device_ui` (called from
`create_app()` just before `mount_static_admin_ui`) serves the device app
(`frontend/apps/device/dist/`, built with base `/device/`) under `/device/`
with its own SPA fallback (`/device`, `/device/{path}` return its
`index.html`; `/device/assets` is a `StaticFiles` mount, only if `assets/`
exists). Resolution mirrors the admin UI: `device_static_dir` passed to
`create_app()`, else `TOURNAMENT_DEVICE_STATIC_DIR` (`Settings.device_static_dir`),
else `DEFAULT_DEVICE_STATIC_DIR`. `GET /pair` always answers a 307 to
`/device/`, so a TV only types a short address (see "Device pairing"). The
admin catch-all 404s for `device` and `device/...`, so a missing device
build never serves the admin app at a device address. Picker mode
(`create_picker_app`) does not mount the device app.

Because `frontend/apps/admin/dist/` may already exist in a working
checkout (from a prior `npm run build`), a plain `create_app()` call with
no explicit override can serve the real built UI even in contexts (like
a quick local test or REPL session) where that isn't expected — there is
no dedicated CI pipeline yet that pins a clean, no-`dist` checkout state.

## Starting an event from a previous one

`POST /api/event` takes an optional `copy_from` (`source_id`, `admin_password`,
`start_date`, `copy_teams` default false, `copy_devices` default true), and
`GET /api/event/copy-sources` lists the other `*.db` files in the allowed
folders as `{id, filename, event_name, start_date, modified_at}` (name and date
read through `services/event_copy.py`'s `open_copy_source`; files it refuses are
left out). `id` is the first 16 hex chars of sha256 of the resolved path; full
paths never appear in a response. Both endpoints use one helper
(`_list_sources`), so a `source_id` only names a file the list would show
(unknown: 404). `admin_password` must match the source's own admin credential
(`verify_source_admin_password`), else 403 and nothing is created: copying
carries device tokens and other roles' hashes, and these endpoints are open
before the event exists. Both are unauthenticated and 409 once the event
exists. Create and copy run in one transaction: `CopySourceError` answers with its own status and message,
any other failure rolls back and answers 422 "That file can't be used: ...",
so after a failed copy `GET /api/event` is still 404 and a later create works.
The copy is an allow-list: every table is named in `COPIED_TABLES`,
`OPTIONAL_TABLES` or `NEVER_COPIED_TABLES`, and
`test_event_copy.py::test_every_table_is_classified` fails when a new table is
in none of them, so a table added later is never copied by accident. Put new
tables in one of the three sets deliberately.

## Password attempts

See `docs/superpowers/specs/2026-12-22-password-attempts-design.md`.
`services/attempt_limiter.py`'s `AttemptLimiter` (on `app.state.attempt_limiter`,
memory only, so a restart clears it) slows down wrong passwords on
`POST /api/auth/login` and on the old-event admin password check in
`POST /api/event` with `copy_from`. Keys are `attempt_key(request, target)`,
the client address plus `login:<role>` or `copy:<source_id>`, so one device's
misses never slow another device or another role. Five misses are free; after
that each miss means a wait of 30, 60, 120, 240, then 300 s at most. A correct
password clears the key; nothing ever locks out. `admit(key)` runs before the
password is checked: during a wait it raises `TooManyAttempts`, answered as
429 `{"detail": "Too many tries. Try again in N seconds.", "retry_after": N}`
with a `Retry-After` header (so even the right password waits); otherwise it
counts the try as a miss at once, under one lock, so tries sent together can't
slip past the limit. `record_success` clears it, and `release(key, previous)` restores the state
`admit` returned when the request failed before any password was checked (a
copy source that can't be opened), so a given-back try never starts a wait. An unknown role (422) or unknown copy source (404) never
reaches `admit`. Device sign-in and pairing codes are not limited. Under the
Vite dev proxy every client is 127.0.0.1 and shares one count.

**Forgotten admin password.** `tm reset-admin-password <event file>` (run on
the server machine; there is no network path) asks for a new password twice
without echo (`--password-stdin` reads one line instead) and calls
`services/role_passwords.set_role_password`, the same function
`PATCH /api/auth/passwords/{role}` uses: it sets the hash and the reversible
copy and signs out every admin session. It refuses a path that doesn't exist
(it never creates a file), the file `TOURNAMENT_DB_PATH` or the picker config's
`last_opened_path` names unless `--server-stopped` is given (the config keeps naming that file
after the server stops, and opening a live file has broken writes before), a
file `ensure_schema_current` refuses, and a file with no event yet.

## Tournament picker

Before any database is chosen, the process doesn't know which `.db` file
to open — that's what the picker layer (`picker_config.py`,
`picker_app.py`, `routers/picker.py`) resolves. Its own small config file
(`PickerConfig`: `allowed_directories`, `last_opened_path`) lives at
`resolve_config_path()` — `TOURNAMENT_CONFIG_PATH` env var if set, else
`~/.tournament-admin/server-config.json` — and is distinct from, and
resolved independently of, the actual tournament database path.

`main.py`'s `_startup()` calls `resolve_active_db_path()` to decide which
app to build: **explicit argument** (a CLI flag, not used by the normal
`python -m tournament_server.main` entry point) wins first, then the
**legacy `TOURNAMENT_DB_PATH` env var**, then the picker config's
`last_opened_path`. That env var predates the picker feature (it's how
every earlier phase — and `playwright.config.ts`'s shared E2E backend —
pins a fixed temp-file database) and deliberately keeps top precedence
over the picker for backward compatibility: a deployment that already
sets `TOURNAMENT_DB_PATH` keeps working unchanged and never sees the
picker at all, even after an admin uses "Switch Tournament" (that action
clears `last_opened_path`, but if `TOURNAMENT_DB_PATH` is still set in
the environment, the next restart resolves right back to it — the env
var, not the picker config, is what actually needs to be unset to make
the picker "stick"). If `resolve_active_db_path()` returns `None`
(nothing resolves), `_startup()` builds the **picker app**
(`create_picker_app()`, only `/api/picker/*` mounted, no event/game
routes) instead of the normal app.

Every picker endpoint that takes a client-supplied path
(`POST /api/picker/create`, `POST /api/picker/open`,
`GET /api/picker/tournaments`) is checked against
`is_path_allowed()` before touching the filesystem — the actual
path-traversal guard, not just a display convenience. It resolves the
candidate path (symlinks followed, `..` normalized) and requires it to
*equal or be nested inside* one of `allowed_directories`'s own resolved
entries; a path that only looks like a prefix textually (e.g.
`/data/tournaments-evil` against an allowed `/data/tournaments`) does not
pass, since containment is checked via `Path.parents`, not string
prefixing. `POST /api/picker/directories` (adding a brand-new top-level
directory — the USB-drive case) deliberately does *not* run this check
against existing entries; it's establishing a new allowed root, not
validating a path against ones already established.

Every action that changes which database the *next* boot should use
(`create`, `open`, and the normal app's `POST /api/picker/switch`) ends
the same way: write the new `last_opened_path` (or, for `switch`, clear
it to `None`) to the picker config, then schedule
`_delayed_restart()` as a `BackgroundTask` and return `202`. That
function only runs after Starlette has already handed the response back
to the client (a `BackgroundTask` starts after the response is sent,
never before) — `os.execve(sys.executable, [sys.executable, *sys.argv],
os.environ.copy())` replaces the running process's image in place. This
does **not** mean the new process inherits a live listening socket:
Python marks sockets close-on-exec by default (PEP 446), so the socket
does not survive `execve` — the restarted process gets a new PID and
calls `find_free_port` itself, rebinding fresh (safely, since
`find_free_port` probes with `SO_REUSEADDR`). What *does* survive is the
picker config on disk, which is what lets the *next* process boot
straight back into `_startup()`'s resolution logic above and land on
whichever app (picker or normal) the just-written config now implies.
There's a short `asyncio.sleep(0.25)` before the `execve` call purely to
give the response time to actually flush to the client first. The admin
UI's `useRestartPoll` (`frontend/CLAUDE.md`) is the client-side half of
riding out this gap.

`os.execve(sys.executable, [sys.executable, *sys.argv], ...)` is correct
for today's `python -m tournament_server.main` invocation, but under a
frozen PyInstaller build (this project's primary distribution target,
not yet implemented in this repo) `sys.executable` and `sys.argv[0]` are
the same path, so this construction would duplicate the first argv
element on every restart, compounding across repeated restarts. Whoever
implements PyInstaller packaging must account for this (e.g. by not
duplicating `sys.argv[0]` when `sys.frozen` is set) — not handled here,
since there's no packaging pipeline yet in this repo to test it against.

`TOURNAMENT_DEFAULT_DIR`, if set, seeds `allowed_directories` with that
one path the *first* time the picker config file is created (it has no
effect on an already-existing config) — useful for scripted first-boot
provisioning where an operator wants the picker to already show a known
directory rather than requiring an admin to add one by hand.

**Accepted risk: unauthenticated exposure window after "Switch
Tournament".** The picker app is fully unauthenticated — justified on a
first-ever boot by "nothing sensitive exists yet," but "Switch
Tournament" re-enters picker mode with real tournament files (event
data, role password hashes) still on disk in the allowlist, and
`POST /api/picker/directories` performs no containment check by design.
Combined with `TOURNAMENT_HOST` defaulting to `0.0.0.0`, anyone on the
venue LAN during that window can enumerate tournament filenames/sizes,
add arbitrary directories, and force the server to open/create a
different tournament. This is a deliberate trade-off consistent with
this project's existing single-admin-per-event, trusted-LAN deployment
model (the same threat model already accepted for the unauthenticated
`POST /api/event` bootstrap) — not an oversight. See the design spec's
discussion of this window for the reasoning and possible future
mitigations (loopback-only binding, or requiring the existing admin
password when a tournament already exists in the allowlist).

## Known, deliberate gaps in this phase

- Real authentication now exists — see
  `docs/superpowers/specs/2026-09-03-real-authentication-design.md`.
  Eight roles (`admin`, `scorer`, `judge`, `referee`, `attendee`,
  `display_device`, `front_desk`, `inspector`). All but `inspector`
  (`auth.PASSWORD_ROLES`) share one password per event until the
  Admin differentiates them; `inspector` is a paired device role only, with
  no `RoleCredential` row, and `POST /api/auth/login` and the
  `/api/auth/passwords/{role}` routes answer 422 "Unknown role" for it; every endpoint requires a bearer JWT via
  `tournament_server.auth.require_role(...)`, with `admin` always
  passing regardless of what a given endpoint's allowed-roles list says.
  `front_desk` (added for the session check-in feature) has the same
  broad *read* access every other non-admin role already has via
  `require_any_role` — its only broadened *write* access is the single
  `POST /api/sessions/{id}/participants` endpoint (see "Sessions &
  check-in" above); it's `require_admin`-gated like every other role on
  everything else (`POST /api/sessions`, `PATCH /api/sessions/{id}`,
  `PATCH /api/teams/{id}`, etc.).
  `services/role_credentials.backfill_role_credentials` is a generic
  startup self-heal (called from `create_app()`, right alongside the
  `assign_sole_division`/zero-division self-heal above) that gives any
  event database missing a `RoleCredential` row for a role in
  `auth.PASSWORD_ROLES` one, idempotently — this is what an existing,
  pre-`front_desk` database needs to gain that role without manual
  intervention, and it's written generically (iterates `PASSWORD_ROLES`, not
  hardcoded to `"front_desk"`) so the *next* role this project ever adds
  self-heals the same way for free. A backfilled role's password (both
  `password_hash` and `password_encrypted`) is copied verbatim from that
  event's current `admin` credential, mirroring `POST /api/event`'s own
  original behavior of every role starting from one shared password —
  practically, this means handing out a freshly-backfilled role's
  password without first differentiating it via Settings > Role
  Passwords effectively hands out the current admin password, so an
  admin upgrading an existing event should set a real, distinct
  `front_desk` password before relying on it to gate anything.
  The plugin-install endpoints (`POST /api/plugins/games` and
  `POST /api/plugins/schedulers`) are gated `admin`-only like every other
  write in the `plugins` router — but note this is still a
  code-execution primitive available to any admin, not a sandboxed
  install; that hardening (checksums, capability scanning) is still a
  separate, later phase per the design spec's §9.
- **Role passwords are also stored reversibly, not just hashed.**
  `RoleCredential.password_hash` (bcrypt, one-way) is still what `POST
  /api/auth/login` checks — unchanged. A second column,
  `password_encrypted`, holds the same password encrypted with a
  per-database Fernet key (`auth.py`'s `get_password_encryption_key`,
  lazily created and persisted the same way `get_signing_key` persists
  the JWT key — see `models/password_encryption_key.py`). `GET
  /api/auth/passwords/{role}` (admin-only) decrypts and returns it, which
  is what backs the admin UI's password-reveal eye icon: organizers
  running sessions weeks apart otherwise have no way to recall a role's
  password. This is a deliberate downgrade from a pure one-way-hash
  model, accepted for this app's existing trust posture (single admin,
  trusted LAN, low-stakes shared per-role passwords — the same posture
  that already accepts the picker's unauthenticated bootstrap window
  above): a leaked `.db` file now exposes recoverable plaintext
  passwords, not just hashes. `password_encrypted` is null for any
  credential whose password was last set before this feature shipped
  (there is nothing to backfill it from — a bcrypt hash can't be
  decrypted) and stays null until that role's password is next changed;
  the admin UI shows an inline explanation rather than a blank reveal in
  that case. Both `role_credentials` and the new
  `password_encryption_keys` table are excluded from audit logging
  (`audit.py`'s `_EXCLUDED_TABLES`) for the same reason `signing_keys`
  already is.
- A Team belongs to at most one Division (nullable `division_id`), not a
  many-to-many relationship, as a deliberate YAGNI simplification — see
  the plan's Global Constraints for why.
- ~~In a single-division event every team keeps `division_id = NULL`
  forever~~ — fixed: `services/team_assignment.assign_sole_division` (see
  "Teams & divisions" above) keeps every team assigned to an event's sole
  division from the moment it's created (or from the moment a division's
  deletion brings the count back down to one), and the admin UI's
  division column/filter/assignment controls staying hidden in that case
  is now purely a display simplification, not a sign that the underlying
  `division_id` is meaningless. A future scheduling sub-project can safely
  assume a non-null `division_id` in a single-division event, though the
  admin UI itself still never surfaces it as a distinct choice.
- No automated cleanup of `.pre-migration-*.bak` backup files — they
  accumulate; an operator deletes old ones manually. `alembic downgrade`
  is not a supported, tested rollback path — the pre-migration backup is
  the recovery mechanism for a bad migration, not a scripted downgrade.

## Testing

Most tests use the `client` fixture from `conftest.py`, which builds a
fresh `FastAPI` app against a fresh temp-file SQLite database (and an
isolated temp `plugins_root`) per test — never a shared or mocked
database. The fixture also pre-seeds the `example-game` game plugin and the
`simple_random`/`balanced` scheduler plugins into that `plugins_root`
before the app starts, so all three are discoverable at startup like real
installed plugins — tests that need a *different* starting registry state
(e.g. an empty one, or one containing a specific other plugin) should
build their own `create_app()`/`TestClient` instance directly rather than
relying on `client`, the way `test_list_game_plugins_discovers_at_startup`
in `test_plugins_router.py` already does. Follow the `client` pattern for
anything else exercising the HTTP API: real calls through `TestClient`,
real temporary files underneath.

The `client`/`cooperative_client`/`captain_pick_client` fixtures are an
`_AutoAuthTestClient` (see `conftest.py`): on a `POST /api/event` call, if
the request body has no `password`, it silently injects a fixed test
password before sending — which is what lets every pre-existing test
that predates real authentication keep calling `client.post("/api/event",
json={"name": ...})` unchanged. The moment that call succeeds (201), the
fixture transparently logs in as `admin` and pins `Authorization: Bearer
<token>` on that client instance for every request after that — so every
test using these fixtures is implicitly acting as Admin from event
creation onward, with no explicit login call visible in the test body. A
test that needs a different role, no token at all, or to exercise the
bootstrap/login flow itself should not rely on this fixture — build a raw
`TestClient` instead and use `tests/auth_helpers.py`'s `login_as`/`bearer`
helpers to authenticate as whatever role the test actually needs.

`GET /health` is intentionally the only HTTP endpoint with no auth
dependency at all (it's defined directly in `app.py`, not through a
router, and returns only a static status) and is deliberately absent
from the design spec's authorization table — a benign exception, not a
gap.

The `plugin_registry` subpackage also has plain unit tests (e.g.
`test_plugin_manifest.py`, `test_plugin_loader.py`,
`test_plugin_conformance.py`) that call its functions directly against
fixture plugin folders in `tests/fixtures/plugins/games/`, with no
`client`/`TestClient` involved — appropriate for logic that doesn't
touch the HTTP layer at all.
