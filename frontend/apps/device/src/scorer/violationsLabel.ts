import type { TFunction } from "i18next";
import type { TeamTotals } from "@tournament-admin/shared";

/** The Violations button's accessible name, with the majors and minors counted
 * and any yellow card named, for one team or every team in a match. */
export function violationsLabel(t: TFunction, rows: (TeamTotals | undefined)[]): string {
  const n = rows.reduce((sum, row) => sum + (row ? row.majors + row.current_minors : 0), 0);
  const yellow = rows.some((row) => (row?.yellow_cards ?? 0) > 0);
  if (yellow && n > 0) return t("scorer.violationsYellowCount", { n });
  if (yellow) return t("scorer.violationsYellow");
  if (n > 0) return t("scorer.violationsCount", { n });
  return t("scorer.violations");
}
