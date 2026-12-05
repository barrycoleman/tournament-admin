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
