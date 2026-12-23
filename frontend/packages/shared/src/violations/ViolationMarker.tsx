import type { ScoresheetTranslate } from "../scoresheet";
import { markerCount } from "./rules";
import type { MarkerSummary } from "./types";

interface Props {
  summary: MarkerSummary;
  t: ScoresheetTranslate;
  /** Show the number of majors and minors beside the dot (the tablets do;
   * the field TV keeps a plain dot). */
  showCount?: boolean;
}

/** A yellow card glyph, else a dot (with the violation count when
 * `showCount`), else nothing. */
export function ViolationMarker({ summary, t, showCount = false }: Props) {
  if (summary.yellow_cards > 0) {
    return (
      <span className="violation-marker violation-marker--yellow" role="img" aria-label={t("violations.marker.yellowCard")}>
        <span aria-hidden="true" className="violation-marker__card" />
      </span>
    );
  }
  const n = markerCount(summary);
  if (n === 0) return null;
  return (
    <span
      className="violation-marker violation-marker--dot"
      role="img"
      aria-label={n === 1 ? t("violations.marker.one") : t("violations.marker.many", { n })}
    >
      <span aria-hidden="true" className="violation-marker__dot" />
      {showCount ? (
        <span aria-hidden="true" className="violation-marker__count">
          {n}
        </span>
      ) : null}
    </span>
  );
}
