import type { ScoresheetField } from "./types";

/** The game's autonomous fields, as GET /api/event/match-format's `autonomous` names them. */
export interface AutonomousFormat {
  winner_field: string | null;
  win_point_field: string | null;
}

/** The match-scope fields (one value shared by every side), in schema order. */
export function matchFields(schema: ScoresheetField[]): ScoresheetField[] {
  return schema.filter((field) => field.scope === "match");
}

/**
 * Each side's own fields, in schema order: everything not match-scope, less
 * the win point field in a finals match, where it never counts.
 */
export function sideFields(
  schema: ScoresheetField[],
  { finals, autonomous }: { finals: boolean; autonomous: AutonomousFormat | null }
): ScoresheetField[] {
  const hidden = finals ? autonomous?.win_point_field ?? null : null;
  return schema.filter((field) => field.scope !== "match" && field.name !== hidden);
}

/** The alliance whose draft carries the match strip: the red one, else the lowest id. */
export function matchStripAllianceId(alliances: { id: number; station: string }[]): number {
  const red = alliances.find((alliance) => alliance.station === "red");
  if (red) return red.id;
  return Math.min(...alliances.map((alliance) => alliance.id));
}
