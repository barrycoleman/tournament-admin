import { describe, expect, it } from "vitest";
import { orderInspectionTeams } from "../src";
import type { InspectionStatus } from "../src/inspection";

const team = (number: string, status: InspectionStatus) => ({ number, status });

describe("orderInspectionTeams", () => {
  const teams = [
    team("10B", "passed"),
    team("9A", "partial"),
    team("2C", "field_fail"),
    team("11D", "not_started"),
    team("1E", "passed"),
  ];

  it("puts teams still to inspect first, each part in number order", () => {
    expect(orderInspectionTeams(teams, "").map((row) => row.number)).toEqual(["9A", "11D", "1E", "2C", "10B"]);
  });

  it("keeps only numbers containing the search, ignoring case and spaces", () => {
    expect(orderInspectionTeams(teams, " 1 ").map((row) => row.number)).toEqual(["11D", "1E", "10B"]);
    expect(orderInspectionTeams(teams, "a").map((row) => row.number)).toEqual(["9A"]);
  });

  it("leaves the input array as it was", () => {
    const before = teams.map((row) => row.number);
    orderInspectionTeams(teams, "");
    expect(teams.map((row) => row.number)).toEqual(before);
  });
});
