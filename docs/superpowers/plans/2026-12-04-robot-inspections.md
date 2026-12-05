# Robot Inspections Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Record each team's robot inspection for each session against an event checklist (from the game plugin or the organiser), with an inspector tablet, field fail and clear at the field, visibility wherever a team is about to play, and a skills block when a team is picked onto a field.

**Architecture:**
- **Server.** A new `services/inspections.py` owns every rule: the effective checklist, statuses, actions and refusals. `routers/inspections.py` exposes it. Two new tables, `inspection_records` and `inspection_changes`, plus two `events` columns, go into the baseline migration (edited in place).
- **Shared UI.** The checklist screen and the status badge live in `packages/shared/src/inspection/`, so the device app's new `InspectorApp` and the admin app's new session route render the same thing.
- **Existing screens.** Each one reads `GET /api/sessions/{id}/inspections` and refetches on `inspection_changed`.

**Tech Stack:** Python 3 / FastAPI / SQLAlchemy 2 / Alembic / pytest; TypeScript / React / TanStack Query / react-i18next / Vitest / Playwright.

**Spec:** `docs/superpowers/specs/2026-12-04-robot-inspections-design.md`

## Global Constraints

- No real-world competition brand or product name anywhere: code, comments, copy, sample lists, commits.
- Every new user-facing string goes into en **and** zh, in `apps/admin/src/i18n/{en,zh}/admin.json` and `apps/device/src/i18n/{en,zh}/device.json` wherever that app shows it.
- **Status values** on the wire: `not_started | partial | passed | field_fail`. English labels:
  - "Not started", "Partial", "Passed", "Field fail";
  - on the field TV only, "Not inspected" stands in for `not_started`.
- **Skills refusal text:** `This team hasn't passed inspection.` (409). The block applies at run creation only. Never put it in `skills.attempt_refusal`.
- **Actor names:** the device's name, or `"Admin"` for an admin.
- **Database:** one baseline migration, edited in place (server/CLAUDE.md "Database migrations"). `tests/test_alembic_drift.py` must pass.
- **Tests:** pytest for every server change, Vitest for components, Playwright E2E for every UI flow (admin specs drive the device app via `devicePort`).
- **Ports:** E2E specs use their own isolated ports. This plan uses 8243/5304/5305, 8253/5314/5315 and 8263/5324/5325. Never use 8000/5174/5175.
- **Commits:** end every commit message with `Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>`. Work on branch `robot-inspections` in the main checkout (no worktrees).

## Review Focus

1. **A checklist edit mid-event:**
   - a Passed team stays Passed;
   - its `checked_count` ignores removed keys;
   - its next save drops them.
   Test: `test_checklist_edit_keeps_status_and_drops_stale_keys` (Task 3).
2. **A team checked out after being inspected** disappears from the list, but its record survives and returns on re-check-in. Saving for it while out is 409. Test: `test_unchecked_team_hidden_and_refused_but_kept` (Task 3).
3. **Two inspectors save the same team:** last write wins, and both saves are in the history. Test: `test_two_saves_both_in_history_last_wins` (Task 3).
4. **The game plugin changes or is cleared** after the organiser customised the list. The mode returns to the default for the new plugin, and the custom list is cleared. Test: `test_plugin_change_resets_inspection_settings` (Task 2).
5. **A run created while Passed, then Field fail before submit:** the submit still succeeds. Test: `test_run_created_while_passed_submits_after_field_fail` (Task 4).

---

### Task 1: Plugin interface — optional `inspection_checklist()`

**Files:**
- Create: `server/src/tournament_server/services/inspection_checklist.py`
- Modify:
  - `server/src/tournament_server/plugin_registry/conformance.py` (add a check next to `_check_skills_types`)
  - `server/tests/fixtures/plugins/games/example-game/plugin.py` (add a 3-item list)
  - `server/plugins/games/sample_cooperative/plugin.py` (add a 6-item generic list)
  - `server/CLAUDE.md` ("Plugin system")
  - `docs/superpowers/specs/2026-08-28-core-server-plugin-architecture-design.md` (an "As built" note under `InspectionRecord`)
- Test: `server/tests/test_inspection_checklist_plugin.py`; extend `server/tests/test_plugin_conformance.py` and `server/tests/test_sample_cooperative_plugin.py`

**Interfaces:**
- Produces:
  - `game_checklist(plugin: LoadedPlugin | None) -> list[dict[str, str]] | None`. Returns `[{"key","text"}]`, or None when there is no plugin, no function, an empty list, or a malformed list (log a warning).
  - `KEY_RE = re.compile(r"^[A-Za-z0-9_-]+$")`.
- The loader is NOT changed: the function stays optional.

- [ ] **Step 1: Write failing tests**

```python
def test_game_checklist_reads_plugin_list(example_plugin):
    items = game_checklist(example_plugin)
    assert [i["key"] for i in items] == ["size", "weight", "number"]

def test_game_checklist_none_without_function(plugin_without_checklist):
    assert game_checklist(plugin_without_checklist) is None

def test_game_checklist_none_for_empty_or_malformed(make_plugin):
    assert game_checklist(make_plugin("def inspection_checklist(): return []")) is None
    assert game_checklist(make_plugin("def inspection_checklist(): return [{'key': 'a b', 'text': 'x'}]")) is None

def test_conformance_passes_valid_checklist(): ...        # example-game: check named "inspection_checklist() shape" passes
def test_conformance_skips_absent_checklist(): ...         # plugin without it: no such check, overall pass
def test_conformance_rejects_bad_checklist(): ...          # duplicate key / empty text / extra field / non-list each fail that check
def test_sample_cooperative_checklist_has_six_items(): ... # and passes conformance
```

