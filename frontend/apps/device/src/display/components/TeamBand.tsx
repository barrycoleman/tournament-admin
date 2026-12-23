import { useTranslation } from "react-i18next";
import { InspectionBadge, ViolationMarker, markerCount, type InspectionStatus, type MarkerSummary } from "@tournament-admin/shared";
import type { Team } from "../api";
import type { Side } from "../logic/sides";
import { FitText } from "./FitText";

/** A side-coloured block holding a side's team numbers, each fitted to its own
 * cell. With inspection statuses given, a team that hasn't passed gets its
 * status under its number, so a problem stands out (robot inspections spec);
 * a team missing from the statuses counts as not started. */
export function TeamBand({
  side,
  teamIds,
  teams,
  orientation,
  inspection = null,
  violations = null,
}: {
  side: Side;
  teamIds: number[];
  teams: Map<number, Team>;
  orientation: "row" | "fill";
  inspection?: Map<number, InspectionStatus> | null;
  /** Violation totals by team, given only on a field's own TV (referee
   * violations spec); absent, no marker shows. */
  violations?: Map<number, MarkerSummary> | null;
}) {
  const { t } = useTranslation();
  const badgeT = (key: string, options?: Record<string, unknown>) => String(t(key, options));
  return (
    <div className={`team-band team-band--${side} team-band--${orientation}`} data-testid={`band-${side}`}>
      {teamIds.map((id) => {
        // A team missing from the list (not checked in yet) hasn't been inspected.
        const status = inspection ? (inspection.get(id) ?? "not_started") : undefined;
        const summary = violations?.get(id);
        const marked = summary !== undefined && (summary.yellow_cards > 0 || markerCount(summary) > 0);
        const flagged = status !== undefined && status !== "passed";
        return (
          <div key={id} className={flagged ? "team-band__cell team-band__cell--flagged" : "team-band__cell"}>
            <FitText testId={`band-number-${id}`}>{teams.get(id)?.number ?? ""}</FitText>
            {marked && (
              <span className="team-band__violation" data-testid={`band-violation-${id}`}>
                <ViolationMarker summary={summary} t={badgeT} />
              </span>
            )}
            {flagged && (
              <span className="team-band__inspection" data-testid={`band-inspection-${id}`}>
                <InspectionBadge status={status} t={badgeT} variant="tv" />
              </span>
            )}
          </div>
        );
      })}
    </div>
  );
}
