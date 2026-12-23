import type { ViolationEntry, ViolationType } from "./types";

/** Active types, the ones recorded most this event (minor and major entries, all
 * teams) first, then by label. Returns a new array. */
export function orderTypesByUse(types: ViolationType[], entries: ViolationEntry[]): ViolationType[] {
  const uses = new Map<number, number>();
  for (const entry of entries) {
    if (entry.type_id === null || entry.level === "yellow_card") continue;
    uses.set(entry.type_id, (uses.get(entry.type_id) ?? 0) + 1);
  }
  return types
    .filter((type) => !type.archived)
    .sort((a, b) => (uses.get(b.id) ?? 0) - (uses.get(a.id) ?? 0) || a.label.localeCompare(b.label));
}

/** The English ordinal suffix for n; other languages ignore it. */
export function ordinalSuffix(n: number): string {
  const mod100 = n % 100;
  if (mod100 >= 11 && mod100 <= 13) return "th";
  return ({ 1: "st", 2: "nd", 3: "rd" } as Record<number, string>)[n % 10] ?? "th";
}
