# Password Attempts Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Slow down repeated wrong passwords (sign-in and old-event copy check) without ever locking out, and add `tm reset-admin-password` for forgotten admin passwords.

**Architecture:** An in-memory `AttemptLimiter` on `app.state`, keyed by (client address, target), consulted before the password is verified; a `TooManyAttempts` exception mapped to a 429 JSON response. The CLI reuses a new `set_role_password` service that `PATCH /api/auth/passwords/{role}` also uses. The admin app maps 429 to a localized message.

**Tech Stack:** FastAPI, SQLAlchemy, bcrypt, argparse, pytest; React + react-i18next, Vitest, Playwright.

**Spec:** `docs/superpowers/specs/2026-12-22-password-attempts-design.md`

## Global Constraints

- Never reference any real-world competition brand or product name anywhere (code, comments, commits, docs, UI text).
- 5 free wrong tries; then waits of 30, 60, 120, 240 s, capped at 300 s. Correct password clears the key. Memory only.
- Key = (client address, target); targets `login:<role>` and `copy:<source_id>`. No limit shared across clients.
- While waiting the password is NOT checked. Response: status 429, header `Retry-After: N`, body `{"detail": "Too many tries. Try again in N seconds.", "retry_after": N}`; N = whole seconds rounded up.
- Unknown role (422) and unknown copy source (404) do not count as tries.
- Device sign-in and pairing codes are unchanged.
- Frontend string (key `errors.tooManyTries`): en "Too many tries. Try again in {{seconds}} seconds." zh "尝试次数过多。请在 {{seconds}} 秒后再试。"
- E2E specs that make wrong-password attempts use an isolated server, never the shared one (all specs connect from 127.0.0.1 and would share a count).
- Stage files by explicit path. Never stage `server/plugins/games/example-game/` or `.impeccable/critique/`.
- Commit messages end with `Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>`.

## Review Focus

1. A correct password typed during the wait must still get 429 (otherwise the wait is decorative) — Task 2 test `test_login_correct_password_refused_during_wait`.
2. `tm reset-admin-password` given a mistyped path must not create an empty event file there — Task 3 test `test_reset_refuses_missing_file`.
3. A wrong scorer password must not slow the admin sign-in from the same device — Task 2 test `test_login_roles_counted_separately`.
4. After the wait ends, a single further miss starts the next (doubled) wait at once, not after 5 more — Task 1 test `test_doubles_after_each_further_miss`.
5. The zh admin sees zh text for the slow-down, not the server's English — Task 4 unit test `shows the localized slow-down message`.

---

### Task 1: AttemptLimiter

**Files:**
- Create: `server/src/tournament_server/services/attempt_limiter.py`
- Test: `server/tests/test_attempt_limiter.py`

**Interfaces:**
- Produces:
  - `class AttemptLimiter(clock: Callable[[], float] = time.monotonic)`
  - `AttemptLimiter.wait_seconds(key: str) -> int` — 0 when a try is allowed, else whole seconds left (rounded up).
  - `AttemptLimiter.record_failure(key: str) -> None`
  - `AttemptLimiter.record_success(key: str) -> None` — clears the key.
  - `class TooManyAttempts(Exception)` with attribute `retry_after: int`.
  - `AttemptLimiter.check(key: str) -> None` — raises `TooManyAttempts(retry_after)` when `wait_seconds(key) > 0`.
  - Constants `FREE_TRIES = 5`, `FIRST_WAIT_SECONDS = 30`, `MAX_WAIT_SECONDS = 300`.

Rule: with `n` recorded failures, the wait after the n-th failure is `0` for `n < 5`, else `min(30 * 2 ** (n - 5), 300)`, measured from the time of that failure. Pruning: on `record_failure`, drop keys whose last failure is more than 3600 s old (a pruned key starts again from zero; accepted).

