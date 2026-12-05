import type { InspectionList, InspectionStatus } from "./types";

/** Each checked-in team's status, or null when inspection is off (or not loaded yet). */
export function statusByTeam(list: InspectionList | undefined): Map<number, InspectionStatus> | null {
  if (!list || !list.enabled) return null;
  return new Map(list.teams.map((row) => [row.team_id, row.status]));
}

/** With inspection off (a null map) every team counts as passed. */
export function isPassed(map: Map<number, InspectionStatus> | null, teamId: number): boolean {
  return map === null || map.get(teamId) === "passed";
}

const STILL_TO_DO: ReadonlySet<InspectionStatus> = new Set(["not_started", "partial"]);

/** The inspector's team list order: teams whose number contains `search`
 * (case ignored), still to inspect (Not started, Partial) first, each part
 * in number order. Returns a new array. */
export function orderInspectionTeams<T extends { number: string; status: InspectionStatus }>(teams: T[], search: string): T[] {
  const needle = search.trim().toLowerCase();
  return teams
    .filter((team) => team.number.toLowerCase().includes(needle))
    .sort(
      (a, b) =>
        Number(STILL_TO_DO.has(b.status)) - Number(STILL_TO_DO.has(a.status)) ||
        a.number.localeCompare(b.number, undefined, { numeric: true })
    );
}
