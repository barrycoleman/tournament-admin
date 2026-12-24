import { beforeEach, describe, expect, it } from "vitest";
import {
  barReducer,
  formatViolationTime,
  barView,
  initialBarState,
  isKeptMinor,
  keepNewOrder,
  markerCount,
  markerSummaryOf,
  matchChips,
  orderTypesByUseCount,
  rememberKeptMinor,
  summaryAtLimit,
  resetKeptMinors,
  type BarState,
  type Question,
  type TeamSummary,
  type ViolationType,
} from "../src/violations";

const summary = (over: Partial<TeamSummary> = {}): TeamSummary => ({
  team_id: 1,
  minors: [],
  majors: [],
  yellow_cards: 0,
  latest_note: null,
  note_count: 0,
  ...over,
});

const type = (id: number, label: string, use_count = 0, archived = false): ViolationType => ({
  id,
  label,
  threshold: 3,
  source: "custom",
  archived,
  use_count,
});

describe("matchChips", () => {
  it("hides zero minors and zero majors", () => {
    const chips = matchChips(
      summary({
        minors: [{ type_id: 1, label: "Pinning", count: 0, total: 2, threshold: 3 }],
        majors: [{ type_id: 2, label: "Crossing", count: 0 }],
      }),
    );
    expect(chips).toEqual([]);
  });

  it("warns at the threshold and not below it", () => {
    const chips = matchChips(
      summary({
        minors: [
          { type_id: 1, label: "Pinning", count: 3, total: 3, threshold: 3 },
          { type_id: 2, label: "Contact", count: 2, total: 2, threshold: 3 },
        ],
      }),
    );
    expect(chips.map((c) => [c.label, c.warn])).toEqual([
      ["Contact", false],
      ["Pinning", true],
    ]);
  });

  it("orders minors, majors, then yellow", () => {
    const chips = matchChips(
      summary({
        minors: [{ type_id: 1, label: "Pinning", count: 1, total: 1, threshold: 3 }],
        majors: [{ type_id: 2, label: "Crossing", count: 2 }],
        yellow_cards: 1,
      }),
    );
    expect(chips.map((c) => c.kind)).toEqual(["minor", "major", "yellow"]);
    expect(chips[1]).toMatchObject({ kind: "major", count: 2 });
    expect(chips[2]).toMatchObject({ kind: "yellow", count: 1, typeId: null });
  });
});

describe("markerCount", () => {
  it("adds current minors and majors", () => {
    expect(markerCount({ yellow_cards: 0, majors: 1, current_minors: 2, at_limit: false })).toBe(3);
  });
});

describe("type order", () => {
  it("orders by use_count, then label, dropping archived", () => {
    const ordered = orderTypesByUseCount([
      type(1, "Zed", 3),
      type(2, "Alpha", 3),
      type(3, "Top", 5),
      type(4, "Gone", 9, true),
    ]);
    expect(ordered.map((t) => t.id)).toEqual([3, 2, 1]);
  });

  it("keepNewOrder keeps previous places, drops archived, appends new", () => {
    const types = [type(1, "A", 0, true), type(2, "B"), type(3, "C")];
    expect(keepNewOrder([2, 1], types).map((t) => t.id)).toEqual([2, 3]);
  });
});

describe("feedback bar", () => {
  const question: Question = {
    teamId: 1,
    teamLabel: "101",
    escalation: { type_id: 1, type_label: "Pinning", count: 3, threshold: 3 },
  };
  const recorded = { kind: "recorded", entryId: 7, teamLabel: "202", typeLabel: "Contact" } as const;
  let state: BarState;
  beforeEach(() => {
    state = barReducer(initialBarState, { type: "ask", question });
  });

  it("shows the hint when idle", () => {
    expect(barView(initialBarState)).toEqual({ kind: "hint" });
  });

  it("shows a recorded message over a question, then the question again on expiry", () => {
    state = barReducer(state, { type: "show", message: recorded });
    expect(barView(state).kind).toBe("recorded");
    state = barReducer(state, { type: "expire", entryId: 7 });
    expect(barView(state)).toEqual({ kind: "question", question });
  });

  it("ignores an expiry for another entry", () => {
    state = barReducer(state, { type: "show", message: recorded });
    state = barReducer(state, { type: "expire", entryId: 8 });
    expect(barView(state).kind).toBe("recorded");
  });

  it("answer clears the question", () => {
    state = barReducer(state, { type: "answer" });
    expect(barView(state)).toEqual({ kind: "hint" });
  });

  it("an error shows over a question and clearError returns to it", () => {
    const error = { kind: "error", what: "Record", reason: "offline", retry: () => {} } as const;
    state = barReducer(state, { type: "show", message: error });
    expect(barView(state).kind).toBe("error");
    state = barReducer(state, { type: "clearError" });
    expect(barView(state)).toEqual({ kind: "question", question });
  });

  it("clearError leaves a recorded message alone and expire leaves an error alone", () => {
    state = barReducer(state, { type: "show", message: recorded });
    expect(barReducer(state, { type: "clearError" })).toBe(state);
    const error = { kind: "error", what: "x", reason: "y", retry: () => {} } as const;
    const errored = barReducer(state, { type: "show", message: error });
    expect(barReducer(errored, { type: "expire", entryId: 7 })).toBe(errored);
  });
});

describe("kept minors", () => {
  beforeEach(resetKeptMinors);
  it("remembers a kept count only at that count", () => {
    rememberKeptMinor(5, 1, 3);
    expect(isKeptMinor(5, 1, 3)).toBe(true);
    expect(isKeptMinor(5, 1, 4)).toBe(false);
  });
});

describe("formatViolationTime", () => {
  const now = new Date(2026, 11, 23, 15, 0);

  it("shows only the time for today, in 24 hours", () => {
    expect(formatViolationTime(new Date(2026, 11, 23, 10, 3).toISOString(), now, "en-US")).toBe("10:03");
    expect(formatViolationTime(new Date(2026, 11, 23, 14, 5).toISOString(), now, "en-US")).toBe("14:05");
  });

  it("adds a short date for another day", () => {
    const text = formatViolationTime(new Date(2026, 11, 22, 9, 24).toISOString(), now, "en-US");
    expect(text).toContain("Dec 22");
    expect(text).toContain("09:24");
  });

  it("returns the input when it is not a date", () => {
    expect(formatViolationTime("nope", now)).toBe("nope");
  });
});

describe("summaryAtLimit and markerSummaryOf", () => {
  const minorOf = (count: number, threshold = 2) => ({ type_id: 1, label: "A", count, total: count, threshold });
  it("is at limit from the threshold up", () => {
    expect(summaryAtLimit(summary({ minors: [minorOf(1)] }))).toBe(false);
    expect(summaryAtLimit(summary({ minors: [minorOf(2)] }))).toBe(true);
    expect(summaryAtLimit(summary({ minors: [minorOf(3)] }))).toBe(true);
  });
  it("reduces a summary to its marker counts", () => {
    const s = summary({
      minors: [minorOf(2), { ...minorOf(1, 3), type_id: 2 }],
      majors: [{ type_id: 1, label: "A", count: 1 }, { type_id: 2, label: "B", count: 2 }],
      yellow_cards: 1,
    });
    expect(markerSummaryOf(s)).toEqual({ yellow_cards: 1, majors: 3, current_minors: 3, at_limit: true });
  });
});