- [ ] **Step 1: Write failing tests** with a fake clock (`now = [0.0]; limiter = AttemptLimiter(clock=lambda: now[0])`):
  - `test_five_misses_then_thirty_second_wait`: 4 failures → `wait_seconds == 0`; 5th → `30`; advance 29.5 s → `1`; advance to 30 s → `0`.
  - `test_doubles_after_each_further_miss`: after the 30 s wait passes, one failure → `60`; pass it, one failure → `120`; then `240`; then `300`; then `300` again.
  - `test_success_clears_count`: 5 failures, `record_success`, → `0`; 4 more failures → still `0`.
  - `test_keys_are_independent`: 5 failures on `"a|login:admin"` → `"a|login:scorer"` and `"b|login:admin"` are `0`.
  - `test_check_raises_with_retry_after`: after 5 failures `pytest.raises(TooManyAttempts)` with `retry_after == 30`.
  - `test_old_keys_are_pruned`: 5 failures on key x at t=0; at t=4000 a failure on key y; x is gone (`wait_seconds("x") == 0` and a single new failure on x gives `0`).
- [ ] **Step 2: Run** `cd server && .venv/bin/pytest tests/test_attempt_limiter.py -q` — expect import failure.
- [ ] **Step 3: Implement** the module. Use a `threading.Lock` (FastAPI runs sync endpoints in a threadpool).
- [ ] **Step 4: Run** the same command — expect all pass.
- [ ] **Step 5: Commit** `git add server/src/tournament_server/services/attempt_limiter.py server/tests/test_attempt_limiter.py && git commit -m "Attempt limiter: five free tries, then waits doubling from 30 s to 5 min"`

### Task 2: Wire the limiter into sign-in and the copy check

**Files:**
- Modify: `server/src/tournament_server/app.py` (create `app.state.attempt_limiter = AttemptLimiter()` in `create_app`; register an exception handler for `TooManyAttempts`)
- Modify: `server/src/tournament_server/routers/auth.py` (`login`)
- Modify: `server/src/tournament_server/routers/event.py` (copy branch of `POST /api/event`)
- Modify: `server/CLAUDE.md` (a short "Password attempts" section: rule, keys, 429 shape)
- Test: `server/tests/test_password_attempts_api.py`

**Interfaces:**
- Consumes: Task 1.
- Produces: `attempt_key(request: Request, target: str) -> str` in `attempt_limiter.py` returning `f"{host}|{target}"`, host = `request.client.host` or `"unknown"` when `request.client` is None. 429 handler returns `JSONResponse(status_code=429, content={"detail": f"Too many tries. Try again in {n} seconds.", "retry_after": n}, headers={"Retry-After": str(n)})`.

Order in `login`: unknown role → 422 (not counted) → `limiter.check(key)` → verify → on failure `record_failure` then 401; on success `record_success`. A missing credential counts as a failure. Order in copy: unknown source id → 404 (not counted) → `check(copy:<source_id>)` → verify → failure records and 403 (with existing rollback); success records success. The check must run before `verify_password`, so no bcrypt work during a wait.

- [ ] **Step 1: Write failing API tests** using the existing `client` fixture (and the copy helpers in `server/tests/event_copy_helpers.py` / patterns from `test_event_copy_api.py` for the copy cases). Replace the app's limiter clock via `client.app.state.attempt_limiter = AttemptLimiter(clock=...)` to avoid sleeping:
  - `test_login_sixth_wrong_try_gets_429`: 5 wrong admin logins → 401 each; 6th → 429, `Retry-After == "30"`, body `retry_after == 30`, detail `"Too many tries. Try again in 30 seconds."`.
  - `test_login_correct_password_refused_during_wait`: after 5 misses the right password → 429; advance clock 30 s → 200.
  - `test_login_success_clears_count`: 4 misses, success, 4 misses → all 401, never 429.
  - `test_login_roles_counted_separately`: 5 wrong scorer logins → admin login with the right password → 200.
  - `test_login_unknown_role_not_counted`: 6 logins with role `"nobody"` → all 422; then a wrong admin login → 401.
  - `test_copy_sixth_wrong_source_password_gets_429`: 5 wrong `admin_password` copies → 403; 6th → 429 with the same body shape; no event was created (`GET /api/event` still says none).
  - `test_copy_unknown_source_not_counted`: 6 copies with a bogus `source_id` → all 404; then a wrong password on the real source → 403.
