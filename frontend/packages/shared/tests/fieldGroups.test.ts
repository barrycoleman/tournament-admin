import { describe, expect, it } from "vitest";
import { matchFields, matchStripAllianceId, sideFields, type ScoresheetField } from "../src/scoresheet";

function field(name: string, scope: ScoresheetField["scope"]): ScoresheetField {
  return {
    name, label: name, data_type: "integer", widget: "counter", min: 0, max: null, step: 1,
    options: null, icon: null, scope, default: 0,
  };
}

const BALLS = field("balls", "alliance");
const WINNER = field("auto_winner", "match");
const AWP = field("awp", "alliance");
const PARK = field("park", "team");
const BONUS = field("bonus", "match");
const SCHEMA = [BALLS, WINNER, AWP, PARK, BONUS];
const AUTONOMOUS = { winner_field: "auto_winner", win_point_field: "awp" };

describe("matchFields", () => {
  it("keeps the match-scope fields in schema order", () => {
    expect(matchFields(SCHEMA)).toEqual([WINNER, BONUS]);
  });

  it("is empty for a schema with no match fields", () => {
    expect(matchFields([BALLS, AWP])).toEqual([]);
  });
});

describe("sideFields", () => {
  it("keeps every other field in schema order outside finals", () => {
    expect(sideFields(SCHEMA, { finals: false, autonomous: AUTONOMOUS })).toEqual([BALLS, AWP, PARK]);
  });

  it("drops the win point field in finals", () => {
    expect(sideFields(SCHEMA, { finals: true, autonomous: AUTONOMOUS })).toEqual([BALLS, PARK]);
  });

  it("drops nothing more when the game declares no autonomous fields", () => {
    expect(sideFields(SCHEMA, { finals: true, autonomous: null })).toEqual([BALLS, AWP, PARK]);
    expect(sideFields(SCHEMA, { finals: true, autonomous: { winner_field: null, win_point_field: null } })).toEqual([
      BALLS,
      AWP,
      PARK,
    ]);
  });
});

describe("matchStripAllianceId", () => {
  it("picks the red alliance", () => {
    expect(
      matchStripAllianceId([
        { id: 4, station: "blue" },
        { id: 9, station: "red" },
      ])
    ).toBe(9);
  });

  it("falls back to the lowest id without a red alliance", () => {
    expect(
      matchStripAllianceId([
        { id: 8, station: "north" },
        { id: 3, station: "south" },
      ])
    ).toBe(3);
  });
});
