import type { ScoresheetTranslate } from "../scoresheet";
import { markerCount, markerLevel } from "./rules";
import type { MarkerSummary } from "./types";

interface Props {
  summary: MarkerSummary;
  t: ScoresheetTranslate;
  /** Show the level and counts (the tablets and the admin do; the field TV
   * keeps a plain dot or card). */
  showCount?: boolean;
}

/** A team's marker. With `showCount` it is a pill at one of four levels: a
 * dot and count (some violations), a warning sign and count (one call from a
 * major), "M" and the majors (a major), or the yellow card and count. Without
 * it, a plain yellow card glyph or dot, else nothing. */
export function ViolationMarker({ summary, t, showCount = false }: Props) {
  if (showCount) return <CountedMarker summary={summary} t={t} />;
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
    </span>
  );
}

/** The marker's accessible name at its level ("" when there is no marker). */
export function markerAriaLabel(summary: MarkerSummary, t: ScoresheetTranslate): string {
  const level = markerLevel(summary);
  const n = markerCount(summary);
  switch (level) {
    case "none":
      return "";
    case "card":
      return n === 0 ? t("violations.marker.yellowCard") : n === 1 ? t("violations.marker.cardCount.one") : t("violations.marker.cardCount.many", { n });
    case "major":
      if (summary.majors === 1) return n === 1 ? t("violations.marker.major.one") : t("violations.marker.major.oneMany", { n });
      return t("violations.marker.major.many", { majors: summary.majors, n });
    case "atLimit":
      return n === 1 ? t("violations.marker.atLimit.one") : t("violations.marker.atLimit.many", { n });
    default:
      return n === 1 ? t("violations.marker.one") : t("violations.marker.many", { n });
  }
}

function CountedMarker({ summary, t }: { summary: MarkerSummary; t: ScoresheetTranslate }) {
  const level = markerLevel(summary);
  if (level === "none") return null;
  const n = markerCount(summary);
  const className = `violation-marker violation-marker--${level}`;
  const label = markerAriaLabel(summary, t);
  const count = (value: number) => (
    <span aria-hidden="true" className="violation-marker__count">
      {value}
    </span>
  );
  if (level === "card") {
    return (
      <span className={className} role="img" aria-label={label}>
        <span aria-hidden="true" className="violation-marker__card" />
        {n > 0 ? count(n) : null}
      </span>
    );
  }
  if (level === "major") {
    return (
      <span className={className} role="img" aria-label={label}>
        <span aria-hidden="true" className="violation-marker__glyph">M</span>
        {count(summary.majors)}
        {summary.current_minors > 0 ? (
          <>
            <span aria-hidden="true" className="violation-marker__sep">·</span>
            {count(summary.current_minors)}
          </>
        ) : null}
      </span>
    );
  }
  return (
    <span className={className} role="img" aria-label={label}>
      {level === "atLimit" ? (
        <span aria-hidden="true" className="violation-marker__glyph">⚠</span>
      ) : (
        <span aria-hidden="true" className="violation-marker__dot" />
      )}
      {count(n)}
    </span>
  );
}
