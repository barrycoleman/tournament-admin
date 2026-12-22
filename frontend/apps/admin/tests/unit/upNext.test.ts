import { describe, expect, it } from "vitest";
import type { LiveMatch } from "@tournament-admin/shared";
import { UP_NEXT_COUNT, upNextMatches } from "../../src/matchControl/upNext";

function m(id: number, o: Partial<LiveMatch> = {}): LiveMatch {
  return {
    id, session_id: 1, division_id: null, round_type: "qualification", match_number: id, label: `Q${id}`,
    field_id: 1, scheduled_time: new Date(2030, 0, 1, 10, id).toISOString(), status: "scheduled", phase: "not_started",
    phase_deadline: null, paused: false, remaining_seconds_at_pause: null, ended_early: false, is_finals: false,
    alliances: [], ...o,
  };
}

describe("upNextMatches", () => {
  it("skips started and completed matches", () => {
    const list = [m(1, { phase: "driver" }), m(2, { status: "completed", phase: "ended" }), m(3), m(4)];
    expect(upNextMatches(list, [1], null).map((x) => x.id)).toEqual([3, 4]);
  });
  it("skips completed and not-played matches even when their phase is not_started", () => {
    const list = [m(1, { status: "completed" }), m(2, { status: "not_played" }), m(3)];
    expect(upNextMatches(list, [1], null).map((x) => x.id)).toEqual([3]);
  });
  it("respects the field set's fields", () => {
    const list = [m(1, { field_id: 9 }), m(2)];
    expect(upNextMatches(list, [1], null).map((x) => x.id)).toEqual([2]);
  });
  it("excludes the next match", () => {
    const list = [m(1), m(2), m(3)];
    expect(upNextMatches(list, [1], list[0]).map((x) => x.id)).toEqual([2, 3]);
  });
  it("caps at five and keeps schedule order", () => {
    const list = [8, 3, 1, 7, 2, 6, 4, 5].map((id) => m(id));
    expect(UP_NEXT_COUNT).toBe(5);
    expect(upNextMatches(list, [1], null).map((x) => x.id)).toEqual([1, 2, 3, 4, 5]);
  });
});
