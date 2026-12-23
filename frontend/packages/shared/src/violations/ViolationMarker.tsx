import type { ScoresheetTranslate } from "../scoresheet";
import type { MarkerSummary } from "./types";

interface Props {
  summary: MarkerSummary;
  t: ScoresheetTranslate;
}

/** A yellow card glyph, else a dot with the violation count, else nothing. */
export function ViolationMarker({ summary, t }: Props) {
  if (summary.yellow_cards > 0) {
    return (
      <span className="violation-marker violation-marker--yellow" role="img" aria-label={t("violations.marker.yellowCard")}>
        <span aria-hidden="true" className="violation-marker__card" />
      </span>
    );
  }
  const n = summary.majors + summary.minors;
  if (n === 0) return null;
  return (
    <span
      className="violation-marker violation-marker--dot"
      role="img"
      aria-label={n === 1 ? t("violations.marker.one") : t("violations.marker.many", { n })}
    >
      <span aria-hidden="true" className="violation-marker__dot" />
    </span>
  );
}
