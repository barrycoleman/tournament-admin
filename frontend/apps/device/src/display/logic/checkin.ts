import type { InspectionStatus } from "@tournament-admin/shared";
import type { Participant, Team } from "../api";
import { compareTeamNumbers } from "./schedule";

export interface CheckinRow {
  team: Team;
  checkedIn: boolean;
  /** A checked-in team's inspection status; null when not checked in or with inspection off. */
  inspection: InspectionStatus | null;
}

export interface CheckinSummary {
  rows: CheckinRow[];
  checkedIn: number;
  total: number;
  /** Inspection counts over the checked-in teams; all 0 with inspection off. */
  inspected: number;
  partial: number;
  notStarted: number;
  fieldFail: number;
}

/** Every team that passes the screen's division filter, in team-number order,
 * like the admin check-in grid: a team is checked in when its participation
 * row says so, and not checked in when it has no row yet (the server creates a
 * row only on the first check-in change). A participant whose team is unknown
 * is ignored. With inspection statuses given (null when inspection is off), a
 * checked-in team carries its status, Not started when it has none yet. */
export function checkinSummary(
  participants: Participant[],
  teams: Map<number, Team>,
  keep: (row: { division_id: number | null }) => boolean,
  inspection: Map<number, InspectionStatus> | null = null
): CheckinSummary {
  const checked = new Map(participants.map((p) => [p.team_id, p.checked_in]));
  const rows: CheckinRow[] = [];
  for (const team of teams.values()) {
    if (!keep(team)) continue;
    const checkedIn = checked.get(team.id) ?? false;
    rows.push({ team, checkedIn, inspection: checkedIn && inspection ? (inspection.get(team.id) ?? "not_started") : null });
  }
  rows.sort((a, b) => compareTeamNumbers(a.team.number, b.team.number));
  const count = (status: InspectionStatus) => rows.filter((r) => r.inspection === status).length;
  return {
    rows,
    checkedIn: rows.filter((r) => r.checkedIn).length,
    total: rows.length,
    inspected: count("passed"),
    partial: count("partial"),
    notStarted: count("not_started"),
    fieldFail: count("field_fail"),
  };
}
