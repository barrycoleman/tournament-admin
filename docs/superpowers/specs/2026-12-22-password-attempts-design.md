# Password attempts: slow-down and admin password reset

Status: approved by the owner 2026-12-22. Small change; short design.

## Why

The owner wants the server protected against password guessing, but
admins often forget passwords, especially for past events. So wrong
guesses are slowed down, never locked out, and a forgotten admin password
can be reset by whoever has the server machine.

Today `POST /api/auth/login` (every password role) and the old-event
admin password check in `POST /api/event` with `copy_from` accept
unlimited tries, and there is no way back into an event file whose admin
password is lost.

## Goals

1. Slow down repeated wrong passwords on every password check.
2. A command, run on the server machine, that sets a new admin password
   for an event file.

## Non-goals and anti-goals

- No lockout: a person who knows the password always gets in once the
  wait is over.
- No limit shared across all clients: one person mistyping on a busy
  meet day must not slow everyone else (the owner's balance; a security
  review had suggested a global limit too).
- Device sign-in (pairing token, not a password) and pairing codes
  (typed by a signed-in admin) are out of scope.
- Nothing is persisted; this is not an audit trail.

## Approaches

- **Per client and target, in memory (chosen).** Each client address
  gets its own counter per role it signs in as, and per old event it tries
  to copy from. One client's slow-down never blocks another, and missing
  the scorer password never slows the admin sign-in.
- Global limit across all clients: stronger against many-address
  guessing, which a LAN event doesn't face, but one mistyping person
  would slow everyone. Rejected.
- Stored in the event file: survives restarts, but the owner chose
  memory-only so a restart is an easy way out of a long wait.

## Design

### Slow-down

- Key: (client address from `request.client.host`, target). In the
  packaged server every browser connects directly, so each device has
  its own address. Under the Vite dev proxy every client shows as
  127.0.0.1 and shares one count; that is accepted for development. Target is
  `login:<role>` or `copy:<source_id>`.
- After 5 wrong tries, the client must wait 30 s. Each further miss
  after a wait doubles the wait (30 s, 60 s, 120 s, 240 s), capped at
  300 s.
- A correct password clears that key's count.
- While waiting, the password is not checked at all. The server answers
  **429** with a `Retry-After` header (whole seconds, rounded up) and a
  JSON body `{"detail": "Too many tries. Try again in N seconds.",
  "retry_after": N}`.
- Unknown role names (422) and unknown copy sources (404) do not count.
- Kept in a process-wide object on `app.state`, so tests get a fresh one
  per app and a server restart clears it. Time comes from an injectable
  clock so tests don't sleep.
- Entries for keys whose wait ended long ago may be pruned; the builder
  picks how (bounded memory is the only requirement).

### Frontend

- The admin sign-in page and the "Set up your event" copy form show the
  server's 429 message, including the seconds. The message comes from the
  server (English-only, like other server errors here); the frontend adds
  a localized fallback, en and zh, "Too many tries. Try again in
  {{seconds}} seconds.", used from `retry_after` so zh users get zh text.
- No countdown timer; the message is enough.

### `tm reset-admin-password <event file>`

- Runs on the server machine; there is no network path to it.
- Prompts for the new password twice with no echo (`getpass`); refuses an
  empty password or a mismatch. A `--password-stdin` flag reads it from
  standard input for scripts and tests.
- Sets the admin credential's password hash and its reversible copy (the
  one Settings › Passwords reveals), and revokes every admin session in
  that file, exactly as changing the password in the app does. The
  builder factors the shared part out of `change_password` so both use
  one function.
- Refuses the file the server config says is open now
  (`last_opened_path`), with a message to stop the server or switch it to
  another event first. Opening a live event file while the server runs
  has corrupted writes before. The config keeps naming that file after
  the server stops, so the message says to run again with
  `--server-stopped` once the server is stopped; that flag skips this
  check. (Builder's call: detecting a running server by its port is
  unreliable because the server falls back to another free port.)
- Refuses a path that doesn't exist, rather than creating an empty
  database there.
- A file made by an older build gets the same "can't be used" message the
  server gives; a file with no event set up yet is refused with a plain
  message.
- Prints which file was changed and that admins were signed out.

## Testing

- pytest unit tests for the limiter (thresholds, doubling, cap, reset on
  success, per-key isolation, clock injected).
- API tests on a real app and temp SQLite file for 429 on login and on
  copy, `Retry-After`, recovery after the wait, and that a correct
  password during the wait is still refused.
- CLI tests: reset works and the new password signs in, old sessions are
  revoked, refuses the open file, mismatch, empty, older-format file.
- Playwright: admin sign-in shows the slow-down message after 5 misses;
  the copy form shows it after 5 wrong old-event passwords.

## Left to the builder

Pruning strategy, module names, and exact test layout.
