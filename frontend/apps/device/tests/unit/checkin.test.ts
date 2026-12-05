import { describe, expect, it } from "vitest";
import type { InspectionStatus } from "@tournament-admin/shared";
import type { Participant, Team } from "../../src/display/api";
import { checkinSummary } from "../../src/display/logic/checkin";

const team = (id: number, number: string, division_id: number | null = 4): Team => ({ id, number, name: `T${id}`, division_id, city: null, state: null, country: null });
const part = (id: number, team_id: number, checked_in: boolean): Participant => ({ id, session_id: 1, team_id, checked_in });
const teams = new Map([team(1, "83897A"), team(2, "10A"), team(3, "9A"), team(4, "7Z", 5)].map((t) => [t.id, t]));
const all = () => true;
const inFour = (r: { division_id: number | null }) => r.division_id === 4;

describe("checkinSummary", () => {
  it("counts the teams checked in and lists them in team-number order", () => {
    const s = checkinSummary([part(1, 1, true), part(2, 2, false), part(3, 3, true)], teams, inFour);
    expect(s.checkedIn).toBe(2);
    expect(s.total).toBe(3);
    expect(s.rows.map((r) => [r.team.number, r.checkedIn])).toEqual([["9A", true], ["10A", false], ["83897A", true]]);
  });

  it("lists a team with no participation row as not checked in", () => {
    const s = checkinSummary([part(1, 1, true)], teams, inFour);
    expect(s.rows.map((r) => [r.team.number, r.checkedIn])).toEqual([["9A", false], ["10A", false], ["83897A", true]]);
    expect(s.checkedIn).toBe(1);
    expect(s.total).toBe(3);
  });

  it("lists every team, not checked in, before anyone has a participation row", () => {
    const s = checkinSummary([], teams, all);
    expect(s.total).toBe(4);
    expect(s.checkedIn).toBe(0);
    expect(s.rows.every((r) => !r.checkedIn)).toBe(true);
  });

  it("drops a team in another division, and does not count it", () => {
    const s = checkinSummary([part(1, 1, true), part(4, 4, true)], teams, inFour);
    expect(s.rows.map((r) => r.team.id)).toEqual([3, 2, 1]);
    expect(s.checkedIn).toBe(1);
    expect(s.total).toBe(3);
  });

  it("ignores a participant whose team is unknown", () => {
    const s = checkinSummary([part(1, 1, true), part(9, 99, true)], teams, all);
    expect(s.total).toBe(4);
    expect(s.checkedIn).toBe(1);
  });

  it("is empty when there are no teams at all", () => {
    const s = checkinSummary([part(1, 1, true)], new Map(), all);
    expect(s.rows).toEqual([]);
    expect(s.total).toBe(0);
  });
});

describe("checkinSummary with inspection", () => {
  const many = new Map(
    [team(1, "1A"), team(2, "2A"), team(3, "3A"), team(4, "4A"), team(5, "5A"), team(6, "6A")].map((t) => [t.id, t])
  );
  const parts = [part(1, 1, true), part(2, 2, true), part(3, 3, true), part(4, 4, true), part(5, 5, true), part(6, 6, false)];

  it("gives each row its status and counts the checked-in teams by status", () => {
    const inspection = new Map<number, InspectionStatus>([
      [1, "passed"],
      [2, "passed"],
      [3, "partial"],
      [4, "not_started"],
      [5, "field_fail"],
    ]);
    const s = checkinSummary(parts, many, all, inspection);
    expect(s.rows.map((r) => r.inspection)).toEqual(["passed", "passed", "partial", "not_started", "field_fail", null]);
    expect(s).toMatchObject({ checkedIn: 5, total: 6, inspected: 2, partial: 1, notStarted: 1, fieldFail: 1 });
  });

  it("counts a checked-in team missing from the statuses as not started, and ignores a team not checked in", () => {
    const inspection = new Map<number, InspectionStatus>([[6, "passed"]]);
    const s = checkinSummary(parts, many, all, inspection);
    expect(s.rows.find((r) => r.team.id === 1)!.inspection).toBe("not_started");
    expect(s.rows.find((r) => r.team.id === 6)!.inspection).toBeNull();
    expect(s).toMatchObject({ inspected: 0, partial: 0, notStarted: 5, fieldFail: 0 });
  });

  it("has no statuses and zero counts with inspection off", () => {
    const s = checkinSummary(parts, many, all, null);
    expect(s.rows.every((r) => r.inspection === null)).toBe(true);
    expect(s).toMatchObject({ inspected: 0, partial: 0, notStarted: 0, fieldFail: 0 });
    expect(checkinSummary(parts, many, all).rows[0].inspection).toBeNull();
  });
});
