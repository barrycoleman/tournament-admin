import { useEffect, useRef, useState } from "react";
import { useTranslation } from "react-i18next";

/** How long the saved screen shows before moving on. */
export const SAVED_JUMP_MS = 3000;

/** The submitted match's final score; sides are in alliance order. */
export interface SavedResult {
  cooperative: boolean;
  sides: { station: string; teams: string[]; score: number }[];
}

export interface SavedNextProps {
  matchLabel: string;
  /** The bound field's name; null when the tablet moves around. */
  fieldName: string | null;
  /** The field's next match, or null (no field, or nothing left on it). */
  next: { id: number; label: string } | null;
  onNext: (matchId: number) => void;
  onList: () => void;
  /** The final score, or null while the score rows load. */
  result: SavedResult | null;
  /** Opens the just-scored match's violations; opening it cancels the jump. */
  onViolations?: () => void;
  /** Returning from the violations screen: no countdown, as after "Stay here". */
  stayed?: boolean;
}

/**
 * Saved and next (scorer app spec §3.6): the final score, then after 3 s the
 * next match's check teams screen, or the match list when there is no next
 * match. "Stay here" cancels the jump and stays on this screen.
 */
export function SavedNext({ matchLabel, fieldName, next, onNext, onList, result, onViolations, stayed: alreadyStayed = false }: SavedNextProps) {
  const { t } = useTranslation();
  // The jump goes wherever "next" points when the time is up (the list may refresh meanwhile).
  const latest = useRef({ next, onNext, onList });
  latest.current = { next, onNext, onList };
  const [counting, setCounting] = useState(!alreadyStayed);
  const nextRef = useRef<HTMLButtonElement>(null);
  const listRef = useRef<HTMLButtonElement>(null);
  const stayed = useRef(alreadyStayed);

  // "Stay here" removes itself, so focus moves to the next button that is left.
  useEffect(() => {
    if (counting || !stayed.current) return;
    (nextRef.current ?? listRef.current)?.focus();
  }, [counting]);

  useEffect(() => {
    if (!counting) return;
    const timer = setTimeout(() => {
      const { next: target, onNext: jump, onList: toList } = latest.current;
      if (target) jump(target.id);
      else toList();
    }, SAVED_JUMP_MS);
    return () => clearTimeout(timer);
  }, [counting]);

  const goNext = () => {
    setCounting(false);
    if (next) onNext(next.id);
  };

  let winner: string | null = null;
  if (result && !result.cooperative && result.sides.length >= 2) {
    const top = Math.max(...result.sides.map((side) => side.score));
    const leaders = result.sides.filter((side) => side.score === top);
    winner =
      leaders.length === 1
        ? t("scorer.winner", { side: t(`scoring.station.${leaders[0].station}`, { defaultValue: leaders[0].station }) })
        : t("scorer.tieResult");
  }

  return (
    <div className="saved-next" data-testid="saved-next">
      <p className="saved-next__done" role="status">
        {t("scorer.submittedTitle", { match: matchLabel })}
      </p>
      <p className="saved-next__admin">{t("scorer.adminOnlyNow")}</p>
      {result === null ? (
        <p className="saved-next__result">{t("scorer.resultLoading")}</p>
      ) : (
        <div className="saved-next__result">
          {result.cooperative ? (
            <p className="saved-next__side">{t("scorer.combinedScore", { score: result.sides[0]?.score ?? 0 })}</p>
          ) : (
            result.sides.map((side) => (
              <p key={side.station} className={`saved-next__side saved-next__side--${side.station}`}>
                {`${t(`scoring.station.${side.station}`, { defaultValue: side.station })} ${side.teams.join(" ")}: ${side.score}`}
              </p>
            ))
          )}
          {winner && <p className="saved-next__winner">{winner}</p>}
        </div>
      )}
      {next && fieldName !== null ? (
        <p className="saved-next__next">{t("scorer.upNext", { field: fieldName, match: next.label })}</p>
      ) : (
        fieldName !== null && <p className="saved-next__next">{t("scorer.nothingLeft")}</p>
      )}
      {counting && (
        <div
          className="saved-next__countdown"
          data-testid="saved-countdown"
          aria-hidden="true"
          style={{ animationDuration: `${SAVED_JUMP_MS}ms` }}
        />
      )}
      <div className="saved-next__actions">
        {counting && (
          <button
            type="button"
            className="scorer-button"
            onClick={() => {
              stayed.current = true;
              setCounting(false);
            }}
          >
            {t("scorer.stayHere")}
          </button>
        )}
        {next && (
          <button ref={nextRef} type="button" className="scorer-button" onClick={goNext}>
            {t("scorer.nextMatch")}
          </button>
        )}
        {onViolations && (
          <button
            type="button"
            className="scorer-button"
            onClick={() => {
              setCounting(false);
              onViolations();
            }}
          >
            {t("violations.workspace.savedLink", { match: matchLabel })}
          </button>
        )}
        {!counting && (
          <button ref={listRef} type="button" className="scorer-button scorer-button--quiet" onClick={onList}>
            {t("scorer.backToMatches")}
          </button>
        )}
      </div>
    </div>
  );
}
