import { describe, expect, it } from "vitest";
import { autonomousTags, matchAutonomousTags } from "../src/display/autonomous";

const format = { autonomous: { winner_field: "auto_winner", win_point_field: "awp" } };

describe("autonomousTags", () => {
  it("marks the winning side only", () => {
    const data = { auto_winner: "red" };
    expect(autonomousTags(format, data, "red", false).result).toBe("won");
    expect(autonomousTags(format, data, "blue", false).result).toBeNull();
  });
  it("marks a tie on both sides", () => {
    const data = { auto_winner: "tie" };
    expect(autonomousTags(format, data, "red", false).result).toBe("tie");
    expect(autonomousTags(format, data, "blue", false).result).toBe("tie");
  });
  it("shows nothing for none", () => {
    expect(autonomousTags(format, { auto_winner: "none" }, "red", false)).toEqual({ result: null, awp: false });
  });
  it("shows the win point unless the match is finals", () => {
    expect(autonomousTags(format, { awp: true }, "red", false).awp).toBe(true);
    expect(autonomousTags(format, { awp: true }, "red", true).awp).toBe(false);
    expect(autonomousTags(format, { awp: false }, "red", false).awp).toBe(false);
  });
  it("shows nothing without a config or data", () => {
    expect(autonomousTags({ autonomous: null }, { auto_winner: "red", awp: true }, "red", false)).toEqual({ result: null, awp: false });
    expect(autonomousTags({}, { auto_winner: "red" }, "red", false)).toEqual({ result: null, awp: false });
    expect(autonomousTags(format, undefined, "red", false)).toEqual({ result: null, awp: false });
  });
});

describe("matchAutonomousTags", () => {
  const match = {
    is_finals: false,
    alliances: [
      { id: 2, station: "blue", team_ids: [3, 4] },
      { id: 1, station: "red", team_ids: [1, 2] },
    ],
  };
  const row = (alliance_id: number, data: Record<string, string | boolean>, teams: { team_id: number; no_show: boolean; dq: boolean }[] = []) => ({ alliance_id, data, teams });
  it("reads the winner from the red sheet for both sides", () => {
    const scores = [row(1, { auto_winner: "red" }), row(2, { auto_winner: "blue" })];
    expect(matchAutonomousTags(format, match, scores, "red").result).toBe("won");
    expect(matchAutonomousTags(format, match, scores, "blue").result).toBeNull();
  });
  it("drops the win point when every team on the side is flagged", () => {
    const flag = (team_id: number, no_show: boolean, dq: boolean) => ({ team_id, no_show, dq });
    const scores = [row(1, { awp: true }, [flag(1, true, false), flag(2, false, true)]), row(2, { awp: true }, [flag(3, true, false)])];
    expect(matchAutonomousTags(format, match, scores, "red").awp).toBe(false);
    expect(matchAutonomousTags(format, match, scores, "blue").awp).toBe(true);
  });
});