- [ ] **Step 2: Run** `.venv/bin/pytest tests/test_password_attempts_api.py -q` — expect failures (401/403 where 429 is expected).
- [ ] **Step 3: Implement** the wiring, handler, and `server/CLAUDE.md` section.
- [ ] **Step 4: Run** `.venv/bin/pytest -q` (whole suite) — all pass.
- [ ] **Step 5: Commit** the five files: "Sign-in and the old-event password check slow down after five wrong tries (429 with Retry-After)".

### Task 3: `tm reset-admin-password`

**Files:**
- Create: `server/src/tournament_server/services/role_passwords.py`
- Modify: `server/src/tournament_server/routers/auth.py` (`change_password` calls the service)
- Modify: `server/src/tournament_server/cli.py`
- Modify: `server/CLAUDE.md` (document the command next to `tm test-plugin`)
- Test: `server/tests/test_cli_reset_admin_password.py`

**Interfaces:**
- Produces: `set_role_password(db: Session, role: str, password: str) -> int` — sets `password_hash` and `password_encrypted` (calling `get_password_encryption_key(db)` first, as `change_password` does now), revokes that role's unrevoked `AuthSession` rows, commits, returns the number revoked. Raises `LookupError` when the role has no credential. `change_password` keeps its 404 by catching it.
- CLI: `tm reset-admin-password PATH [--password-stdin] [--server-stopped]`; returns exit code 0 on success, 1 on any refusal.

CLI behaviour, in order:
1. `Path(PATH)` doesn't exist → `ERROR: <path> does not exist.` exit 1. (Never create a file.)
2. Resolved path equals resolved `load_config(resolve_config_path()).last_opened_path` and no `--server-stopped` → `ERROR: <path> is the event the server opens. Stop the server (or switch it to another event), then run again with --server-stopped.` exit 1.
3. `ensure_schema_current(make_engine(path), path)`; on `SchemaMismatchError` print `ERROR: <message>` exit 1.
4. Read the password: with `--password-stdin` one line from stdin (strip trailing newline); otherwise `getpass.getpass("New admin password: ")` and `getpass.getpass("Type it again: ")`. Empty → `ERROR: The password can't be empty.`; mismatch → `ERROR: The two passwords don't match.` exit 1.
5. `set_role_password(db, "admin", password)`; `LookupError` → `ERROR: <path> has no event set up yet, so it has no admin password.` exit 1.
6. Print `Admin password changed for <path>. <n> admin session(s) signed out.` exit 0.

