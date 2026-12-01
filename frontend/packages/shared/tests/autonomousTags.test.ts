import { describe, expect, it } from "vitest";
import { autonomousTags } from "../src/display/autonomous";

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
