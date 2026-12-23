import { describe, expect, it } from "vitest";
import type { LiveMatch } from "@tournament-admin/shared";
import { initI18n } from "@tournament-admin/shared";
import enAdmin from "../../src/i18n/en/admin.json";
import { buildPaletteItems, searchPalette, type PaletteInput } from "../../src/palette/paletteItems";

const i18n = initI18n({ en: { translation: enAdmin } });
const t = i18n.t.bind(i18n) as PaletteInput["t"];

const match = (id: number, label: string): LiveMatch => ({ id, session_id: 1, label, field_id: 7 }) as LiveMatch;

function input(overrides: Partial<PaletteInput> = {}): PaletteInput {
  return {
    t,
    sessions: [{ id: 1, label: "Saturday", session_date: null, timezone: null } as never],
    activeSessionId: 1,
    matches: [match(10, "Q10"), match(1, "Q1"), match(2, "Q2")],
    teams: [
      { id: 1, number: "11A", name: "Alpha", division_id: null },
      { id: 2, number: "22B", name: "Bravo", division_id: null },
    ],
    fieldName: () => "Field 1",
    skillsEnabled: false,
    from: { pathname: "/sessions/1/matches", search: "?team=22B", kind: "other" },
    ...overrides,
  };
}

describe("palette items", () => {
  it("exact match label ranks first", () => {
    const found = searchPalette(buildPaletteItems(input()), "q1");
    expect(found.map((i) => i.label).slice(0, 2)).toEqual(["Q1", "Q10"]);
  });

  it("team by number and by name", () => {
    const items = buildPaletteItems(input());
    expect(searchPalette(items, "22b")[0].label).toBe("22B Bravo");
    expect(searchPalette(items, "alpha")[0].label).toBe("11A Alpha");
  });

  it("has a Violations page entry", () => {
    const item = searchPalette(buildPaletteItems(input()), "violations")[0];
    expect(item.to).toBe("/violations");
  });

  it("team goes to filtered matches", () => {
    const team = searchPalette(buildPaletteItems(input()), "11a")[0];
    expect(team.to).toBe("/sessions/1/matches?team=11A");
  });

  it("match carries scoring origin state", () => {
    const q1 = searchPalette(buildPaletteItems(input()), "q1")[0];
    expect(q1.to).toBe("/sessions/1/matches/1/score");
    expect(q1.state).toEqual({
      from: { pathname: "/sessions/1/matches", search: "?team=22B", kind: "other", label: "Matches (Saturday)" },
    });
  });

  it("an empty query lists only pages and actions", () => {
    const found = searchPalette(buildPaletteItems(input()), "", 100);
    expect(found.every((i) => i.kind === "page" || i.kind === "action")).toBe(true);
    expect(found.map((i) => i.label)).toContain("Pair a device");
    expect(found.map((i) => i.label)).toContain("Rankings (Saturday)");
  });

  it("paletteItems without an active session", () => {
    const items = buildPaletteItems(input({ activeSessionId: null, matches: [match(1, "Q1")] }));
    expect(items.some((i) => i.kind === "match")).toBe(false);
    expect(items.find((i) => i.kind === "team")?.to).toBe("/teams");
    expect(items.some((i) => i.label === "Generate schedule")).toBe(false);
    expect(items.some((i) => i.label === "Match Control")).toBe(false);
  });

  it("pair a device focuses the code field, switch event focuses its button", () => {
    const items = buildPaletteItems(input());
    expect(items.find((i) => i.label === "Pair a device")).toMatchObject({ to: "/devices", focus: "#pair-code" });
    expect(items.find((i) => i.label === "Switch event")).toMatchObject({
      to: "/sessions/1/matches?team=22B",
      focus: "#switch-event",
    });
  });
});