Build `make_plugin` in `tests/plugin_helpers.py` by copying the example-game fixture into `tmp_path` and appending the source.

- [ ] **Step 2: Run** `cd server && .venv/bin/pytest tests/test_inspection_checklist_plugin.py tests/test_plugin_conformance.py -q`. Expected: FAIL (`game_checklist` not defined; the new checks are missing).

- [ ] **Step 3: Implement**
  - `game_checklist` and the conformance check. The check runs only when `callable(getattr(module, "inspection_checklist", None))`. It requires:
    - a list of dicts with exactly the keys `{"key","text"}`;
    - `key` matching `KEY_RE` and unique;
    - `text` a non-empty str of at most 200 characters.
    An empty list passes.
  - Example-game items: `size` "Robot fits inside the sizing box", `weight` "Robot is under the weight limit", `number` "Team number is shown on the robot".
  - Sample cooperative items (generic): `size`, `weight`, `edges` "No sharp edges or loose parts", `parts` "Only parts from the allowed kit", `number`, `start` "Robot starts inside the starting area".
  - Docs: one paragraph in server/CLAUDE.md:
    - the optional function, its shape, and that an empty list means "no game list";
    - conformance checks it only when it is present.

- [ ] **Step 4: Run** the same command plus `tests/test_sample_cooperative_plugin.py`. Expected: PASS.

- [ ] **Step 5: Commit** — "Let a game plugin offer an inspection checklist: optional inspection_checklist(), conformance check, sample lists"

---

### Task 2: Data model and checklist settings

**Files:**
- Create:
  - `server/src/tournament_server/models/inspection.py` (`InspectionRecord`, `InspectionChange`)
  - `server/src/tournament_server/schemas/inspection.py`
  - `server/src/tournament_server/services/inspections.py`
  - `server/src/tournament_server/routers/inspections.py`
- Modify:
  - `models/event.py`: `inspection_mode: Mapped[str | None]` (String(10), default None) and `inspection_items: Mapped[list | None]` (JSON, default None)
  - `models/__init__.py`, `app.py` (`include_router(inspections.router)` and `inspections.settings_router`)
  - `services/game_plugin.py` (`reset_settings`)
  - `_alembic/versions/000000000001_baseline.py` (regenerate as server/CLAUDE.md says, keeping the header docstring)
- Test: `server/tests/test_inspection_settings.py`

**Interfaces:**
- Consumes: `game_checklist` (Task 1).
- Produces, in `services/inspections.py`:
  - `effective_mode(event: Event, plugin: LoadedPlugin | None) -> Literal["game","custom","off"]`.
    - `inspection_mode` None means the default: `"game"` when `game_checklist(plugin)`, else `"off"`.
    - A stored `"game"` with no game list reads `"off"`.
  - `effective_items(event, plugin) -> list[dict[str,str]]`: empty when off.
  - `is_enabled(event, plugin) -> bool`.
  - `update_settings(db, event, plugin, mode, items: list[dict] | None, reset: bool) -> None`: raises `InspectionRefused(status, detail)`.
  - `class InspectionRefused(Exception)` with `.status` and `.detail`.
- Models:
  - `InspectionRecord(id, session_id FK sessions.id, team_id FK teams.id, status String(12) default "not_started", checked_keys JSON default [], notes Text default "", updated_at UTCDateTime, updated_by String(200))`, with `UniqueConstraint("session_id","team_id", name="uq_inspection_session_team")`.
  - `InspectionChange(id, record_id FK inspection_records.id, action String(20), status_after String(12), actor String(200), reason String(200) nullable, at UTCDateTime)`.
- Schemas:
  - `InspectionItem{key: str, text: str}`.
  - `InspectionSettingsRead{mode, game_items: list[InspectionItem] | None, items: list[InspectionItem]}`.
  - `InspectionSettingsUpdate{mode: Literal[...], items: list[InspectionItemIn] | None = None, reset: bool = False}`, with `extra="forbid"`.
  - `InspectionItemIn{key: str | None = None, text: str}`.
- Routes (`settings_router`, prefix `/api/event/inspection`):
  - `GET ""` (`require_any_role`) → `InspectionSettingsRead`.
  - `PUT ""` (`require_admin`) → `InspectionSettingsRead`, then `broadcast_all(app, "inspection_checklist_changed", {})`.

- [ ] **Step 1: Write failing tests** (`client` fixture; example-game has a list)

```python
def test_default_mode_follows_game_list(client): ...
    # with the game selected: GET -> mode "game", items == game_items (3)
    # before a game is selected: mode "off", game_items None
def test_customise_copies_game_list_then_keeps_edits(client): ...
    # PUT {mode:"custom"} -> items == game list, same keys
    # PUT {mode:"custom", items:[{key:"size",text:"Fits the box"},{text:"New item"}]} -> "size" kept, new item has a fresh key matching KEY_RE
    # PUT {mode:"game"} then PUT {mode:"custom"} -> the stored edits come back
    # PUT {mode:"custom", reset:true} -> the game list again
def test_custom_validation(client): ...
    # empty text (after strip) 422; text > 200 chars 422; duplicate key 422; > 100 items 422; zero items 422 "Add at least one item."
def test_game_mode_without_game_list_is_422(client_without_list): ...   # detail "This game has no inspection checklist."
def test_settings_put_is_admin_only(client): ...                        # scorer device token -> 403
def test_settings_change_broadcasts(client): ...                        # inspection_checklist_changed on /ws/active-session
def test_plugin_change_resets_inspection_settings(client): ...          # custom set, change plugin -> inspection_mode None, items None
```

