import { describe, expect, it } from "vitest";
import { skillsClockActions, skillsCountInSeconds, skillsClockPhase, skillsClockSeconds, type SkillsClockState } from "../src";

const NOW = Date.parse("2026-11-07T16:00:00Z");
const at = (ms: number) => new Date(NOW + ms).toISOString();
const timer = (overrides: Partial<SkillsClockState> = {}): SkillsClockState => ({
  phase: "ready",
  deadline: null,
  ended_early: false,
  paused: false,
  remaining_seconds: null,
  ...overrides,
});

describe("skills clock", () => {
  it("shows the full run length while ready", () => {
    expect(skillsClockSeconds(timer(), NOW, 60)).toBe(60);
    expect(skillsClockSeconds(timer({ remaining_seconds: 42 }), NOW, 60)).toBe(42);
    expect(skillsClockSeconds(timer(), NOW, null)).toBe(0);
  });

  it("counts down to the deadline while running and freezes while paused", () => {
    expect(skillsClockSeconds(timer({ phase: "running", deadline: at(45_000) }), NOW, 60)).toBe(45);
    expect(skillsClockSeconds(timer({ phase: "running", paused: true, remaining_seconds: 12 }), NOW, 60)).toBe(12);
  });

  it("reads a running timer past its deadline as ended, as the server does", () => {
    const late = timer({ phase: "running", deadline: at(-1) });
    expect(skillsClockPhase(late, NOW)).toBe("ended");
    expect(skillsClockSeconds(late, NOW, 60)).toBe(0);
    expect(skillsClockPhase(timer({ phase: "running", paused: true, deadline: at(-1) }), NOW)).toBe("running");
  });

  it("freezes an early-ended timer where it stopped, and reads a run-out as 0", () => {
    expect(skillsClockSeconds(timer({ phase: "ended", ended_early: true, remaining_seconds: 23 }), NOW, 60)).toBe(23);
    expect(skillsClockSeconds(timer({ phase: "ended", ended_early: true, remaining_seconds: null }), NOW, 60)).toBe(0);
    expect(skillsClockSeconds(timer({ phase: "ended", remaining_seconds: 23 }), NOW, 60)).toBe(0);
  });

  it("offers Start when ready, Pause or Resume with End and Reset while running, and Reset once ended", () => {
    expect(skillsClockActions(timer(), NOW)).toEqual(["start"]);
    expect(skillsClockActions(timer({ phase: "running", deadline: at(5_000) }), NOW)).toEqual(["pause", "end", "reset"]);
    expect(skillsClockActions(timer({ phase: "running", paused: true, remaining_seconds: 5 }), NOW)).toEqual([
      "resume",
      "end",
      "reset",
    ]);
    expect(skillsClockActions(timer({ phase: "ended" }), NOW)).toEqual(["reset"]);
  });

  describe("count-in", () => {
    const countIn = (extra: Partial<SkillsClockState> = {}) =>
      timer({ phase: "countdown", count_in_until: at(2_800), deadline: at(62_800), remaining_seconds: 60, ...extra });

    it("reads the full run length and 3 seconds at the start", () => {
      const t = countIn();
      expect(skillsClockPhase(t, NOW)).toBe("countdown");
      expect(skillsCountInSeconds(t, NOW)).toBe(3);
      expect(skillsClockSeconds(t, NOW, 60)).toBe(60);
      expect(skillsClockActions(t, NOW)).toEqual(["pause", "end", "reset"]);
    });

    it("counts the last seconds of the count-in down", () => {
      expect(skillsCountInSeconds(countIn(), NOW + 2_500 - 0)).toBe(1);
      expect(skillsCountInSeconds(countIn(), NOW + 1_000)).toBe(2);
    });

    it("moves to running at count_in_until from the same read, counting the run down", () => {
      const t = countIn();
      expect(skillsClockPhase(t, NOW + 2_900)).toBe("running");
      expect(skillsCountInSeconds(t, NOW + 2_900)).toBeNull();
      expect(skillsClockSeconds(t, NOW + 2_900, 60)).toBeCloseTo(59.9, 5);
      expect(skillsClockActions(t, NOW + 2_900)).toEqual(["pause", "end", "reset"]);
      expect(skillsClockPhase(t, NOW + 62_900)).toBe("ended");
    });

    it("holds a paused count-in", () => {
      const t = countIn({ paused: true, count_in_until: null, count_in_remaining: 1.2 });
      expect(skillsClockPhase(t, NOW + 99_000)).toBe("countdown");
      expect(skillsCountInSeconds(t, NOW)).toBe(2);
      expect(skillsClockSeconds(t, NOW, 60)).toBe(60);
      expect(skillsClockActions(t, NOW)).toEqual(["resume", "end", "reset"]);
    });

    it("has no count-in seconds outside a count-in", () => {
      expect(skillsCountInSeconds(timer(), NOW)).toBeNull();
      expect(skillsCountInSeconds(timer({ phase: "running", deadline: at(5_000) }), NOW)).toBeNull();
    });
  });
});
