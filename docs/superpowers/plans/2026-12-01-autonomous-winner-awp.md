# Autonomous Winner and AWP Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Let a head-to-head game declare match-wide scoresheet fields (the autonomous winner, entered once), score each side knowing its colour, and name an alliance yes/no field as the AWP, which adds one qualification win point per unflagged team.

**Architecture:** Plugin contract grows three optional things: `scope: "match"` fields, a second `alliance` (station) argument to `calculate_score`, and `match_format()["autonomous"]`. The core keeps a match field's value identical in every alliance's sheet (drafts, records), calls the plugin through one station-aware helper, and adds AWP win points in `_head_to_head_stats`. The shared scoring view renders match fields once in a "Match" strip; TV result screens word the autonomous result.

**Tech Stack:** Python 3.12 / FastAPI / SQLAlchemy / pytest; TypeScript / React 19 / TanStack Query / react-i18next / Vitest / Playwright.

**Spec:** `docs/superpowers/specs/2026-12-01-autonomous-winner-awp-design.md`

## Global Constraints

- Never reference any real-world competition brand or product name anywhere (code, comments, commits, strings, file names).
- Every new user-facing string in English and Chinese (`en` and `zh` locale files of the app that shows it).
- Tests ship with the change: pytest for server, Vitest for frontend units, Playwright for UI golden paths.
- Commit trailer, exactly: `Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>`. Commit messages are plain prose describing behaviour (see `git log`), not `feat:` prefixes.
- No schema migration expected (all data is in existing JSON columns); if one is needed, edit the baseline in place (`server/CLAUDE.md` "Database migrations").
- Do not touch `server/plugins/games/example-game/` (untracked, the owner's local copy). Only the test fixture `server/tests/fixtures/plugins/games/example-game/` changes.
- Match fields and the AWP apply only to `head_to_head` games with two sides; stations are `"red"`, `"blue"`, and `"solo"` for a score-chase finals run.
- Exact copy: en `"Won Autonomous"`, `"Autonomous Tie"`, `"AWP"`, `"Match"`; zh `"赢得自动阶段"`, `"自动阶段平局"`, `"AWP"`, `"比赛"`.

## Review Focus

1. A scorer on "Blue only" changes the autonomous winner while red's tablet has the match open: red's view must show the new value within one broadcast, and neither side's done mark changes. (Task 4 server test; Task 6 unit test.)
2. An admin corrects only red's sheet on a completed match, changing the autonomous winner: blue's stored record and blue's score must follow, and rankings recompute. (Task 4.)
3. An old one-argument `calculate_score` plugin (the other fixture games, `sample_cooperative`) must keep scoring exactly as before through every path: submit, drafts, rankings, finals, `/api/scores`. (Task 1 regression test over the helper; existing suite.)
4. A team flagged DQ on a side that earned the AWP: the DQ team gets 0 from it, its partner gets the +1, and strength of schedule for opponents counts the partner's AWP. (Task 5.)
5. A finals match: the AWP toggle is absent on the tablet, admin live page, review and correction view, and the TV shows no "AWP" tag, while "Won Autonomous" still shows. (Tasks 6 and 7.)

---

### Task 1: Station-aware scoring helper, used at every call site

**Files:**
- Create: `server/src/tournament_server/services/plugin_scoring.py`
- Modify: `server/src/tournament_server/services/score_submission.py` (~line 117), `services/team_flags.py` (`effective_score`, ~line 49), `services/drafts.py` (`draft_score` ~246, `submit_match` ~381 and ~408)
- Test: `server/tests/test_plugin_scoring.py`

**Interfaces:**
- Produces: `plugin_scoring.calculate_score(plugin: LoadedPlugin, data: dict, station: str) -> int` — calls `plugin.module.calculate_score(data, station)` when the function accepts two positional parameters, else `calculate_score(data)`; result cast with `int()`. Arity found with `inspect.signature` once per module object and cached (e.g. `functools.lru_cache` keyed on the function object, or a dict keyed on `id(module)`).
- Produces: `plugin_scoring.takes_station(fn) -> bool`.
- `team_flags.effective_score(plugin, record, team_ids, *, finals)` keeps its signature; it finds the station by loading the record's `Alliance` (`object_session(record).get(Alliance, record.alliance_id)`). `drafts.draft_score` likewise uses `draft.alliance_id`'s station. `submit_match` and `write_alliance_score` already know their alliance id.

- [ ] **Step 1: Write failing tests** in `test_plugin_scoring.py`: a fake module with `def calculate_score(sheet): return 1` gets called with one arg; one with `def calculate_score(sheet, alliance): return 2 if alliance == "red" else 3` returns 2 for `"red"` and 3 for `"blue"`; a `calculate_score(sheet, alliance="red")` default counts as two-arg; result of `5.0` comes back as `int` 5. Plus an API test through the `client` fixture with a tmp plugin whose `calculate_score(sheet, alliance)` returns `100 if alliance == "red" else 7`: score a match, `GET /api/scores` shows red 100 and blue 7, and `GET /api/matches/{id}/draft` on a fresh match with drafts shows the same per side.
- [ ] **Step 2: Run** `cd server && .venv/bin/python -m pytest tests/test_plugin_scoring.py -q` — FAIL (module missing).
- [ ] **Step 3: Implement** the helper and route all five call sites listed above (and any other `calculate_score(` call `grep -rn "module.calculate_score" server/src` finds) through it.
- [ ] **Step 4: Run** the new tests, then the whole server suite: `.venv/bin/python -m pytest -q` — all pass.
- [ ] **Step 5: Commit.**

### Task 2: Plugin contract — match scope, `autonomous` declaration, conformance, match-format read

**Files:**
- Modify: `server/src/tournament_server/plugin_registry/conformance.py` (`VALID_SCOPES`, `_check_fields`, `_check_match_format`, `_check_calculate_score`, `_run_game_checks`)
- Modify: `server/src/tournament_server/schemas/event.py` (`MatchFormatRead`), `routers/event.py` (`read_match_format`)
- Create: `server/src/tournament_server/services/autonomous.py`
- Modify: `server/CLAUDE.md` (Plugin system section: one paragraph)
- Test: `server/tests/test_plugin_conformance.py` (add cases), `server/tests/test_match_format_autonomous.py`

**Interfaces:**
- Produces: `autonomous.config(plugin) -> AutonomousConfig | None`, a frozen dataclass `AutonomousConfig(winner_field: str | None, win_point_field: str | None)`, from `match_format().get("autonomous")`.
- Produces: `autonomous.match_field_names(plugin) -> list[str]` — names of `scope == "match"` fields in `scoresheet_schema()`, schema order.
- Produces: `MatchFormatRead.autonomous: AutonomousRead | None` with `winner_field: str | None`, `win_point_field: str | None`.
- Conformance rules (each its own failing message naming the field/key):
  - `VALID_SCOPES = {"alliance", "team", "match"}`; `"match"` rejected in `skills_scoresheet_schema()` and when `game_model == "cooperative_score"`.
  - `autonomous` must be a dict with only keys `winner_field`, `win_point_field` (each optional, a string); only allowed for `head_to_head`.
  - `winner_field` must name a `scope: "match"`, `data_type: "enum"` field whose `options` include `"red"`, `"blue"` and `"tie"`.
  - `win_point_field` must name a `scope: "alliance"`, `data_type: "boolean"` field.
  - When `calculate_score` takes a station (`plugin_scoring.takes_station`), determinism/int is checked for `"red"` and `"blue"`, and for `"solo"` when `finals_format == "score_chase"`; otherwise the existing one-arg check.

- [ ] **Step 1: Write failing tests**: one conformance test per rule above, each asserting the report fails with a message containing the offending name, plus one passing plugin that uses all three features; `test_match_format_autonomous.py` asserts `GET /api/event/match-format` returns `"autonomous": {"winner_field": "auto_winner", "win_point_field": "awp"}` for a tmp plugin declaring it and `"autonomous": null` for the current example-game fixture.
- [ ] **Step 2: Run** them — FAIL.
- [ ] **Step 3: Implement** the rules, `services/autonomous.py`, the schema and router field; add the `server/CLAUDE.md` paragraph (match scope, station argument, `autonomous` keys, AWP rule).
- [ ] **Step 4: Run** `pytest tests/test_plugin_conformance.py tests/test_match_format_autonomous.py -q`, then `tm test-plugin` on every folder in `server/tests/fixtures/plugins/games/` that passed before (they must still pass), then the full suite.
- [ ] **Step 5: Commit.**

### Task 3: Example-game fixture to the new shape, server test sweep

**Files:**
- Modify: `server/tests/fixtures/plugins/games/example-game/plugin.py`
- Modify: every server test that depends on the old per-alliance `auto_winner` or "+10 for both sides" (start from `grep -rln auto_winner server/tests`)
- Test: `server/tests/test_example_game_autonomous.py`

**Interfaces:**
- Consumes: Task 1 helper, Task 2 conformance.
- Produces (fixture): `auto_winner` → `scope: "match"`, `options: ["red", "blue", "tie"]`, `default: "tie"`, label `"Autonomous Winner"`; new field `awp` (`label: "Autonomous Win Point"`, `data_type: "boolean"`, `widget: "toggle"`, `scope: "alliance"`, `default: False`, every other key present as `None`); `match_format()["autonomous"] = {"winner_field": "auto_winner", "win_point_field": "awp"}`; `calculate_score(scoresheet, alliance)` = `high_balls*3 + low_balls` plus `10` when `scoresheet.get("auto_winner") == alliance`, nothing on `"tie"` or for `"solo"`; `awp` never adds points.

- [ ] **Step 1: Write failing tests** in `test_example_game_autonomous.py`: `tm test-plugin` on the fixture passes; scoring a match with `auto_winner: "red"` on both sheets gives red base+10 and blue base; `"tie"` gives both base; `awp: true` changes no score.
- [ ] **Step 2: Run** — FAIL.
- [ ] **Step 3: Change the fixture**, then run the full server suite and fix every test whose expected scores or sheets assumed the old shape. Keep each test's intent: where a test meant "red wins", give red the higher score through balls or `auto_winner: "red"`; don't weaken assertions.
- [ ] **Step 4: Run** the full server suite — all pass.
- [ ] **Step 5: Commit.**

### Task 4: One shared value for match fields — drafts, Submit, per-alliance score route, solo runs

**Files:**
- Modify: `server/src/tournament_server/services/drafts.py` (`apply_patch`, `submit_match`), `routers/drafts.py` (broadcast every changed draft), `services/score_submission.py` (`write_alliance_score`), `routers/scores.py` (`submit_score`)
- Test: `server/tests/test_match_fields.py`

**Interfaces:**
- Consumes: `autonomous.match_field_names(plugin)` (Task 2), station from `Alliance.station`.
- Produces: `drafts.apply_patch(...)` now returns `list[ScoreDraft]` (the target draft first, then every other alliance draft it changed); the router broadcasts `score_draft_changed` for each. Callers of `apply_patch` updated.
- Produces: `score_submission.copy_match_fields(db, match_id, alliance_id, data, match_fields) -> None` (writes the match keys into the other alliances' records, or their drafts when they have no record; bumps a changed draft's version; never creates a record).
- Rules (spec §1 and §2):
  - PATCH with any match item: validate as today, then apply the match items to every alliance draft of the match (creating an empty draft row if missing), stamping `item_meta` on each and bumping each `version`. Match items never set or clear `done`; only the target side's own items and team flags clear its done mark.
  - Submit: each alliance's stored sheet carries the match values; when drafts disagree (shouldn't happen) the lowest alliance id's value wins.
  - `POST …/alliances/{id}/score`: for a non-admin caller, before any write, 409 `SCORE_ALREADY_SUBMITTED_DETAIL` if another alliance's existing, not-mirrored record has a different value for any match field; identical values pass. After writing, `copy_match_fields`. Admin always copies.
  - Station `"solo"`: a PATCH or score whose changes or data set a match item to anything other than its default is 422 `{"violations": ["<name>: This match has one side."]}`; submit stores defaults for match fields.

