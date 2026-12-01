import type { AutonomousFormat, ScoresheetValues } from "../scoresheet";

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
