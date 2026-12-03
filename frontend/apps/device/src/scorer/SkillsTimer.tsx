import { useState } from "react";
import { useTranslation } from "react-i18next";
import {
  TimerButtons,
  formatClock,
  humanize,
  skillsClockPhase,
  skillsCountInSeconds,
  timerSeconds,
  useClockNow,
  type SkillsRun,
  type SkillsRunState,
  type SkillsTimerAction,
} from "@tournament-admin/shared";
import { useScorerT } from "./useTeamworkData";

/** The run's countdown in seconds: the set timer's while it follows the set, else its own. */
export function useRunSeconds(run: SkillsRun, live: SkillsRunState, typeSeconds: number | null): number {
  const now = useClockNow();
  const fullLength = run.follows_set ? (live.set?.timer.run_seconds ?? typeSeconds) : typeSeconds;
  return timerSeconds(run, fullLength, now);
}

/** The run's phase, and whether it is on the set's timer or its own. */
export function RunPhase({ run }: { run: SkillsRun }) {
  const { t } = useTranslation();
  const now = useClockNow();
  const phase = skillsClockPhase({ ...run, ended_early: false }, now);
  return (
    <p className="skills-timer__phase">
      {run.paused
        ? t("scoring.clock.paused")
        : t(`scoring.skills.phase.${phase}`, { defaultValue: humanize(phase), seconds: skillsCountInSeconds(run, now) ?? 0 })}
      {" · "}
      {run.follows_set ? t("scoring.skills.followsSet") : t("scoring.skills.alone")}
    </p>
  );
}

/**
 * Start / Pause-Resume / End / Reset for this field. A run following its
 * set's timer first confirms that the field will leave the shared timer, as
 * the admin's Skills Control does.
 */
export function RunTimerControls({ run, live }: { run: SkillsRun; live: SkillsRunState }) {
  const { t } = useTranslation();
  const scorerT = useScorerT();
  const now = useClockNow();
  const [leaving, setLeaving] = useState<SkillsTimerAction | null>(null);
  return (
    <>
      <TimerButtons
        label={t("scoring.skills.fieldTimer")}
        phase={skillsClockPhase({ ...run, ended_early: false }, now)}
        paused={run.paused}
        t={scorerT}
        confirmHeadings={{ end: t("scoring.skills.endFieldHeading"), reset: t("scoring.skills.resetFieldHeading") }}
        onAction={(action) => (run.follows_set ? setLeaving(action) : live.timerAction("field", action))}
      />
      {leaving !== null && (
        <div className="clock-controls__confirm" role="group" aria-label={t("scorer.skills.leaveShared")}>
          <p>{t("scorer.skills.leaveShared")}</p>
          <div className="form-actions">
            <button
              type="button"
              className="btn btn-primary"
              onClick={() => {
                setLeaving(null);
                live.timerAction("field", leaving);
              }}
            >
              {t("scorer.skills.leaveSharedGo")}
            </button>
            <button type="button" className="btn" onClick={() => setLeaving(null)}>
              {t("scoring.clock.cancel")}
            </button>
          </div>
        </div>
      )}
    </>
  );
}

export interface SkillsTimerProps {
  run: SkillsRun;
  live: SkillsRunState;
  typeLabel: string;
  /** The type's run length, for a timer that hasn't started. */
  typeSeconds: number | null;
  onScoring: () => void;
}

/** "Discard run" with its confirm: uses no attempt and returns the field to the team list. */
export function DiscardRun({ live }: { live: SkillsRunState }) {
  const { t } = useTranslation();
  const [confirmDiscard, setConfirmDiscard] = useState(false);
  return (
    <>
      <div className="form-actions">
        <button type="button" className="btn" onClick={() => setConfirmDiscard(true)}>
          {t("scorer.skills.discard")}
        </button>
      </div>
      {confirmDiscard && (
        <div className="clock-controls__confirm" role="group" aria-label={t("scoring.skills.discardHeading")}>
          <p>{t("scoring.skills.discardHeading")}</p>
          <div className="form-actions">
            <button
              type="button"
              className="btn btn-danger"
              onClick={() => {
                setConfirmDiscard(false);
                live.discard();
              }}
            >
              {t("scoring.skills.discardNow")}
            </button>
            <button type="button" className="btn" onClick={() => setConfirmDiscard(false)}>
              {t("scoring.clock.cancel")}
            </button>
          </div>
        </div>
      )}
    </>
  );
}

/**
 * The field timer (scorer app spec §3.9): team, type, a big countdown and the
 * field's timer buttons. "Go to scoring →" is always there; "Discard run"
 * asks first and uses no attempt.
 */
export function SkillsTimer({ run, live, typeLabel, typeSeconds, onScoring }: SkillsTimerProps) {
  const { t } = useTranslation();
  const seconds = useRunSeconds(run, live, typeSeconds);
  return (
    <div className="skills-timer" data-testid="skills-timer">
      <h2 className="skills-timer__team">{`${run.team_number} ${run.team_name} · ${typeLabel}`}</h2>
      <p className="skills-timer__clock" data-testid="skills-clock">
        {formatClock(seconds)}
      </p>
      <RunPhase run={run} />
      {live.error !== null && (
        <p className="alert alert-danger" role="alert">
          {live.error || t("scoring.error")}
        </p>
      )}
      <RunTimerControls run={run} live={live} />
      <div className="form-actions skills-timer__actions">
        <button type="button" className="btn btn-primary btn-large" onClick={onScoring}>
          {t("scorer.skills.goScoring")}
        </button>
        <DiscardRun live={live} />
      </div>
    </div>
  );
}