- [ ] **Step 1: Write failing tests** in `test_match_fields.py` (example-game fixture, `live_helpers`/`display_helpers` for scorer devices):
  - `test_patch_match_item_reaches_both_drafts`: PATCH red `{auto_winner: "blue"}` → `GET …/draft` shows `"blue"` on both, both versions +1, two `score_draft_changed` frames received on a scorer socket, blue's score includes +10.
  - `test_match_item_keeps_done_marks`: red done and blue done, PATCH red `auto_winner` → both still done; PATCH red `high_balls` → red not done, blue done.
  - `test_submit_stores_same_match_value`: after Submit both records' `data.auto_winner` equal.
  - `test_admin_correction_copies_to_other_side`: completed match, admin POST red with `auto_winner: "red"` → blue record's `auto_winner == "red"`, blue score loses its 10, `ranking_updated` broadcast.
  - `test_scorer_cannot_change_other_sides_submitted_match_value`: red submitted via scorer with `"red"`; scorer POST blue with `"blue"` → 409 and nothing written; with `"red"` → 201.
  - `test_score_without_partner_record_writes_partner_draft`: scorer POST red with `"blue"` while blue has a draft → blue draft holds `"blue"`, blue has no record.
  - `test_solo_run_refuses_match_item`: score-chase example-game bracket run, PATCH `auto_winner: "red"` → 422 with the message; PATCH `high_balls` → 200.
