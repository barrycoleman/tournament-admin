import type { ViolationEntry } from "./types";

/** The English ordinal suffix for n; other languages ignore it. */
export function ordinalSuffix(n: number): string {
  const mod100 = n % 100;
  if (mod100 >= 11 && mod100 <= 13) return "th";
  return ({ 1: "st", 2: "nd", 3: "rd" } as Record<number, string>)[n % 10] ?? "th";
}

/** Minors of each type recorded for `teamId` since that team's latest major of
 * the type (the same count the server computes), keyed by type id. */
export function currentCounts(entries: ViolationEntry[], teamId: number): Map<number, number> {
  const mine = entries
    .filter((e) => e.team_id === teamId && e.type_id !== null && e.level !== "yellow_card")
    .sort((a, b) => a.recorded_at.localeCompare(b.recorded_at) || a.id - b.id);
  const counts = new Map<number, number>();
  for (const e of mine) {
    const id = e.type_id as number;
    counts.set(id, e.level === "major" ? 0 : (counts.get(id) ?? 0) + 1);
  }
  return counts;
}