- [ ] **Step 1: Write failing tests** calling `cli.main([...])` with `TOURNAMENT_CONFIG_PATH` pointed at a temp config (monkeypatch env), `capsys`, and stdin via `monkeypatch.setattr("sys.stdin", io.StringIO("newpass\n"))`. Build event files by creating an app on a temp path and `POST /api/event` (follow `conftest.py`'s `client` fixture), then signing in as admin once so a session exists; dispose the app before running the CLI.
  - `test_reset_sets_password_and_signs_out_admins`: exit 0; output contains `1 admin session(s) signed out`; a fresh app on that file accepts `newpass` for admin and refuses the old one; the old refresh token is refused by `POST /api/auth/refresh`.
  - `test_reset_updates_revealable_copy`: after reset, `GET /api/auth/passwords/admin` (signed in with `newpass`) returns `newpass`.
  - `test_reset_refuses_missing_file`: nonexistent path → exit 1 and the path still doesn't exist.
  - `test_reset_refuses_open_event_without_flag`: config `last_opened_path` = the file → exit 1, message mentions `--server-stopped`; with the flag → exit 0.
  - `test_reset_refuses_mismatch_and_empty`: patch `getpass.getpass` to return `"a"` then `"b"` → exit 1 "don't match"; `--password-stdin` with `"\n"` → exit 1 "can't be empty". Password unchanged in both.
  - `test_reset_refuses_file_without_event`: a schema-current file with no event (create via `ensure_schema_current` only) → exit 1 "no event set up yet".
  - `test_reset_refuses_older_build_file`: a SQLite file with a mismatched schema (e.g. one table `CREATE TABLE teams (id INTEGER)`) → exit 1, output starts with `ERROR:`.
  - Existing `PATCH /api/auth/passwords/{role}` tests must still pass unchanged.
- [ ] **Step 2: Run** `.venv/bin/pytest tests/test_cli_reset_admin_password.py -q` — expect failures.
- [ ] **Step 3: Implement** service, refactor `change_password`, CLI subcommand, docs.
- [ ] **Step 4: Run** `.venv/bin/pytest -q` — all pass.
- [ ] **Step 5: Commit** the five files: "tm reset-admin-password: set a new admin password for an event file on the server machine".

### Task 4: Admin app shows the slow-down message

**Files:**
- Modify: `frontend/packages/shared/src/api-client.ts` (add and export the helper; export from the package index if that's how `ApiError` is exported)
- Modify: `frontend/apps/admin/src/routes/LoginRoute.tsx`
- Modify: `frontend/apps/admin/src/routes/EventsNewRoute.tsx`
- Modify: `frontend/apps/admin/src/i18n/en/admin.json`, `frontend/apps/admin/src/i18n/zh/admin.json` (`errors.tooManyTries`)
- Test: `frontend/packages/shared/tests/` (helper unit test, matching the package's existing test layout), `frontend/apps/admin/tests/unit/loginReturn.test.tsx` or a new `LoginRoute.test.tsx`, `frontend/apps/admin/tests/unit/EventsNewRoute.test.tsx`
- Test: `frontend/apps/admin/tests/e2e/passwordAttempts.spec.ts` (new), `frontend/apps/admin/tests/e2e/newEventFromPrevious.spec.ts` (one added test)

**Interfaces:**
- Consumes: Task 2's 429 body.
- Produces: `retryAfterSeconds(error: unknown): number | null` — returns `body.retry_after` when `error` is an `ApiError` with `status === 429` and a numeric `retry_after`, else `null`.

Login page: if `retryAfterSeconds(err)` is a number, show `t("errors.tooManyTries", { seconds })`; else the existing `login.invalidCredentials`. New-event page: same check before the existing `mutation.error.detail` fallback.

- [ ] **Step 1: Write failing tests:**
  - Shared: `retryAfterSeconds(new ApiError(429, "x", { retry_after: 30 })) === 30`; `null` for 401, for 429 without a body, for a non-ApiError.
  - Login unit: a mocked 429 login shows "Too many tries. Try again in 30 seconds."; a 401 still shows "Invalid role or password."
  - EventsNewRoute unit: `shows the localized slow-down message` — with i18n set to zh, a 429 on create shows "尝试次数过多。请在 30 秒后再试。", not the server's English detail.
  - E2E `passwordAttempts.spec.ts` on its own isolated server (`startIsolatedServer({ backendPort: 8313, frontendPort: 5374 })`, set up an event via the API as other isolated-server specs do): five wrong admin sign-ins show "Invalid role or password."; the sixth shows "Too many tries. Try again in 30 seconds."
  - E2E in `newEventFromPrevious.spec.ts`: a new test that calls `startTarget()`, then submits the copy form with a wrong old-event password six times; the sixth shows "Too many tries. Try again in 30 seconds." and no event was created.
- [ ] **Step 2: Run** `cd frontend && npm test --workspaces --if-present` (or each workspace's vitest) — new tests fail.
- [ ] **Step 3: Implement.**
- [ ] **Step 4: Run** unit tests, `npx tsc --noEmit` in admin and shared, and `cd apps/admin && npx playwright test passwordAttempts.spec.ts newEventFromPrevious.spec.ts` — all pass.
- [ ] **Step 5: Commit** the listed files: "Admin app: show the wait after too many wrong passwords (en, zh)".