- [ ] **Step 2: Run** `pytest tests/test_match_fields.py -q` — FAIL.
- [ ] **Step 3: Implement** the rules above, all under `DRAFT_WRITE_LOCK` as today.
- [ ] **Step 4: Run** the new file and the full server suite — pass.
- [ ] **Step 5: Commit.**

### Task 5: AWP win points in qualification rankings

**Files:**
- Modify: `server/src/tournament_server/services/ranking.py` (`_head_to_head_stats`)
- Test: `server/tests/test_awp_ranking.py`

**Interfaces:**
- Consumes: `autonomous.config(plugin).win_point_field`.
- Rule: inside the existing per-side, per-team loop, an unflagged team gets `+1` when `json.loads(record.data_json).get(win_point_field) is True`, independent of the 2/1/0 result. Flagged teams (`team_flags.flagged_team_ids`) get nothing, as today. Strength of schedule and season standings need no separate change.

- [ ] **Step 1: Write failing tests** (example-game fixture): red wins with AWP → red teams 3, blue 0; tie, both AWP → everyone 2; blue loses with AWP → blue teams 1; red AWP with one red team DQ → that team 0, partner 3; red AWP, blue opponents' strength of schedule includes it; a second session match plus `GET /api/rankings?event_wide=true` sums AWPs; a finals match with `awp: true` and a not-played match add nothing; a game without `win_point_field` (another fixture game) ranks exactly as before.
- [ ] **Step 2: Run** — FAIL.
- [ ] **Step 3: Implement.**
- [ ] **Step 4: Run** `pytest tests/test_awp_ranking.py -q` and the full suite — pass.
- [ ] **Step 5: Commit.**

