# Autonomous winner and autonomous win point (AWP)

Status: draft, 2026-12-01. Branch `autonomous-awp`.

## Why

In head-to-head games the autonomous period has two separate outcomes:

1. **The autonomous winner**: one result for the whole match, red, blue or
   tie. The side that wins usually gets bonus points in the match score; the
   game decides how many (and whether a tie gives anything).
2. **The autonomous win point (AWP)**: a yes/no for each side. A side earns it
   by completing a set of tasks during autonomous, entirely under its own
   control, so both sides can earn it in the same match, whoever won the
   autonomous period. It adds nothing to the match score. It is one extra win
   point in the qualification rankings.

Today a game can only declare fields that belong to an alliance or a team. The
example game therefore puts "Autonomous Winner" on each alliance's sheet, so
the scorer sees it twice and can set the two sides to contradicting answers,
and its scoring adds the bonus to both sides because `calculate_score()` is
never told which side it is scoring. There is no way for a game to declare an
AWP at all, because win points are computed by the core server.

## Goals

- A game can declare scoresheet fields that belong to the **match**, entered
  once and shown once.
- A game's `calculate_score()` knows which side it is scoring, so a match field
  like the autonomous winner can give points to one side only.
- A game can name one of its alliance fields as the **AWP**; the core server
  then adds one win point per earned AWP in qualification rankings.
- Scorer tablet, admin scoring page and TVs show the autonomous result once,
  and the TV shows who won autonomous in plain words.

## Non-goals

- Redesigning the game scoring layouts (owner: later, separate work).
- Any AWP effect on finals, awards logic or skills.
- More than two sides. Match fields and the AWP are for head-to-head games
  with `alliance_count: 2`; nothing here is built for more.

## Owner rules (decided 2026-12-01)

- The autonomous winner is one choice per match: red, blue or tie.
- The game decides the bonus for an autonomous win (and a tie).
- The AWP is per side; red and blue can both earn it in one match.
- The AWP is a ranking win point only, never match points.
- The AWP never counts in finals.
- A match marked not played gives no AWP.
- A team marked no-show or DQ in a match gets no AWP from it.
- TV score display: the side that won autonomous shows "Won Autonomous"; a tie
  shows "Autonomous Tie" on both sides; the side that lost shows nothing.

## Design

### 1. Match-scoped fields (plugin contract)

A scoresheet field's `scope` may now be `"match"` as well as `"alliance"` and
`"team"`.

- Allowed only in a `head_to_head` game's teamwork `scoresheet_schema()`.
  Conformance rejects `"match"` in a `cooperative_score` game (its sheet is
  already shared) and in `skills_scoresheet_schema()` (one team, no match).
  *My call.*
- **Storage** (*my call*): a match field's value is kept in **every** alliance's
  sheet, identical on each side. Each alliance's draft and `ScoreRecord`
  therefore stays self-contained, and `calculate_score()` still takes one
  alliance's sheet.
  - Draft: a PATCH to either alliance's draft that changes a match item
    applies it to every alliance draft of the match, in the same transaction
    and under `DRAFT_WRITE_LOCK`; each changed draft gets its `version` bumped
    and its own `score_draft_changed` broadcast. `item_meta` records who and
    when, as for any item.
  - Submit writes each alliance's record with the shared value.
  - Per-alliance score route (`POST …/alliances/{id}/score`), *my call*,
    following the cooperative mirror's rules:
    - The submitted match items are copied into the match's other alliance
      record when it exists (only the match-scoped keys; its other data and
      team flags are untouched), and into its draft when it has no record
      yet, so the later Submit carries the same value.
    - A scorer or referee submission that would change a match item on the
      other side's already-submitted record is refused with the existing
      409 `SCORE_ALREADY_SUBMITTED_DETAIL`, before anything is written;
      sending the same value is allowed.
    - An admin correction always copies. No record is created for a side
      that has none.
    - Ranking recompute and broadcasts run as for any score write.
- Team flags do not touch match fields. A match item is not "red's" or
  "blue's", so changing it does **not** clear either side's done mark
  (*my call*; done marks are cleared by an edit to that side's own items).

### 2. `calculate_score()` knows its side (plugin contract)

`calculate_score(scoresheet, alliance)` takes an optional second argument: the
alliance's station string (`"red"`, `"blue"`, or `"solo"` for a score-chase
finals run). The core server inspects the function's signature once at load:
a one-parameter function keeps being called with the sheet only, so existing
plugins work unchanged (*my call*). Every core call site (`score_submission`,
`drafts`, `team_flags`, live scores, any other caller found by grep) passes the
station. Conformance checks determinism and an `int` result for `"red"` and
`"blue"` when the function takes the second argument, and also for `"solo"`
when the game's `finals_format` is `score_chase`.

**Score-chase finals runs** (one side, station `"solo"`), *my call*: match
fields don't apply. The Match strip is hidden, the run's sheet keeps each match
field at its default, and a PATCH or score that sets a match item on a solo
run is a 422. A game decides what `"solo"` scores; the example game gives no
autonomous bonus to a solo run (its winner can only be red or blue).

### 3. Autonomous declaration (plugin contract)

`match_format()` may declare an optional `autonomous` object (*my call* on the
shape):

```python
"autonomous": {
    "winner_field": "auto_winner",       # optional
    "win_point_field": "awp",            # optional
}
```

- `winner_field` names a match-scoped `enum` field whose options include
  `"red"`, `"blue"` and `"tie"` (other options allowed, e.g. `"none"` for
  "not decided"; they show nothing). This is what lets the core and the TV
  show the result without understanding the game.
