import { matchStripAllianceId, type AutonomousFormat, type ScoresheetValues } from "../scoresheet";

export interface AutonomousTags {
  /** "won" for the side that won autonomous, "tie" on both sides of a tie, else nothing. */
  result: "won" | "tie" | null;
  /** The side earned the autonomous win point (never in a finals match). */
  awp: boolean;
}

/** What a result screen shows under one side's score about the autonomous period. */
export function autonomousTags(
  format: { autonomous?: AutonomousFormat | null },
  data: ScoresheetValues | undefined,
  station: string,
  finals: boolean
): AutonomousTags {
  const autonomous = format.autonomous;
  if (!autonomous || !data) return { result: null, awp: false };
  const winner = autonomous.winner_field ? data[autonomous.winner_field] : undefined;
  const result = winner === "tie" ? "tie" : winner === station ? "won" : null;
  const awp = autonomous.win_point_field !== null && data[autonomous.win_point_field] === true && !finals;
  return { result, awp };
}

interface TaggedAlliance {
  id: number;
  station: string;
  team_ids: number[];
}

interface TaggedScore {
  alliance_id: number;
  data: ScoresheetValues;
  teams: { team_id: number; no_show: boolean; dq: boolean }[];
}

/**
 * The tags for one side of a scored match. The autonomous winner is read once
 * per match, from the alliance that carries the match strip, so two sides can
 * never both read "won"; the win point is the side's own, and shows nothing
 * when every team on the side is a no-show or disqualified.
 */
export function matchAutonomousTags(
  format: { autonomous?: AutonomousFormat | null },
  match: { alliances: TaggedAlliance[]; is_finals: boolean },
  scores: TaggedScore[],
  station: string
): AutonomousTags {
  const alliance = match.alliances.find((entry) => entry.station === station);
  const own = alliance && scores.find((row) => row.alliance_id === alliance.id);
  if (!alliance || !own) return { result: null, awp: false };
  const winnerField = format.autonomous?.winner_field ?? null;
  const strip = match.alliances.length > 0 ? scores.find((row) => row.alliance_id === matchStripAllianceId(match.alliances)) : undefined;
  const data = winnerField && strip && winnerField in strip.data ? { ...own.data, [winnerField]: strip.data[winnerField] } : own.data;
  const tags = autonomousTags(format, data, station, match.is_finals);
  const sidelined =
    alliance.team_ids.length > 0 &&
    alliance.team_ids.every((id) => own.teams.some((flag) => flag.team_id === id && (flag.no_show || flag.dq)));
  return sidelined ? { ...tags, awp: false } : tags;
}