### Task 6: Shared scoring UI — Match strip, review, finals AWP hidden, admin correction view

**Files:**
- Create: `frontend/packages/shared/src/scoresheet/fieldGroups.ts`
- Modify: `frontend/packages/shared/src/scoresheet/types.ts` (`scope: "alliance" | "team" | "match"`), `packages/shared/src/scoring/types.ts` (match format gains `autonomous`), `scoring/LiveScoringPage.tsx` (`LiveScoringView`), `scoring/ScoreReview.tsx`, `frontend/apps/admin/src/matchScoring/SubmittedScores.tsx`, admin `en`/`zh` locale (`scoring.matchStrip` = `"Match"` / `"比赛"`)
- Test: `frontend/packages/shared/tests/fieldGroups.test.ts`, existing/added `LiveScoringView` and `ScoreReview` tests, `apps/admin/tests/unit/SubmittedScores.test.tsx`

**Interfaces:**
- Produces: `matchFields(schema) -> ScoresheetField[]` (scope `"match"`, schema order); `sideFields(schema, { finals: boolean; autonomous: AutonomousFormat | null }) -> ScoresheetField[]` (everything not `"match"`, minus `autonomous.win_point_field` when `finals`); `matchStripAllianceId(alliances: {id, station}[]) -> number` (the `"red"` alliance, else the lowest id).
- Produces: `MatchFormat.autonomous: { winner_field: string | null; win_point_field: string | null } | null`.
- Behaviour: `LiveScoringView` renders a `<section aria-label={t("scoring.matchStrip")}>` with a `ScoresheetForm` of `matchFields` above the side sheets, whenever there are match fields and the match has two sides; it reads and writes through `matchStripAllianceId` (`setItem` on that alliance), shown in every `visibleAllianceIds` view. Side sheets use `sideFields`. `ScoreReview` lists match items once under the same heading before the sides. `SubmittedScores` shows the strip once in read-only and correction modes and sends the strip values in every alliance's POST. The finals flag comes from `match.is_finals`.