- `win_point_field` names an alliance-scoped `boolean` field: the AWP.
- Conformance rejects an unknown key, a name that isn't in the schema, the
  wrong scope or data type, or missing options. Both keys are only allowed in
  a `head_to_head` game.

### 4. AWP in rankings (core server)

In `services/ranking.py::_head_to_head_stats`, for every completed
qualification match counted today, a team gets **+1 win point** when its
alliance's sheet has the `win_point_field` set true, unless that team is
flagged no-show or DQ in that match. A partner who is not flagged still gets it
(*my reading*: the rule is per team, the same as the win/tie/loss points).

- Finals and practice matches never reach this code; not-played matches have
  no record. Nothing else needed for those rules.
- Strength of schedule already sums opponents' win points, so it includes
  AWPs automatically. Season standings sum session matches the same way.
- An AWP is counted whatever the match result (win, tie or loss).
- Rankings pages show win points as today; no separate AWP column
  (*my call*; easy to add later).

### 5. Scoring pages (shared `LiveScoringView`, admin and tablet)

- Match fields render **once**, in a "Match" strip above the alliance sheets,
  in schema order, on the live page, the review step and the read-only /
  correction view.
- On the tablet the strip shows in every view (Both, Red only, Blue only):
  either scorer may set it, and the last change wins as for any item.
- The review step lists the match items once, under the strip, before each
  side's items.
- The AWP is an ordinary boolean on each side's sheet; no special widget.
- **The AWP is hidden in finals** (*my call*): it never counts there, so the
  scoring pages, review and read-only views leave the `win_point_field` out for
  a finals match (`MatchRead.is_finals`), and the server ignores it there. It
  stays on practice sheets so a practice match is scored like a real one.
  The autonomous winner shows in finals too, because its bonus points still
  count in the match score.
- New strings (strip heading, review heading) in English and Chinese.

### 6. TV displays

Where a side's score breakdown or total is shown after scoring (Match Results,
Last Scored Match, and anywhere else that already shows a scored match's sides),
using `match_format().autonomous.winner_field` from the event's match format:

- winner is that side: "Won Autonomous" under that side;
- `"tie"`: "Autonomous Tie" under both sides;
- the other side, or any other value: nothing.

When `win_point_field` is set and true for a side, that side also shows an
"AWP" tag (*my call*; owner described only the autonomous winner wording),
never on a finals match.

The In Match screen is not changed (*my call*): its live feed carries only
totals, and the result is shown once the match is scored.
The match field appears once in any per-item breakdown, not once per side.
Strings in English and Chinese; screens still pass the `expectFits` checks.

### 7. The example game (test fixture)

`tests/fixtures/plugins/games/example-game/` changes to the new shape:
`auto_winner` becomes `scope: "match"`, options `["red", "blue", "tie"]`,
default `"tie"`; a new alliance boolean `awp` ("Autonomous Win Point", default
false); `match_format()` declares
`"autonomous": {"winner_field": "auto_winner", "win_point_field": "awp"}`;
`calculate_score(scoresheet, alliance)` gives the autonomous winner 10 points
and nothing on a tie (*my call*, same 10 as today). Every test and E2E spec
that relies on the old per-alliance `auto_winner` or the old +10-each scoring
is updated. The other fixture games keep their current fields (they exercise
the one-argument `calculate_score` path). The untracked local copy in
`server/plugins/games/example-game/` is the owner's own and is not touched.
`GET /api/event/match-format` (`MatchFormatRead`) gains `autonomous`
(`{winner_field, win_point_field}` or null) so the frontends can read it.

## Constraints

- Brand-name rule, testing policy and en + zh strings as in the root
  `CLAUDE.md`.
- One schema migration is not expected (all data lives in existing JSON
  columns). If one turns out to be needed, edit the baseline in place.
- `server/CLAUDE.md` gains a short section on match fields, the
  `calculate_score` station argument and the `autonomous` declaration;
  `frontend/CLAUDE.md` notes the Match strip and TV wording.

## Tests (what must be pinned)

- Conformance: each new rule accepted and rejected (scope in cooperative and
  skills, bad `autonomous` names/types/options, two-argument
  `calculate_score`).
- Drafts: a match item PATCHed via red lands in both drafts, both versions
  bump, both broadcasts sent, neither done mark cleared.
- Submit and admin correction: both records carry the same value; correcting
  one side's match item updates the other's record and its score; a scorer's
  per-alliance submit that would change the other side's submitted value is a
  409, the same value passes; a side with no record gets the value in its draft.
- Score-chase solo run: no Match strip, a match item is a 422, conformance
  checks `"solo"`.
- AWP hidden on finals sheets and TV finals results.
- Scoring: red winner gives red +10 and blue nothing; tie gives neither.
- Ranking: AWP +1 for each unflagged team on the side; both sides at once;
  AWP on a losing side; no-show and DQ teams excluded while partner keeps it;
  finals and not-played unaffected; strength of schedule and season include it.
- Frontend unit: Match strip renders once in Both / Red only / Blue only and in
  review; TV "Won Autonomous" / "Autonomous Tie" / nothing / AWP tag.
- Playwright: tablet scores a match setting the autonomous winner once and an
  AWP for both sides, submits, and the TV and rankings show the result.

## Left to the builder

Exact component names, the strip's styling, where in `team_flags`/ranking the
AWP check lives, and how signature inspection is cached.
