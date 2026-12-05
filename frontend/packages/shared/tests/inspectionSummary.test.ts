import { describe, expect, it } from "vitest";
import { isPassed, statusByTeam, type InspectionList } from "../src/inspection";

const LIST: InspectionList = {
  enabled: true,
  item_count: 3,
  teams: [
    { team_id: 1, status: "passed", checked_count: 3, updated_at: null, updated_by: null },
    { team_id: 2, status: "partial", checked_count: 1, updated_at: null, updated_by: null },
  ],
  totals: { checked_in: 2, passed: 1, partial: 1, not_started: 0, field_fail: 0 },
};

describe("inspection summary", () => {
  it("statusByTeam is null when inspection is off; isPassed treats null as passed", () => {
    expect(statusByTeam(undefined)).toBeNull();
    expect(statusByTeam({ ...LIST, enabled: false })).toBeNull();
    expect(isPassed(null, 99)).toBe(true);
    const map = statusByTeam(LIST)!;
    expect(map.get(2)).toBe("partial");
    expect(isPassed(map, 1)).toBe(true);
    expect(isPassed(map, 2)).toBe(false);
    expect(isPassed(map, 99)).toBe(false);
  });
});
