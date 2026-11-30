import { describe, expect, it } from "vitest";
import { hasRunsLeft, skillsCounts, skillsTotal } from "../../src/scorer/skillsCounts";

const attempt = (team_id: number, skills_type: string, score: number) => ({ team_id, skills_type, score });

const ALLOWED = { autonomous: 3, driver: 3 };

describe("skillsCounts", () => {
  it.each([
    {
      name: "used, left and best per type for one team",
      attempts: [attempt(1, "driver", 10), attempt(1, "driver", 14), attempt(2, "driver", 30), attempt(1, "autonomous", 4)],
      expected: { autonomous: { used: 1, left: 2, best: 4 }, driver: { used: 2, left: 1, best: 14 } },
    },
    {
      name: "best is null for a type with no attempts",
      attempts: [attempt(1, "driver", 0)],
      expected: { autonomous: { used: 0, left: 3, best: null }, driver: { used: 1, left: 2, best: 0 } },
    },
    {
      name: "a team with none left anywhere",
      attempts: [1, 2, 3].flatMap(() => [attempt(1, "driver", 5), attempt(1, "autonomous", 6)]),
      expected: { autonomous: { used: 3, left: 0, best: 6 }, driver: { used: 3, left: 0, best: 5 } },
    },
    {
      name: "left never goes below zero when the limit was lowered",
      attempts: [attempt(1, "driver", 1), attempt(1, "driver", 2)],
      allowed: { driver: 1 },
      expected: { driver: { used: 2, left: 0, best: 2 } },
    },
    {
      name: "attempts of a type the session no longer lists are ignored",
      attempts: [attempt(1, "retired", 99)],
      allowed: { driver: 3 },
      expected: { driver: { used: 0, left: 3, best: null } },
    },
  ])("$name", ({ attempts, allowed, expected }) => {
    expect(skillsCounts(attempts, allowed ?? ALLOWED, 1)).toEqual(expected);
  });

  it("totals the per-type bests, a type with no attempt counting nothing", () => {
    expect(skillsTotal(skillsCounts([attempt(1, "driver", 10), attempt(1, "driver", 14), attempt(1, "autonomous", 4)], ALLOWED, 1))).toBe(18);
    expect(skillsTotal(skillsCounts([attempt(1, "driver", 10)], ALLOWED, 1))).toBe(10);
    expect(skillsTotal(skillsCounts([], ALLOWED, 1))).toBe(0);
  });

  it("knows whether any type has a run left", () => {
    const usedUp = [1, 2, 3].flatMap(() => [attempt(1, "driver", 5), attempt(1, "autonomous", 6)]);
    expect(hasRunsLeft(skillsCounts(usedUp, ALLOWED, 1))).toBe(false);
    expect(hasRunsLeft(skillsCounts(usedUp.slice(1), ALLOWED, 1))).toBe(true);
    expect(hasRunsLeft(skillsCounts([], {}, 1))).toBe(false);
  });
});