- [ ] **Step 2: Run** `.venv/bin/pytest tests/test_inspection_settings.py -q`. Expected: FAIL.

- [ ] **Step 3: Implement the models, schemas, service functions and settings routes.**
  - **Keys:** new keys are `secrets.token_hex(4)`, regenerated on a clash.
  - **`reset_settings`:** sets `event.inspection_mode = None` and `event.inspection_items = None`.
  - **Switching mode:**
    - `custom` with `items` None copies the game list when `reset` or nothing is stored;
    - otherwise it keeps the stored list;
    - `off` and `game` leave the stored list alone.
  - **Baseline:** regenerate it, then run `tests/test_alembic_drift.py` and `tests/test_alembic_baseline.py`.

- [ ] **Step 4: Run** `.venv/bin/pytest tests/test_inspection_settings.py tests/test_alembic_drift.py tests/test_alembic_baseline.py tests/test_game_plugin_change.py -q`. Expected: PASS.

- [ ] **Step 5: Commit** — "Store the event's inspection checklist: game default, customised copy or off, reset when the game changes"

---

### Task 3: Inspector role and inspection records

**Files:**
- Modify:
  - `auth.py`: add `"inspector"` to `ROLES`; add `PASSWORD_ROLES = tuple(r for r in ROLES if r != "inspector")`.
  - `services/devices.py`: add `"inspector"` to `PAIRABLE_ROLES`.
  - `routers/event.py`: the credential loop uses `PASSWORD_ROLES`.
  - `services/role_credentials.py`: backfill iterates `PASSWORD_ROLES`.
  - `routers/auth.py`: `login` gives 422 "Unknown role" for a role not in `PASSWORD_ROLES`.
  - `device_auth.py`, `services/inspections.py`, `routers/inspections.py`, `schemas/inspection.py`.
  - `server/CLAUDE.md`: a new "Inspections" section (rules, routes, events); add the role to the role lists.
- Test: `server/tests/test_inspections.py`, `server/tests/test_inspector_role.py`

**Interfaces:**
- Produces, in `device_auth.py`:
  - `require_inspection_actor(caller) -> str`: `"Admin"` for an admin; the device name for an inspector device; otherwise 403 "This role cannot perform this operation".
  - `require_field_actor(caller) -> str`: `"Admin"`, or the device name of a paired scorer or referee; otherwise 403 (reuse the `require_paired_scoring_device` messages).
- Produces, in `services/inspections.py`:
  - `list_for_session(db, event, plugin, session_id) -> InspectionListRead`.
  - `detail(db, event, plugin, session_id, team_id) -> InspectionDetailRead`.
  - `save(db, event, plugin, session_id, team_id, action: Literal["partial","complete","cancel"], checked_keys: list[str], notes: str, actor: str) -> InspectionDetailRead`.
  - `status_of(db, session_id, team_id) -> str`: `"not_started"` when there is no record.
- Schemas:
  - `InspectionSummary{team_id, status, checked_count, updated_at | None, updated_by | None}`.
  - `InspectionTotals{checked_in, passed, partial, not_started, field_fail}`.
  - `InspectionListRead{enabled: bool, item_count: int, teams: list[InspectionSummary], totals: InspectionTotals}`.
  - `InspectionChangeRead{action, status_after, actor, reason | None, at}`.
  - `InspectionDetailRead{team_id, status, checked_keys, notes, updated_at | None, updated_by | None, history: list[InspectionChangeRead]}`, history newest first.
  - `InspectionSave{action, checked_keys: list[str], notes: str (max 2000)}`, with `extra="forbid"`.
- Routes (`router`, prefix `/api/sessions/{session_id}/inspections`):
  - `GET ""` (`require_any_role`).
  - `GET "/{team_id}"` (`require_role("inspector","scorer","referee","front_desk")`).
  - `PUT "/{team_id}"` (`require_inspection_actor`).
  - Every write calls `broadcast_for_session(app, db, session_id, "inspection_changed", {"session_id", "team_id"})`.
  - A session from another event → 404; a team not in the event → 404.