- [ ] **Step 1: Write failing tests**: `fieldGroups` cases (order, finals removes `awp`, `null` autonomous removes nothing, red pick, no-red fallback); `LiveScoringView` with a schema holding `auto_winner` (match) and `awp`: one "Match" region with one Autonomous Winner control in Both, Red only and Blue only views; changing it PATCHes the red alliance's draft; finals match has no "Autonomous Win Point" control; `ScoreReview` shows the winner once; `SubmittedScores` correction sends the same `auto_winner` to both alliances' POSTs.
- [ ] **Step 2: Run** `cd frontend && npm test --workspaces --if-present` — new tests FAIL.
- [ ] **Step 3: Implement**, strings in en and zh.
- [ ] **Step 4: Run** the workspace tests and `npx tsc -b` in `apps/admin` and `apps/device` — pass.
- [ ] **Step 5: Commit.**

### Task 7: Tablet and TV — device locales and styles, "Won Autonomous" / "Autonomous Tie" / "AWP"

**Files:**
- Create: `frontend/packages/shared/src/display/autonomous.ts`
- Modify: `frontend/apps/device/src/display/api.ts` (match format type gains `autonomous`), `display/screens/lastScoredMatch.tsx`, `display/screens/matchResults.tsx`, device `en`/`zh` locales (`scoring.matchStrip`; `display.wonAutonomous`, `display.autonomousTie`, `display.awp`), `apps/device/src/styles/scoring.css` (strip under `.scorer`), the display stylesheet the result screens use
- Test: `frontend/packages/shared/tests/autonomousTags.test.ts`, `apps/device/tests/unit/matchScreens.test.tsx` (extend)

**Interfaces:**
- Produces: `autonomousTags(format: { autonomous: AutonomousFormat | null }, data: ScoresheetValues | undefined, station: string, finals: boolean) -> { result: "won" | "tie" | null; awp: boolean }` — `result` is `"won"` when `data[winner_field] === station`, `"tie"` when it is `"tie"`, else `null`; `awp` is `data[win_point_field] === true && !finals`.
- Behaviour: under each side's score on Last Scored Match and in each side's cell on Match Results, show `t("display.wonAutonomous")` / `t("display.autonomousTie")` per `result`, and an `t("display.awp")` tag when `awp`. Nothing on the losing side. Match data comes from the existing `GET /api/scores` rows' `data`. In Match is unchanged.

- [ ] **Step 1: Write failing tests**: `autonomousTags` (won, tie, other side null, `"none"` null, finals hides awp, missing config all null); `matchScreens` for both screens: red winner → "Won Autonomous" only in red, tie → "Autonomous Tie" in both, red AWP → "AWP" in red only, finals match → no "AWP".
- [ ] **Step 2: Run** `cd frontend/apps/device && npx vitest run` — new tests FAIL.
- [ ] **Step 3: Implement**, strings en + zh, styles sized like the existing winner tag.
- [ ] **Step 4: Run** device and shared unit tests and `npx tsc -b` — pass.
- [ ] **Step 5: Commit.**

### Task 8: Playwright — existing specs for the new fixture, one new end-to-end path

**Files:**
- Modify: every spec under `frontend/apps/admin/tests/e2e/` that sets or reads per-alliance `auto_winner` or relies on +10 for both (`grep -rln auto_winner frontend/apps/admin/tests/e2e`)
- Modify: `frontend/apps/admin/tests/e2e/scorerTeamwork.spec.ts` (add one test)
- Modify: `frontend/CLAUDE.md` (Scorer tablet / Live scoring: one sentence each on the Match strip and the TV wording)

**Interfaces:** consumes everything above.

- [ ] **Step 1: Add the test** `the autonomous winner is entered once and AWP counts in rankings` to `scorerTeamwork.spec.ts`: tablet in Red only sets Autonomous Winner to Blue in the Match strip; a second tablet in Blue only sees Blue selected; both sides tick AWP; submit; an audience TV on Last Scored Match shows "Won Autonomous" in blue and "AWP" on both sides, and nothing else in red; the admin session Rankings tab shows red teams with 1 win point and blue with 3.
- [ ] **Step 2: Run** it — FAIL before the sweep is complete, then fix the specs that assumed the old fixture.
- [ ] **Step 3: Run** the whole E2E suite: `cd frontend/apps/admin && npm run test:e2e` — all pass (TV specs' `expectFits` included).
- [ ] **Step 4: Commit.**
