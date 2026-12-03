import { useEffect, useRef, useState, type ReactNode } from "react";
import { ClockControls, clockText, humanize, useClockNow, type ClockControlsProps } from "./ClockControls";

/** A slim sticky clock; the full controls open in a sheet from its Timer button. */
export function ClockBar({
  match,
  matchFormat,
  t,
  busy = false,
  onAction,
  status,
}: ClockControlsProps & {
  /** The save-status chip, kept inside the sticky bar so it stays in view while scrolling. */
  status?: ReactNode;
}) {
  const now = useClockNow();
  const [open, setOpen] = useState(false);
  const buttonRef = useRef<HTMLButtonElement>(null);
  const dialogRef = useRef<HTMLDivElement>(null);
  const wasOpen = useRef(false);

  // Focus moves into the sheet on open and back to the Timer button on close; Escape closes it.
  useEffect(() => {
    if (open) dialogRef.current?.focus();
    else if (wasOpen.current) buttonRef.current?.focus();
    wasOpen.current = open;
    if (!open) return undefined;
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape") setOpen(false);
    };
    document.addEventListener("keydown", onKeyDown);
    return () => document.removeEventListener("keydown", onKeyDown);
  }, [open]);

  const finished = match.status === "completed" || match.status === "not_played";
  return (
    <>
      <div className="clock-bar" role="region" aria-label={t("scoring.clock.heading")}>
        <span className="clock-bar__clock" data-testid="scoring-clock">
          {clockText(match, matchFormat, now)}
        </span>
        <span className="clock-bar__phase">
          {match.paused ? t("scoring.clock.paused") : t(`scoring.phase.${match.phase}`, { defaultValue: humanize(match.phase) })}
        </span>
        {match.phase === "awaiting_driver" && !finished && (
          <button className="btn btn-primary" type="button" disabled={busy} onClick={() => onAction("start-driver")}>
            {t("scoring.clock.startDriver")}
          </button>
        )}
        {status}
        <button
          ref={buttonRef}
          className="btn clock-bar__open"
          type="button"
          aria-haspopup="dialog"
          aria-expanded={open}
          onClick={() => setOpen(true)}
        >
          {t("scoring.clock.timerButton")}
        </button>
      </div>
      {open && (
        <div className="clock-overlay">
          <div
            ref={dialogRef}
            className="clock-sheet"
            role="dialog"
            aria-modal="true"
            aria-label={t("scoring.clock.heading")}
            tabIndex={-1}
          >
            <ClockControls
              match={match}
              matchFormat={matchFormat}
              t={t}
              busy={busy}
              onAction={(action, body) => {
                setOpen(false);
                onAction(action, body);
              }}
            />
            <button className="btn btn-large" type="button" onClick={() => setOpen(false)}>
              {t("scoring.clock.close")}
            </button>
          </div>
        </div>
      )}
    </>
  );
}
