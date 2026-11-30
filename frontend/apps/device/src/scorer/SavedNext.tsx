import { useEffect, useRef } from "react";
import { useTranslation } from "react-i18next";

/** How long the saved screen shows before moving on. */
export const SAVED_JUMP_MS = 3000;

export interface SavedNextProps {
  matchLabel: string;
  /** The bound field's name; null when the tablet moves around. */
  fieldName: string | null;
  /** The field's next match, or null (no field, or nothing left on it). */
  next: { id: number; label: string } | null;
  onNext: (matchId: number) => void;
  onList: () => void;
}

/**
 * Saved and next (scorer app spec §3.6): "Submitted ✓", then after 3 s the
 * next match's check teams screen, or the match list when there is no next
 * match. "Stay here" cancels the jump and goes to the list.
 */
export function SavedNext({ matchLabel, fieldName, next, onNext, onList }: SavedNextProps) {
  const { t } = useTranslation();
  // The jump goes wherever "next" points when the time is up (the list may refresh meanwhile).
  const latest = useRef({ next, onNext, onList });
  latest.current = { next, onNext, onList };
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);

  useEffect(() => {
    timer.current = setTimeout(() => {
      timer.current = null;
      const { next: target, onNext: jump, onList: toList } = latest.current;
      if (target) jump(target.id);
      else toList();
    }, SAVED_JUMP_MS);
    return () => {
      if (timer.current !== null) clearTimeout(timer.current);
    };
  }, []);

  const stay = () => {
    if (timer.current !== null) clearTimeout(timer.current);
    timer.current = null;
    onList();
  };

  return (
    <div className="saved-next" data-testid="saved-next">
      <p className="saved-next__done" role="status">
        {t("scorer.submitted", { match: matchLabel })}
      </p>
      {next && fieldName !== null ? (
        <>
          <p className="saved-next__next">{t("scorer.upNext", { field: fieldName, match: next.label })}</p>
          <button type="button" className="scorer-button" onClick={stay}>
            {t("scorer.stayHere")}
          </button>
        </>
      ) : (
        fieldName !== null && <p className="saved-next__next">{t("scorer.nothingLeft")}</p>
      )}
    </div>
  );
}
