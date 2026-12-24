import type { MarkerSummary, TeamSummary, ViolationType } from "./types";

export interface Chip {
  kind: "minor" | "major" | "yellow";
  typeId: number | null;
  label: string;
  count: number;
  threshold: number | null;
  /** A minor chip at or past its threshold: the next one escalates. */
  warn: boolean;
}

/** The chips a team shows for one match: current minors, then majors, then
 * one yellow-card chip. Zero counts are hidden. */
export function matchChips(summary: TeamSummary): Chip[] {
  const byLabel = (a: { label: string }, b: { label: string }) => a.label.localeCompare(b.label);
  const minors: Chip[] = summary.minors
    .filter((m) => m.count > 0)
    .sort(byLabel)
    .map((m) => ({
      kind: "minor",
      typeId: m.type_id,
      label: m.label,
      count: m.count,
      threshold: m.threshold,
      warn: m.count >= m.threshold,
    }));
  const majors: Chip[] = summary.majors
    .filter((m) => m.count > 0)
    .sort(byLabel)
    .map((m) => ({ kind: "major", typeId: m.type_id, label: m.label, count: m.count, threshold: null, warn: false }));
  const yellow: Chip[] =
    summary.yellow_cards > 0
      ? [{ kind: "yellow", typeId: null, label: "", count: summary.yellow_cards, threshold: null, warn: false }]
      : [];
  return [...minors, ...majors, ...yellow];
}

/** True when any minor type's current count is at or past its threshold. */
export function summaryAtLimit(summary: TeamSummary): boolean {
  return summary.minors.some((m) => m.count >= m.threshold);
}

/** A team's summary reduced to what the marker needs. */
export function markerSummaryOf(summary: TeamSummary): MarkerSummary {
  return {
    yellow_cards: summary.yellow_cards,
    majors: summary.majors.reduce((sum, m) => sum + m.count, 0),
    current_minors: summary.minors.reduce((sum, m) => sum + m.count, 0),
    at_limit: summaryAtLimit(summary),
  };
}

/** The number a marker shows: current minors plus majors (yellow cards have their own glyph). */
export function markerCount(row: MarkerSummary): number {
  return row.current_minors + row.majors;
}

export type MarkerLevel = "none" | "some" | "atLimit" | "major" | "card";

/** How a team's marker reads: a card, else a major, else one call from a major, else any violation, else nothing. */
export function markerLevel(s: MarkerSummary): MarkerLevel {
  if (s.yellow_cards > 0) return "card";
  if (s.majors > 0) return "major";
  if (s.at_limit) return "atLimit";
  if (markerCount(s) > 0) return "some";
  return "none";
}

/** Active types, most used first (by the server's `use_count`), then by label. */
export function orderTypesByUseCount(types: ViolationType[]): ViolationType[] {
  return types
    .filter((type) => !type.archived)
    .sort((a, b) => b.use_count - a.use_count || a.label.localeCompare(b.label));
}

/** The order held while a sheet is open so a button never moves under a finger:
 * previous ids stay in place, archived or missing ones drop out, new ones go last. */
export function keepNewOrder(previous: number[], types: ViolationType[]): ViolationType[] {
  const active = types.filter((type) => !type.archived);
  const byId = new Map(active.map((type) => [type.id, type]));
  const kept = previous.flatMap((id) => {
    const type = byId.get(id);
    return type ? [type] : [];
  });
  const keptIds = new Set(kept.map((type) => type.id));
  const added = active.filter((type) => !keptIds.has(type.id)).sort((a, b) => a.label.localeCompare(b.label));
  return [...kept, ...added];
}

/** A violation's time for a history row: "HH:MM" when it is today in local time,
 * else a short date and the time. */
export function formatViolationTime(iso: string, now: Date, locale?: string): string {
  const at = new Date(iso);
  if (Number.isNaN(at.getTime())) return iso;
  const time: Intl.DateTimeFormatOptions = { hour: "2-digit", minute: "2-digit", hourCycle: "h23" };
  const today =
    at.getFullYear() === now.getFullYear() && at.getMonth() === now.getMonth() && at.getDate() === now.getDate();
  if (today) return at.toLocaleTimeString(locale, time);
  return at.toLocaleString(locale, { month: "short", day: "numeric", ...time });
}
