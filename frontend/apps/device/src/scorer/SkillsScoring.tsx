import { useEffect, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import {
  SaveStatusChip,
  ScoreReview,
  ScoresheetForm,
  formatClock,
  submitWaitReason,
  type ScoresheetField,
  type ScoresheetValues,
  type SkillsRun,
  type SkillsRunState,
} from "@tournament-admin/shared";
import { DiscardRun, RunPhase, RunTimerControls, useRunSeconds } from "./SkillsTimer";
import { useScorerT } from "./useTeamworkData";

/** A Submit refused with 409 (spec §7): the team's runs of the type are used up, or the server's other reason. */
export interface SubmitRefusal {
  noRunsLeft: boolean;
  detail: string;
}

export interface SkillsScoringProps {
  run: SkillsRun;
  live: SkillsRunState;
  schema: ScoresheetField[];
  defaults: ScoresheetValues;
  typeLabel: string;
  typeSeconds: number | null;
  /** This run's number for the team and type (used + 1), and the session's limit. */
  runNumber: number;
  maxRuns: number;
  reviewing: boolean;
  onReview: () => void;
  onBackToEdit: () => void;
  /** Why the last Submit was refused with 409; Discard is offered. */
  refusal: SubmitRefusal | null;
}

/**
 * Skills scoring and review (scorer app spec §3.10–§3.11): the run's sheet
 * under a timer strip whose controls open over the page, then a read-only
 * review for the team before "Teams agree: Submit".
 */
export function SkillsScoring(props: SkillsScoringProps) {
  return props.reviewing ? <SkillsReview {...props} /> : <SkillsSheet {...props} />;
}

function Banners({ live, hideError }: { live: SkillsRunState; hideError?: boolean }) {
  const { t } = useTranslation();
  const scorerT = useScorerT();
  return (
    <>
      <SaveStatusChip pending={live.pending} offline={live.offline} t={scorerT} />
      {live.error !== null && !hideError && (
        <p className="alert alert-danger" role="alert">
          {live.error || t("scoring.error")}
        </p>
      )}
    </>
  );
}

function SkillsSheet({ run, live, schema, defaults, typeLabel, typeSeconds, onReview }: SkillsScoringProps) {
  const { t } = useTranslation();
  const scorerT = useScorerT();
  const seconds = useRunSeconds(run, live, typeSeconds);
  const [timerOpen, setTimerOpen] = useState(false);
  const stripRef = useRef<HTMLButtonElement>(null);
  const dialogRef = useRef<HTMLDivElement>(null);
  const wasOpen = useRef(false);
  const values = { ...defaults, ...run.data };

  // Focus moves into the timer controls on open and back to the strip on close; Escape closes them.
  useEffect(() => {
    if (timerOpen) dialogRef.current?.focus();
    else if (wasOpen.current) stripRef.current?.focus();
    wasOpen.current = timerOpen;
    if (!timerOpen) return undefined;
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape") setTimerOpen(false);
    };
    document.addEventListener("keydown", onKeyDown);
    return () => document.removeEventListener("keydown", onKeyDown);
  }, [timerOpen]);
  return (
    <div className="scoring skills-scoring">
      <button
        ref={stripRef}
        type="button"
        className="skills-strip"
        data-testid="skills-timer-strip"
        aria-haspopup="dialog"
        onClick={() => setTimerOpen(true)}
      >
        <span className="skills-strip__team">{`${run.team_number} · ${typeLabel}`}</span>
        <span className="skills-strip__clock">{formatClock(seconds)}</span>
        <RunPhase run={run} />
      </button>
      {timerOpen && (
        <div className="skills-overlay">
          <div
            ref={dialogRef}
            tabIndex={-1}
            className="skills-overlay__sheet panel"
            role="dialog"
            aria-modal="true"
            aria-label={t("scoring.skills.fieldTimer")}
          >
            <h2>{t("scoring.skills.fieldTimer")}</h2>
            <p className="skills-timer__clock">{formatClock(seconds)}</p>
            <RunPhase run={run} />
            <RunTimerControls run={run} live={live} />
            <DiscardRun live={live} />
            <div className="form-actions">
              <button type="button" className="btn btn-large" onClick={() => setTimerOpen(false)}>
                {t("scorer.skills.close")}
              </button>
            </div>
          </div>
        </div>
      )}
      <Banners live={live} />
      <section className="panel">
        <p className="scoring__total">{t("scoring.scoreSoFar", { score: run.score })}</p>
        <ScoresheetForm
          fields={schema}
          values={values}
          notes={Object.fromEntries(Object.entries(live.flashing).map(([key, device]) => [key, t("scoring.changedBy", { device })]))}
          t={scorerT}
          idPrefix={`skills-${run.field_id}`}
          onChange={(next) => {
            for (const entry of schema) {
              if (next[entry.name] !== values[entry.name]) live.setItem(entry.name, next[entry.name]);
            }
          }}
        />
      </section>
      <div className="form-actions">
        <button type="button" className="btn btn-primary btn-large" onClick={onReview}>
          {t("scorer.skills.reviewWithTeam")}
        </button>
      </div>
    </div>
  );
}

function SkillsReview({ run, live, schema, defaults, typeLabel, runNumber, maxRuns, onBackToEdit, refusal }: SkillsScoringProps) {
  const { t } = useTranslation();
  const scorerT = useScorerT();
  const secondsLeft = run.phase === "ended" && run.ended_early ? run.remaining_seconds : null;
  const busy = live.pending > 0 || live.submitting || live.offline;
  const waitReason = busy ? submitWaitReason(live, scorerT) : null;
  return (
    <div className="scoring scoring--review">
      <Banners live={live} hideError={refusal !== null} />
      <ScoreReview
        t={scorerT}
        schema={schema}
        secondsLeft={secondsLeft}
        sheets={[
          {
            title: `${run.team_number} ${run.team_name} · ${t("scorer.skills.runOf", { type: typeLabel, n: runNumber, max: maxRuns })}`,
            teams: [{ number: run.team_number, noShow: false, dq: false }],
            values: { ...defaults, ...run.data },
            total: run.score,
          },
        ]}
      />
      {live.violations && (
        <div className="alert alert-danger" role="alert">
          <p>{t("scoring.violationsHeading")}</p>
          <ul>
            {live.violations.flatMap((violation) => violation.messages).map((message) => (
              <li key={message}>{message}</li>
            ))}
          </ul>
          <button className="btn btn-danger" type="button" disabled={live.submitting} onClick={() => live.submit(true)}>
            {t("scoring.submitAnyway")}
          </button>
        </div>
      )}
      {refusal && (
        <div className="alert alert-danger" role="alert">
          <p>{refusal.noRunsLeft || !refusal.detail ? t("scorer.skills.noRunsLeft", { type: typeLabel }) : refusal.detail}</p>
          <button className="btn btn-danger" type="button" onClick={() => live.discard()}>
            {t("scorer.skills.discard")}
          </button>
        </div>
      )}
      {waitReason && (
        <p className="submit-reason" aria-live="polite">
          {waitReason}
        </p>
      )}
      <div className="form-actions">
        <button className="btn btn-large" type="button" onClick={onBackToEdit}>
          {t("scoring.backToEdit")}
        </button>
        <button className="btn btn-primary btn-large" type="button" disabled={busy || refusal !== null} onClick={() => live.submit()}>
          {live.submitting ? t("scoring.submitting") : t("scoring.teamsAgreeSubmit")}
        </button>
      </div>
    </div>
  );
}
