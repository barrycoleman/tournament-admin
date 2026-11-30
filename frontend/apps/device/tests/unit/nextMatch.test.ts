import { describe, expect, it } from "vitest";
import { nextMatch, scheduleOrder, type ListedMatch, type MatchStatus } from "../../src/scorer/nextMatch";

const ME = 7;
const OTHER = 8;

function match(id: number, fieldId: number | null, extra: Partial<ListedMatch> = {}): ListedMatch {
  return { id, field_id: fieldId, status: "scheduled", time_slot: id, match_number: id, ...extra };
}

function statuses(entries: [number, Partial<MatchStatus>][] = []): Map<number, MatchStatus> {
  return new Map(entries.map(([id, s]) => [id, { has_draft: false, viewer_device_ids: [], ...s }]));
}

// Field 1 has matches 1 and 3, field 2 has 2 and 4.
const MATCHES = [match(4, 2), match(2, 2), match(3, 1), match(1, 1)];

describe("nextMatch", () => {
  const cases: { name: string; matches: ListedMatch[]; status: Map<number, MatchStatus>; field: number | null; want: number | null }[] = [
    { name: "own field: the field's first match in schedule order", matches: MATCHES, status: statuses(), field: 2, want: 2 },
    { name: "roaming: the session's first match on any field", matches: MATCHES, status: statuses(), field: null, want: 1 },
    {
      name: "skips a match another device is viewing",
      matches: MATCHES,
      status: statuses([[1, { viewer_device_ids: [OTHER] }]]),
      field: null,
      want: 2,
    },
    {
      name: "doesn't skip a match only this device is viewing",
      matches: MATCHES,
      status: statuses([[1, { viewer_device_ids: [ME] }]]),
      field: 1,
      want: 1,
    },
    {
      name: "skips a match this device and another are both viewing",
      matches: MATCHES,
      status: statuses([[1, { viewer_device_ids: [ME, OTHER] }]]),
      field: 1,
      want: 3,
    },
    {
      name: "doesn't skip a match with only a draft",
      matches: MATCHES,
      status: statuses([[1, { has_draft: true }]]),
      field: 1,
      want: 1,
    },
    {
      name: "skips completed and not played matches",
      matches: [match(1, 1, { status: "completed" }), match(3, 1, { status: "not_played" }), match(5, 1)],
      status: statuses(),
      field: 1,
      want: 5,
    },
    {
      name: "null when none are left on the field",
      matches: [match(1, 1, { status: "completed" }), match(2, 2)],
      status: statuses(),
      field: 1,
      want: null,
    },
    {
      name: "null when every match left is being scored elsewhere",
      matches: [match(1, 1)],
      status: statuses([[1, { viewer_device_ids: [OTHER] }]]),
      field: null,
      want: null,
    },
    {
      name: "time slot comes before match number",
      matches: [match(1, 1, { time_slot: 5, match_number: 1 }), match(2, 1, { time_slot: 2, match_number: 9 })],
      status: statuses(),
      field: 1,
      want: 2,
    },
  ];
  for (const c of cases) {
    it(c.name, () => {
      expect(nextMatch(c.matches, c.status, c.field, ME)).toBe(c.want);
    });
  }
});

describe("scheduleOrder", () => {
  it("sorts by time slot, then match number, with matches that have no slot last", () => {
    const sorted = [
      match(1, 1, { time_slot: null, match_number: 1 }),
      match(2, 1, { time_slot: 3, match_number: 4 }),
      match(3, 1, { time_slot: 3, match_number: 2 }),
      match(4, 1, { time_slot: 1, match_number: 7 }),
    ].sort(scheduleOrder);
    expect(sorted.map((m) => m.id)).toEqual([4, 3, 2, 1]);
  });
});