**Rules for `save`** (the spec's "Inspector actions"):
- **Refusals:**
  - 409 `Inspection is off.` when not enabled;
  - 409 `This team isn't checked in for this session.` when the team has no checked-in participation;
  - 422 `Tick every item before completing.` when `complete` lacks a current key.
- **Keys:** `checked_keys` are filtered to current keys and de-duplicated, keeping the checklist order.
- **Results:**
  - `cancel` → `not_started`, no keys, empty notes;
  - `complete` → `passed`;
  - `partial` with no keys and blank notes → `not_started`;
  - otherwise `partial` → `partial`.
- **History:** every save writes an `InspectionChange` with `action`, `status_after` and `actor`. The one exception: when the team had no record, or was `not_started`, and the save results in `not_started` with nothing stored, no row or history is written.
- **Summaries:** `checked_count` counts only current keys.
- **List:** only teams whose participation is `checked_in`, ordered by team number (numeric-aware). `enabled` and `item_count` come from the effective checklist. When disabled, `teams` is still listed with statuses and the totals are computed.

- [ ] **Step 1: Write failing tests**

```python
def test_inspector_pairs_and_cannot_password_login(client): ...
    # paired_device(client, role="inspector") works; POST /api/auth/login {role:"inspector"} -> 422; no RoleCredential row for inspector
def test_partial_then_complete(client): ...
    # inspector PUT partial ["size"] notes "bumper loose" -> status partial, checked_count 1, updated_by == device name
    # PUT complete with all three -> passed; history actions == ["complete","partial"]
def test_complete_needs_every_item(client): ...                 # 422 "Tick every item before completing."
def test_cancel_clears(client): ...                             # -> not_started, keys [], notes ""; history has "cancel"
def test_empty_partial_on_new_team_writes_nothing(client): ...  # status not_started, history []
def test_refusals(client): ...                                  # inspection off 409; team not checked in 409; scorer device PUT 403; front_desk PUT 403
def test_list_totals_and_order(client): ...                     # 3 checked in: passed/partial/none -> totals {checked_in:3, passed:1, partial:1, not_started:1, field_fail:0}
def test_detail_roles(client): ...                              # display device GET detail 403; front_desk 200
def test_checklist_edit_keeps_status_and_drops_stale_keys(client): ...
def test_unchecked_team_hidden_and_refused_but_kept(client): ...
def test_two_saves_both_in_history_last_wins(client): ...
def test_save_broadcasts_inspection_changed(client): ...        # entered TestClient, /ws/session/{id}
def test_save_is_audited(client): ...                           # an audit_log row for inspection_records
```

- [ ] **Step 2: Run** `.venv/bin/pytest tests/test_inspections.py tests/test_inspector_role.py -q`. Expected: FAIL.

- [ ] **Step 3: Implement** the role changes, the actor dependencies, the service functions and the routes, as specified above. Then update server/CLAUDE.md.

- [ ] **Step 4: Run** the step 2 command plus `tests/test_auth.py tests/test_auth_core.py tests/test_device_management.py tests/test_event.py -q`. Expected: PASS. Then run the full suite once, `.venv/bin/pytest -q -x` (it takes about 13 minutes; use a timeout of at least 15 minutes). Expected: PASS.

- [ ] **Step 5: Commit** — "Add the inspector device role and per-session inspection records with history"

---

### Task 4: Field fail, clear, and the skills block

**Files:**
- Modify:
  - `services/inspections.py`, `routers/inspections.py`
  - `services/skills_runs.py` (`_create_run`, right after the team check and before `attempt_refusal`)
- Test: `server/tests/test_inspection_field_fail.py`, `server/tests/test_skills_inspection_block.py`

**Interfaces:**
- Produces:
  - `field_fail(db, event, plugin, session_id, team_id, reason: str, actor: str) -> InspectionDetailRead`.
  - `clear_field_fail(db, event, plugin, session_id, team_id, actor: str) -> InspectionDetailRead`.
  - `blocks_skills(db, event, plugin, session_id, team_id) -> bool`: True when enabled and the status is not `passed`.
  - `NOT_INSPECTED = "This team hasn't passed inspection."`.
- Routes:
  - `POST "/{team_id}/field-fail"`, body `FieldFailBody{reason: str}` (stripped, 1–200, `extra="forbid"`).
  - `POST "/{team_id}/clear-field-fail"`.
  - Both use `require_field_actor` and broadcast `inspection_changed`.

**Rules:**
- **Refusals:** the same off and not-checked-in refusals as `save`. Plus:
  - field fail from any status but `passed` → 409 `Only a passed team can be marked field fail.`;
  - clear from any status but `field_fail` → 409 `This team isn't marked field fail.`
- **Field fail:**
  - sets `field_fail`, keeping the ticks;
  - adds `Field fail: <reason>` to the notes (on a new line when the notes aren't empty);
  - history action `field_fail` with `reason`.
- **Clear:** sets `passed`; history action `clear_field_fail`.
- **Inspector paths:** a re-inspection `complete` from `field_fail` gives `passed`; `partial` gives `partial` (already covered by `save`).

- [ ] **Step 1: Write failing tests**

```python
def test_referee_field_fail_and_clear(client): ...   # passed -> field_fail, notes end with "Field fail: over size", history reason; referee clear -> passed
def test_scorer_and_admin_can_field_fail(client): ...
def test_field_fail_refusals(client): ...            # from partial 409; blank reason 422; inspector device 403; clear from passed 409
def test_reinspect_after_field_fail(client): ...     # inspector complete -> passed; partial -> partial
def test_skills_run_refused_when_not_passed(client): ...      # skills_event + inspection on: POST /api/fields/{id}/skills-run -> 409 NOT_INSPECTED
def test_skills_run_allowed_when_passed_or_off(client): ...
def test_run_created_while_passed_submits_after_field_fail(client): ...
def test_admin_manual_attempt_not_blocked(client): ...        # POST /api/sessions/{id}/skills/attempts for a not_started team -> 201
```

Use `skills_run_helpers.skills_event`. The example-game fixture has a checklist, so inspection is on by default there. Existing skills tests in `test_skills_runs.py` and `test_skills_timers.py` must keep passing: give `skills_event` an `inspection: bool = False` parameter that PUTs `{mode:"off"}` unless True, and have existing callers use the default.

- [ ] **Step 2: Run** `.venv/bin/pytest tests/test_inspection_field_fail.py tests/test_skills_inspection_block.py -q`. Expected: FAIL.

- [ ] **Step 3: Implement** the two functions and routes, and the `blocks_skills` check in `_create_run`, which raises `RunRefused(409, NOT_INSPECTED)`. Add the refusal to server/CLAUDE.md "Skills runs and timers".

- [ ] **Step 4: Run** `.venv/bin/pytest -q -x` (the full suite, with a timeout of at least 15 minutes). Expected: PASS.

- [ ] **Step 5: Commit** — "Field fail and clear from the field tablets; refuse a skills run for a team that hasn't passed inspection"

---

### Task 5: Shared checklist and badge components

**Files:**
- Create:
  - `frontend/packages/shared/src/inspection/{types.ts,InspectionChecklist.tsx,InspectionBadge.tsx,summary.ts,index.ts}`
  - `frontend/packages/shared/tests/{inspectionChecklist.test.tsx,inspectionSummary.test.ts}`
  - `frontend/packages/shared/tests/inspectionT.ts`, an English stub like `scoringT.ts`
- Modify: `frontend/packages/shared/src/index.ts` (re-export)

**Interfaces:**
- **Types:**
  - `InspectionStatus = "not_started" | "partial" | "passed" | "field_fail"`.
  - `InspectionItem {key; text}`.
  - `InspectionSettings {mode: "game" | "custom" | "off"; game_items: InspectionItem[] | null; items: InspectionItem[]}`.
  - `InspectionSummary`, `InspectionTotals`, `InspectionList`, `InspectionChange`, `InspectionDetail`, mirroring the server schemas field for field.
  - `InspectionAction = "partial" | "complete" | "cancel"`.
- **`summary.ts`:**
  - `statusByTeam(list: InspectionList | undefined): Map<number, InspectionStatus> | null` — null when the list is missing or `!enabled`;
  - `isPassed(map, teamId): boolean` — true when the map is null.
- **`InspectionBadge({status, t, variant?: "default" | "tv"})`:**
  - renders `<span className="inspection-badge inspection-badge--{status}" data-status={status}>`;
  - the text is `t("inspection.status.<status>")`, and for `variant "tv"` with `not_started` it is `t("inspection.status.notInspected")`.
- **`InspectionChecklist(props)`:**
  - Props: `{team: {number: string; name: string}; items: InspectionItem[]; detail: InspectionDetail; saving: boolean; error: string | null; onSave(action: InspectionAction, checkedKeys: string[], notes: string): void; onBack(): void; t: ScoresheetTranslate; formatTime(iso: string): string}`.
  - It renders the team heading, a badge, and "last saved by …" when `detail.updated_by` is set.
  - One `<label><input type=checkbox></label>` per item, in item order.
  - A **Check all** button below the list, then the Notes `<textarea>` (label `inspection.notes`).
  - Buttons **Cancel**, **Partial** and **Complete**. Complete is disabled until every item is checked.
  - Cancel opens an inline `role="alertdialog"` (`inspection.cancelConfirm`, with buttons `inspection.cancelConfirmYes` and `inspection.keep`). Only confirming calls `onSave("cancel", [], "")`.
  - `error` shows in `role="alert"`.
  - The local state starts from `detail.checked_keys` and `detail.notes`.
- **Keys** (`inspection.*`, defined in each app's locale in Tasks 6 and 8):
  - `status.{not_started, partial, passed, field_fail, notInspected}`
  - `checkAll`, `notes`, `cancel`, `partial`, `complete`, `cancelConfirm`, `cancelConfirmYes`, `keep`, `lastSaved` (`{{by}}`, `{{time}}`), `back`, `noItems`

- [ ] **Step 1: Write failing tests** (Vitest + Testing Library)

```ts
it("enables Complete only when every item is ticked, and Check all ticks them all")
it("sends partial with the ticked keys in checklist order and the notes")
it("asks before Cancel, and Keep sends nothing")
it("starts from the saved ticks and notes, and shows who last saved")
it("statusByTeam is null when inspection is off; isPassed treats null as passed")
it("badge shows Not inspected for not_started on the tv variant")
```

- [ ] **Step 2: Run** `cd frontend && npx vitest run --project shared inspection` (or the workspace's per-package command, e.g. `npm -w packages/shared test -- inspection`). Expected: FAIL.

- [ ] **Step 3: Implement** the components and helpers. Style with plain class names; each app adds its own CSS in later tasks.

- [ ] **Step 4: Run** the same command. Expected: PASS. Then run `npm run typecheck` (or `npx tsc -b`) from `frontend/`. Expected: no errors.

- [ ] **Step 5: Commit** — "Shared inspection checklist and status badge"

---

### Task 6: Inspector tablet

**Files:**
- Create:
  - `frontend/apps/device/src/inspector/{InspectorApp.tsx,InspectorTeamList.tsx,inspectorApi.ts}`
  - `frontend/apps/device/tests/unit/inspectorApp.test.tsx`
  - `frontend/apps/admin/tests/e2e/inspector.spec.ts`
- Modify:
  - `apps/device/src/App.tsx`: route `role === "inspector"` to `InspectorApp`.
  - `apps/device/src/display/api.ts`: add `paths.inspections` and `paths.inspection`, plus the hooks below.
  - `apps/device/src/display/useLiveRefresh.ts`: `REFRESH` gains `inspection_changed: ["inspections"]` and `inspection_checklist_changed: ["inspections", "inspectionSettings"]`.
  - `apps/device/src/i18n/{en,zh}/device.json`: `roles.inspector` "Inspector", the `inspection.*` keys from Task 5, and `inspector.{teams, search, waitingSession, off, saveFailed}`.
  - The device CSS (the scorer styles file) for the inspector list, checklist and badge.
  - `apps/admin/src/devices/useDevices.ts`: add `"inspector"` to `PAIRABLE_ROLES`.
  - `apps/admin/src/i18n/{en,zh}/admin.json`: `devices.roles.inspector`.

**Interfaces:**
- Consumes: the Task 5 exports and the server routes from Tasks 2–3.
- Produces, in `display/api.ts`:
  - `useInspectionSettings()` (key `["inspectionSettings"]`);
  - `useInspections(sessionId: number | null)` (key `["inspections", id]`);
  - `useInspection(sessionId, teamId)` (key `["inspections", id, teamId]`).
- Produces, in `inspectorApi.ts`: `saveInspection(getToken, sessionId, teamId, body): Promise<InspectionDetail>`, built on `deviceApi.ts` `sendAuthorized`/`readJson`. It throws `Unreachable` when offline.
- **`InspectorApp`** has the same props and provider setup as `ScorerApp` (own `QueryClient`, `TokenContext`, `EventBusContext`, `useLiveRefresh`, `active_session_changed` → invalidate `["event"]`). It reuses `TopBar` with no field label (`fieldLabel` empty, no `onChangeField`/`onSkills`).
- **States:**
  - no active session → `inspector.waitingSession`;
  - inspection off → `inspector.off`;
  - otherwise `InspectorTeamList`: a search by number; rows showing number, name and badge; `not_started` and `partial` first, then numeric order. Tapping a row opens `InspectionChecklist`.
- **After a save:** Partial, Complete and Cancel return to the list. A failed save keeps the checklist with `inspector.saveFailed` (offline: the existing `scoring.offline` text).

- [ ] **Step 1: Write failing tests**
  - Vitest (`inspectorApp.test.tsx`, with mocked fetch as in `scorerShell.test.tsx`):
    - waiting without a session;
    - the off message;
    - the list order and search;
    - opening a team and pressing Partial PUTs `{action:"partial", checked_keys, notes}` and returns to the list;
    - a failed save keeps the screen and shows the error.
  - E2E `inspector.spec.ts` (ports 8243/5304/5305; set up through the API like `scorerSkills.spec.ts`, with the sample cooperative zip and three checked-in teams; pair through the API with role `inspector`):
    - `test("an inspector partially inspects a team, then completes it")`: tick one item, add notes, press Partial, see the row badge "Partial", reopen and see the tick and notes kept, press Check all then Complete, see the badge "Passed", and confirm the API detail history has 2 rows with `actor` equal to the tablet's name.
    - `test("cancel asks first and returns the team to Not started")`.
    - `test("a save while the server is unreachable shows the offline message and keeps the ticks")`: use `context.route("**/api/sessions/*/inspections/*", r => r.abort())` for the PUT.
    - `test("pairing form offers the Inspector role")`: in the admin UI, the Role select has the option "Inspector".

- [ ] **Step 2: Run** `cd frontend && npm -w apps/device test -- inspectorApp` and `cd frontend/apps/admin && npx playwright test inspector.spec.ts`. Expected: FAIL.

- [ ] **Step 3: Implement** everything listed above.

- [ ] **Step 4: Run** both commands again. Expected: PASS.

- [ ] **Step 5: Commit** — "Inspector tablet: team list and checklist, partial, complete and cancel"

---

### Task 7: At the field — check-teams, field TV, skills list, check-in TV screen

**Files:**
- Modify:
  - `apps/device/src/scorer/CheckTeams.tsx` and `TeamworkScoring.tsx` (`LiveTeamwork` supplies the new props)
  - `apps/device/src/scorer/scorerApi.ts` (`fieldFail`, `clearFieldFail`)
  - `apps/device/src/scorer/SkillsFlow.tsx` (filter at line ~215)
  - `apps/device/src/display/components/TeamBand.tsx`, `display/FieldDisplay.tsx`
  - `apps/device/src/display/logic/checkin.ts`, `display/screens/checkinStatus.tsx`
  - device locales; device CSS
- Test:
  - `apps/device/tests/unit/{checkTeams.test.tsx,fieldDisplay.test.tsx,checkin.test.ts,listScreens.test.tsx,skillsFlow.test.tsx}` (extend or create)
  - E2E `apps/admin/tests/e2e/fieldInspection.spec.ts`

**Interfaces:**
- **`CheckTeamsProps`** gains:
  - `inspection: Map<number, InspectionStatus> | null`;
  - `onFieldFail(teamId: number, reason: string): Promise<void>`;
  - `onClearFieldFail(teamId: number): Promise<void>`.
- **`CheckTeams` behaviour:**
  - When `inspection` isn't null, each team that isn't passed shows `InspectionBadge`.
  - A passed team shows a **Field fail** button. It opens a dialog (`role="dialog"`) with a required reason input (`scorer.fieldFailReason`) and **Mark field fail** / **Back** buttons.
  - A `field_fail` team shows **Clear field fail**.
- **`scorerApi.ts`:**
  - `fieldFail(sessionId, teamId, reason)` → POST `/api/sessions/{s}/inspections/{t}/field-fail`;
  - `clearFieldFail(sessionId, teamId)`.
- **`TeamBand`:** gains an optional `inspection?: Map<number, InspectionStatus> | null`. For a team that isn't passed it renders `<InspectionBadge variant="tv" …>` with `data-testid="band-inspection-${id}"`. `FieldDisplay` passes `statusByTeam(useInspections(sessionId).data)`. `InMatchView` passes nothing.
- **`checkinSummary`** gains an optional `inspection: Map<number, InspectionStatus> | null`:
  - rows add `inspection: InspectionStatus | null`;
  - the result adds `inspected`, `partial`, `notStarted` and `fieldFail` counts over the checked-in teams.
- **`CheckinStatusScreen`:**
  - With inspection on: the heading `display.checkin.titleInspection` "CHECK-IN & INSPECTION", and totals with testids `total-inspected`, `total-partial`, `total-not-started`, plus `total-field-fail` only when it is above 0.
  - Tiles get `data-state` `passed | partial | field_fail | in | out`, with the §9 marks: an amber half circle, a green check, and a red circle with a cross.
  - With inspection off: unchanged.
- **`SkillsFlow`:** `checkedIn` also keeps only `isPassed(statusMap, id)`.

- [ ] **Step 1: Write failing tests**
  - Vitest:
    - the CheckTeams badge, and the Field fail button only for passed;
    - the dialog requires a reason and calls `onFieldFail`;
    - Clear for field fail;
    - nothing shown when `inspection` is null;
    - the FieldDisplay band badge only for non-passed teams;
    - the `checkinSummary` counts;
    - the check-in screen totals, the field-fail total hidden at 0, and the tile states;
    - SkillsFlow hides a partial team.
  - E2E `fieldInspection.spec.ts` (ports 8253/5314/5315; two teams passed through the API, one partial; a referee tablet bound to Field 1; a field TV display assigned to Field 1's field group):
    - `test("the field TV marks a team that hasn't passed")`: `band-inspection-<partialId>` shows "Partial"; a passed team has no badge.
    - `test("a referee marks field fail with a reason, the TV shows it, and the referee clears it")`.
    - `test("the skills team list leaves out a team that hasn't passed, and a direct start is refused")`.
    - `test("the check-in TV screen shows the inspection totals")`: a pit group set to `checkin_status`; `total-inspected` reads 2 of 3.
    - `test("with inspection off nothing shows")`: PUT mode off; no `band-inspection-*` and no `total-inspected`.

- [ ] **Step 2: Run** `npm -w apps/device test` and `npx playwright test fieldInspection.spec.ts`. Expected: FAIL.

- [ ] **Step 3: Implement** everything listed above. Add the locale keys: `scorer.fieldFail`, `fieldFailReason`, `fieldFailConfirm`, `clearFieldFail`, `display.checkin.{titleInspection, inspected, partial, notStarted, fieldFail}`.

- [ ] **Step 4: Run** both commands again, then the existing `scorerTeamwork.spec.ts`, `scorerSkills.spec.ts` and `tvScreens.spec.ts`. Expected: PASS. Those specs use the sample game, which now has a checklist, so their skills flows would hide unpassed teams. Each such spec turns inspection off in its setup with `PUT /api/event/inspection {mode:"off"}`.

- [ ] **Step 5: Commit** — "Show inspection at the field: check-teams badge and field fail, field TV marks, skills list filter, check-in TV totals"

---

### Task 8: Admin event setup — Inspection section

**Files:**
- Create:
  - `apps/admin/src/inspection/{InspectionSettingsPanel.tsx,useInspectionSettings.ts,checklistFile.ts}`
  - `apps/admin/tests/unit/{InspectionSettingsPanel.test.tsx,checklistFile.test.ts}`
  - E2E `apps/admin/tests/e2e/inspectionSetup.spec.ts`
- Modify:
  - `apps/admin/src/routes/EventSetupRoute.tsx`: render the panel after `SkillsSettingsPanel`.
  - admin locales: `eventSetup.inspection.*` and the `inspection.*` set from Task 5.
  - admin CSS.

**Interfaces:**
- **Query:** `INSPECTION_SETTINGS_KEY = ["inspectionSettings"]`; `useInspectionSettings()`; `useSaveInspectionSettings()` (PUT, `setQueryData` on success, invalidate `["inspections"]`).
- **`checklistFile.ts`:**
  - `toFile(items: InspectionItem[]): string` → `JSON.stringify({kind: "inspection-checklist", version: 1, items: [{text}]}, null, 2)`.
  - `fromFile(text: string): {text: string}[]` throws `ChecklistFileError` on bad JSON, the wrong kind or version, or no items.
  - The download is named `inspection-checklist.json`; use the `downloadCsv.ts` blob approach.
- **Panel:**
  - Radio buttons: Game's checklist (disabled when `game_items` is null), Customise, Off.
  - In Customise, an editable list:
    - a text input per item;
    - Move up, Move down and Delete buttons per item;
    - Add item;
    - Save, which sends the items with their keys;
    - Reset to the game's list, which asks first and sends `{mode:"custom", reset:true}`;
    - Download;
    - Import, a file input that asks first, then sends `{mode:"custom", items: fromFile(...)}` with no keys.
  - Server 422 details show inline.

- [ ] **Step 1: Write failing tests**
  - Vitest:
    - the `toFile`/`fromFile` round trip, and each rejection;
    - the panel saves a mode change;
    - Customise edits, reorders and deletes, then sends the right body;
    - Reset and Import confirm first;
    - Game is disabled without a game list.
  - E2E `inspectionSetup.spec.ts` (ports 8263/5324/5325):
    - `test("the organiser customises the game's checklist, and an inspection keeps its status")`: pass a team through the API, customise (reword one item, add one), and confirm the team is still Passed in the API list.
    - `test("a downloaded checklist can be imported back")`: download via `page.waitForEvent("download")`, switch to Off, import the file, and confirm the mode is Customise with the same item texts.

- [ ] **Step 2: Run** `npm -w apps/admin test -- inspection checklistFile` and `npx playwright test inspectionSetup.spec.ts`. Expected: FAIL.

- [ ] **Step 3: Implement** the panel, the hooks and the file helpers.

- [ ] **Step 4: Run** both commands again. Expected: PASS.

- [ ] **Step 5: Commit** — "Event setup: choose the game's inspection checklist, customise it, import or download it, or turn inspection off"

---

### Task 9: Admin session views — Inspection tab, Check-In column, Today card, front desk, Skills Control

**Files:**
- Create:
  - `apps/admin/src/inspection/{useInspections.ts,inspectionLiveUpdates.ts,InspectionHistoryDialog.tsx,FieldFailDialog.tsx}`
  - `apps/admin/src/routes/SessionInspectionRoute.tsx`
  - unit tests `apps/admin/tests/unit/{SessionInspectionRoute.test.tsx,InspectionHistoryDialog.test.tsx}`
  - E2E `apps/admin/tests/e2e/adminInspection.spec.ts` (ports 8263/5324/5325 are taken by Task 8; use 8273/5334/5335 after checking they're free with `grep -rn "8273\|5334" apps/admin/tests/e2e`)
- Modify:
  - `apps/admin/src/router.tsx`: `{ path: "inspection", element: <SessionInspectionRoute/> }` under `sessions/:sessionId`.
  - `SessionDetailLayout.tsx`: an Inspection tab (`sessions.inspectionTab`), shown only while inspection is enabled, after Check-in.
  - `SessionCheckinRoute.tsx`: an Inspection column (badge) and a row menu with Inspect, Field fail, Clear field fail and History.
  - `SessionTodayRoute.tsx`: replace the placeholder card.
  - `FrontDeskCheckinRoute.tsx`: a badge per row, read only.
  - `skillsControl/startRun.ts`: `eligibleTeams` gains `passed: (teamId: number) => boolean`.
  - `skillsControl/StartRunDialog.tsx`: supplies `passed`.
  - admin locales and admin CSS.
  - `frontend/CLAUDE.md`: a short Inspections note (the shared components, the query keys, the live events).

**Interfaces:**
- **`useInspections(sessionId)`:** key `["inspections", sessionId]`, GET list. `useInspection(sessionId, teamId)`: key `["inspections", sessionId, teamId]`.
- **`useInspectionLiveUpdates(sessionId)`:** subscribes with `useRealtimeChannel({path: "/ws/session/${id}"})`:
  - `inspection_changed` invalidates `["inspections", sessionId]`;
  - `inspection_checklist_changed` invalidates `["inspectionSettings"]` and `["inspections"]`.
  - It is called from `SessionDetailLayout`.
  - `FrontDeskCheckinRoute` listens on `/ws/active-session` for the same two events.
- **`SessionInspectionRoute`:** the same team list and checklist as the tablet. It reuses `InspectionChecklist`, and the admin's saves are attributed "Admin". The URL `?team=<id>` opens a team directly; the Check-In "Inspect" item uses it.
- **`FieldFailDialog`:** `{teamNumber, onConfirm(reason), onClose}`, with the reason required. **`InspectionHistoryDialog`:** `{sessionId, teamId, onClose}` lists the history newest first: time, action label, actor, reason.
- **Today card:**
  - `sessions.today.inspection.passed` "{{passed}} of {{checkedIn}} passed";
  - a `<progress>`;
  - a line of Partial / Not started / Field fail counts;
  - a link button to `/sessions/:id/inspection`.
  - When inspection is off, the card says `sessions.today.inspection.off` and links to Event setup.
  - Delete the `placeholder` key from both locales.

- [ ] **Step 1: Write failing tests**
  - Vitest:
    - the Inspection route lists teams with badges and saves as admin;
    - the history dialog order and labels;
    - Check-In shows the column only when enabled;
    - the Today card counts and the off state;
    - `eligibleTeams` drops a team that isn't passed (extend `SkillsControlRoute.test.tsx` or the existing `startRun` test);
    - the front desk shows a badge and no actions.
  - E2E `adminInspection.spec.ts`:
    - `test("the admin inspects a team from the Inspection tab and the Today card counts it")`.
    - `test("the admin marks field fail from Check-In, sees it in History, and clears it")`.
    - `test("Skills Control does not offer a team that hasn't passed")`.
    - `test("turning inspection off hides the Inspection tab and the Check-In column")`.
    - `test("the front desk sees inspection status read only")`: log in as `front_desk` at `/front-desk`.
    - `test("a tablet's save shows up on the admin Check-In tab without a reload")`: pair an inspector through the API, PUT a save with its token, and the badge changes.

- [ ] **Step 2: Run** `npm -w apps/admin test` and `npx playwright test adminInspection.spec.ts`. Expected: FAIL.

- [ ] **Step 3: Implement** everything listed above.

- [ ] **Step 4: Run** the whole frontend check, `cd frontend && npm test && npm run typecheck && npm run lint` (whichever scripts exist in `frontend/package.json`). Then run the full admin Playwright suite, `cd apps/admin && npx playwright test` (with a timeout of at least 20 minutes). Expected: PASS. Fix any older spec that broke because the sample game now has a checklist, by turning inspection off in its setup as in Task 7.

- [ ] **Step 5: Commit** — "Admin inspection views: Inspection tab, Check-In column with field fail and history, Today card, front desk, Skills Control filter"

---

### Task 10: Final verification and docs

**Files:**
- Modify:
  - `docs/superpowers/specs/2026-11-14-tv-readability-design.md` §9: one "As built" line for the Field fail mark.
  - `server/CLAUDE.md`: add `inspection_changed` and `inspection_checklist_changed` to the event catalog, if Task 3 didn't.

- [ ] **Step 1: Check the brand rule.** Grep the branch diff for brand names: `git diff master --stat`, then review the added copy and the sample lists by eye. There must be no product or competition names.
- [ ] **Step 2: Run the server suite.** `cd server && .venv/bin/pytest -q` (timeout at least 15 minutes). Expected: all pass.
- [ ] **Step 3: Run the frontend checks.** `cd frontend && npm test` and `cd apps/admin && npx playwright test`. Expected: all pass.
- [ ] **Step 4: Check conformance by hand.** Run `cd server && .venv/bin/tm test-plugin plugins/games/sample_cooperative` (or `python -m tournament_server.cli test-plugin …`). Expected: exit 0, with the `inspection_checklist() shape` check listed as passed.
- [ ] **Step 5: Commit** — "Document the inspection events and the field fail mark"
