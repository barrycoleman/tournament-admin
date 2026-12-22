import { useEffect, useMemo, useRef, useState } from "react";
import { apiRequest } from "../api-client";
import type { LiveMatch } from "../display/types";
import {
  ScoresheetForm,
  defaultValues,
  matchFields,
  matchStripAllianceId,
  sideFields,
  type ScoresheetField,
  type ScoresheetTranslate,
  type ScoresheetValues,
} from "../scoresheet";
import { errorText, scoringPaths } from "./api";
import { ClockBar } from "./ClockBar";
import { ClockControls, humanize } from "./ClockControls";
import { formatClock, remainingSeconds } from "../display/clock";
import { teamFlagKey } from "./mergeDraft";
import { winnerOptionLabel } from "./optionLabels";
import { SaveStatusChip, submitWaitReason } from "./SaveStatus";
import { ScoreReview } from "./ScoreReview";
import { flashKey, useLiveDraft, type LiveDraftState } from "./useLiveDraft";
import type {
  AllianceDraft,
  MatchClockAction,
  ScoringMatchFormat,
  ScoringRequest,
  ScoringSocket,
  SubmitViolation,
  TeamFlag,
} from "./types";

export interface ScoringTeam {
  id: number;
  number: string;
  name: string;
}

export interface ScoringAlliance {
  alliance_id: number;
  station: string;
  teams: ScoringTeam[];
}

export interface LiveScoringPageProps {
  matchId: number;
  sessionId: number;
  t: ScoresheetTranslate;
  myDeviceName: string;
  /** The match as GET /api/matches/{id} returns it; the caller keeps it current from match events. */
  match: LiveMatch;
  alliances: ScoringAlliance[];
  schema: ScoresheetField[];
  matchFormat: ScoringMatchFormat;
  socketEvents: ScoringSocket;
  request?: ScoringRequest;
  /** Called after a clock action succeeds, so the caller can refetch the match. */
  onClockChanged?: () => void;
  /** Submit becomes "Review with teams →", which shows every alliance read-only before "Teams agree: Submit". */
  reviewStep?: boolean;
  /** Only these alliances get a scoring column (the review still shows all); every draft still merges. */
  visibleAllianceIds?: number[];
  /** "bar" swaps the full clock controls for a slim bar that opens them in a sheet. */
  clock?: "full" | "bar";
  /** Shows a save-status chip and the reason Submit is disabled, in place of the offline alert. */
  saveStatus?: boolean;
  /** Split scoring: each visible alliance gets a done button, the header shows every alliance's state, and Submit warns about one not done. Ignored for cooperative games. */
  doneMarks?: boolean;
  /** Only the header line per alliance ("Blue: scoring…" / "Blue done ✓"), with no done buttons and no Submit check. Implied by `doneMarks`. */
  doneHeader?: boolean;
  /** Called when the review screen opens or closes (and with false when the page goes away or the match changes). */
  onReviewingChange?: (reviewing: boolean) => void;
  /** Called once when the match becomes submitted, from this device or another. */
  onSubmitted?: () => void;
}

const NARROW_QUERY = "(max-width: 719px)";

/** True under 720 px wide, where alliances become tabs. */
function useNarrow(): boolean {
  const [narrow, setNarrow] = useState(
    () => typeof window.matchMedia === "function" && window.matchMedia(NARROW_QUERY).matches
  );
  useEffect(() => {
    if (typeof window.matchMedia !== "function") return undefined;
    const query = window.matchMedia(NARROW_QUERY);
    const onChange = () => setNarrow(query.matches);
    query.addEventListener("change", onChange);
    return () => query.removeEventListener("change", onChange);
  }, []);
  return narrow;
}

interface Sheet {
  allianceId: number;
  title: string;
  teams: (ScoringTeam & { allianceId: number })[];
}

/**
 * Live scoring for one teamwork match: one column per alliance (tabs on a
 * narrow screen), each change saved at once as a draft, clock controls, and
 * Submit. Cooperative games score one shared sheet. Key it by match id.
 */
export function LiveScoringPage(props: LiveScoringPageProps) {
  const { matchId, sessionId, myDeviceName, schema, matchFormat, socketEvents, request } = props;
  const cooperative = matchFormat.game_model === "cooperative_score";
  // A missing alliance's zero fill must not reset the match items another side set.
  const defaults = useMemo(() => defaultValues(schema.filter((field) => field.scope !== "match")), [schema]);
  const matchItems = useMemo(() => matchFields(schema).map((field) => field.name), [schema]);
  const live = useLiveDraft({ matchId, sessionId, myDeviceName, socketEvents, request, defaults, cooperative, matchItems });
  return <LiveScoringView {...props} live={live} />;
}

export interface LiveScoringViewProps extends Omit<LiveScoringPageProps, "sessionId" | "myDeviceName" | "socketEvents"> {
  /** The match's drafts from the caller's own `useLiveDraft`, so another screen (the tablet's team check) can share its queue. */
  live: LiveDraftState;
}

/** LiveScoringPage's screen around drafts the caller holds. */
export function LiveScoringView({
  matchId,
  t,
  match,
  alliances,
  schema,
  matchFormat,
  request,
  onClockChanged,
  reviewStep = false,
  visibleAllianceIds,
  clock = "full",
  saveStatus = false,
  doneMarks = false,
  doneHeader = false,
  onReviewingChange,
  onSubmitted,
  live,
}: LiveScoringViewProps) {
  const cooperative = matchFormat.game_model === "cooperative_score";
  const winnerField = matchFormat.autonomous?.winner_field ?? null;
  const optionLabel = winnerOptionLabel(t, winnerField);
  const defaults = useMemo(() => defaultValues(schema), [schema]);
  const narrow = useNarrow();
  const [tab, setTab] = useState(0);
  const [clockBusy, setClockBusy] = useState(false);
  const [clockError, setClockError] = useState<string | null>(null);
  const [reviewing, setReviewing] = useState(false);
  const [askingNotDone, setAskingNotDone] = useState(false);
  /** The clock reading shown in the notice that a submit was blocked because the clock is still running. */
  const [askingClock, setAskingClock] = useState<string | null>(null);
  const showDone = doneMarks && !cooperative;
  const showDoneHeader = (doneMarks || doneHeader) && !cooperative;

  // The tablet reuses this page for the next match: start its screen over.
  const [pageMatchId, setPageMatchId] = useState(matchId);
  if (pageMatchId !== matchId) {
    setPageMatchId(matchId);
    setReviewing(false);
    setAskingNotDone(false);
    setAskingClock(null);
    setTab(0);
  }

  const onReviewingChangeRef = useRef(onReviewingChange);
  onReviewingChangeRef.current = onReviewingChange;
  useEffect(() => onReviewingChangeRef.current?.(reviewing), [reviewing]);
  useEffect(() => () => onReviewingChangeRef.current?.(false), []);

  const onSubmittedRef = useRef(onSubmitted);
  onSubmittedRef.current = onSubmitted;
  const reportedFor = useRef<number | null>(null);
  useEffect(() => {
    if (!live.submitted || reportedFor.current === matchId) return;
    reportedFor.current = matchId;
    onSubmittedRef.current?.();
  }, [live.submitted, matchId]);

  const stationLabel = (station: string) => t(`scoring.station.${station}`, { defaultValue: humanize(station) });
  const sideSchema = sideFields(schema, { finals: match.is_finals, autonomous: matchFormat.autonomous ?? null });
  // Match items are one value for the whole match; a one-sided run (score-chase) has none to set.
  const stripFields = alliances.length >= 2 ? matchFields(schema) : [];
  // A cooperative game's shared sheet is the lowest alliance's draft; the strip still writes through red, and the server copies match items to every draft.
  const stripAllianceId =
    stripFields.length > 0 ? matchStripAllianceId(alliances.map((alliance) => ({ id: alliance.alliance_id, station: alliance.station }))) : null;
  const ordered = [...alliances].sort((a, b) => a.alliance_id - b.alliance_id);
  const sheets: Sheet[] = cooperative
    ? [
        {
          allianceId: ordered[0]?.alliance_id ?? 0,
          title: t("scoring.sharedSheet"),
          teams: ordered.flatMap((alliance) => alliance.teams.map((team) => ({ ...team, allianceId: alliance.alliance_id }))),
        },
      ]
    : alliances.map((alliance) => ({
        allianceId: alliance.alliance_id,
        title: stationLabel(alliance.station),
        teams: alliance.teams.map((team) => ({ ...team, allianceId: alliance.alliance_id })),
      }));

  const runClock = async (action: MatchClockAction, body?: { scope: "section" | "full" }) => {
    setClockBusy(true);
    setClockError(null);
    try {
      await (request ?? apiRequest)(scoringPaths.matchAction(matchId, action), body ? { method: "POST", body } : { method: "POST" });
      onClockChanged?.();
    } catch (error) {
      setClockError(errorText(error) ?? t("scoring.error"));
    } finally {
      setClockBusy(false);
    }
  };

  if (live.gone || match.status === "not_played") {
    return (
      <p className="alert alert-warning" role="status">
        {t("scoring.gone")}
      </p>
    );
  }

  if (live.submitted) {
    return (
      <section className="panel scoring__saved" role="region" aria-label={t("scoring.savedHeading")}>
        <h2>{t("scoring.savedHeading")}</h2>
        <ul className="list-plain">
          {alliances.map((alliance) => (
            <li key={alliance.alliance_id}>
              {`${stationLabel(alliance.station)} ${alliance.teams.map((team) => team.number).join(" ")}: `}
              <strong>{live.saved?.find((row) => row.alliance_id === alliance.alliance_id)?.score ?? "–"}</strong>
            </li>
          ))}
        </ul>
      </section>
    );
  }

  if (live.draft === null) return <p>{t("scoring.loading")}</p>;

  const draftFor = (allianceId: number): AllianceDraft =>
    live.draft?.alliances.find((alliance) => alliance.alliance_id === allianceId) ?? {
      alliance_id: allianceId,
      data: {},
      teams: [],
      item_meta: {},
      version: 0,
      score: 0,
      done: false,
      done_by: null,
    };
  const flagOf = (teamId: number, flag: TeamFlag): boolean =>
    live.draft?.alliances.some((alliance) => alliance.teams.some((team) => team.team_id === teamId && team[flag])) ?? false;
  const flagFlash = (teamId: number, flag: TeamFlag): string | undefined =>
    Object.entries(live.flashing).find(([key]) => key.endsWith(`:${teamFlagKey(teamId, flag)}`))?.[1];
  const violationLabel = (violation: SubmitViolation) => {
    const alliance = alliances.find((entry) => entry.alliance_id === violation.alliance_id);
    return alliance ? stationLabel(alliance.station) : t("scoring.sharedSheet");
  };
  /** An alliance named the way scorers know it: colour and team numbers. */
  const allianceName = (allianceId: number) => {
    const alliance = alliances.find((entry) => entry.alliance_id === allianceId);
    if (!alliance) return t("scoring.allianceFallback", { id: allianceId });
    return `${stationLabel(alliance.station)} ${alliance.teams.map((team) => team.number).join(" ")}`.trim();
  };
  const shown =
    visibleAllianceIds && !cooperative ? sheets.filter((sheet) => visibleAllianceIds.includes(sheet.allianceId)) : sheets;
  const visible = narrow && shown.length > 1 ? [shown[Math.min(tab, shown.length - 1)]] : shown;
  const stationOf = (allianceId: number) => {
    const alliance = alliances.find((entry) => entry.alliance_id === allianceId);
    return alliance ? stationLabel(alliance.station) : t("scoring.allianceFallback", { id: allianceId });
  };
  const secondsLeft =
    match.seconds_left_at_finish ??
    (match.phase === "ended" && match.ended_early ? match.remaining_seconds_at_end ?? null : null);
  const busy = live.pending > 0 || live.submitting || live.offline;
  const waitReason = saveStatus && busy ? submitWaitReason(live, t) : null;
  const statusChip = saveStatus ? <SaveStatusChip pending={live.pending} offline={live.offline} t={t} /> : null;
  const submitReason = waitReason ? (
    <p className="submit-reason" aria-live="polite">
      {waitReason}
    </p>
  ) : null;

  /** Scored alliances not marked done, worked out afresh each render (an unscored one gets the save-with-zero question). */
  const notDone = showDone
    ? ordered
        .map((alliance) => draftFor(alliance.alliance_id))
        .filter((entry) => entry.version > 0 && !entry.done)
        .map((entry) => entry.alliance_id)
    : [];
  const askNotDone = askingNotDone && notDone.length > 0;
  // Once every alliance is done the question is answered; a later unmark doesn't reopen it.
  if (askingNotDone && notDone.length === 0) setAskingNotDone(false);

  /** Submit once the clock is not running; while it runs (paused counts) show a notice instead. Submitting never stops the clock. */
  const guardSubmit = () => {
    if (match.phase === "not_started" || match.phase === "ended") {
      live.submit();
      return;
    }
    const left = remainingSeconds(match, Date.now());
    // No deadline (e.g. waiting for the driver) or an overrun clock: say so without a time.
    setAskingClock(left !== null && left > 0 ? formatClock(left) : "");
  };

  /** Submit, first asking about any scored alliance not marked done, then about a running clock. */
  const requestSubmit = () => {
    if (notDone.length > 0) {
      setAskingNotDone(true);
      return;
    }
    guardSubmit();
  };

  const backToEdit = () => {
    setReviewing(false);
    setAskingNotDone(false);
  };

  const doneStateList = (list: ScoringAlliance[]) => (
    <ul className="list-plain scoring__done-states" aria-live="polite">
      {list.map((alliance) => {
        const name = stationLabel(alliance.station);
        const done = draftFor(alliance.alliance_id).done;
        return (
          <li key={alliance.alliance_id} className={done ? "scoring__done-state scoring__done-state--done" : "scoring__done-state"}>
            {t(done ? "scoring.done" : "scoring.stillScoring", { alliance: name })}
          </li>
        );
      })}
    </ul>
  );
  /** The review keeps the full list. */
  const reviewDoneStates = showDoneHeader && doneStateList(ordered);
  // Split view: the tag sits in the column header, so only alliances with no visible column are listed.
  // Both view: tags appear on every column once at least one alliance is done.
  const visibleIds = new Set(visible.map((sheet) => sheet.allianceId));
  const hiddenDoneStates = showDone && ordered.some((alliance) => !visibleIds.has(alliance.alliance_id)) &&
    doneStateList(ordered.filter((alliance) => !visibleIds.has(alliance.alliance_id)));
  const showTags = showDone || (showDoneHeader && ordered.some((alliance) => draftFor(alliance.alliance_id).done));

  /** The match items, once above the sides, written through one alliance's draft whatever the view. */
  const matchStrip = stripAllianceId !== null && (() => {
    const values: ScoresheetValues = { ...defaults, ...draftFor(stripAllianceId).data };
    const notes: Record<string, string> = {};
    for (const field of stripFields) {
      const device = live.flashing[flashKey(stripAllianceId, field.name)];
      if (device) notes[field.name] = t("scoring.changedBy", { device });
    }
    return (
      <section className="panel scoring__match" role="region" aria-label={t("scoring.matchStrip")}>
        <h2>{t("scoring.matchStrip")}</h2>
        <ScoresheetForm
          fields={stripFields}
          values={values}
          notes={notes}
          t={t}
          optionLabel={optionLabel}
          idPrefix={`match-${matchId}`}
          onChange={(next) => {
            for (const field of stripFields) {
              if (next[field.name] !== values[field.name]) live.setMatchItem(stripAllianceId, field.name, next[field.name]);
            }
          }}
        />
      </section>
    );
  })();

  const banners = (
    <>
      {live.offline && !saveStatus && (
        <p className="alert alert-warning" role="status">
          {live.pending > 0 ? t("scoring.offline") : t("scoring.reconnecting")}
        </p>
      )}
      {live.error !== null && (
        <p className="alert alert-danger" role="alert">
          {live.error || t("scoring.error")}
        </p>
      )}
    </>
  );

  const prompts = (
    <>
      {askNotDone && (
        <div className="alert alert-warning" role="alertdialog" aria-label={t("scoring.notDoneHeading")}>
          <p>
            {notDone.length === 1
              ? t("scoring.notDoneWarning", { alliance: stationOf(notDone[0]) })
              : t("scoring.notDoneWarningMany", { alliances: notDone.map(stationOf).join(", ") })}
          </p>
          <div className="form-actions">
            <button
              className="btn btn-primary"
              type="button"
              onClick={() => {
                setAskingNotDone(false);
                guardSubmit();
              }}
            >
              {t("scoring.submitAnyway")}
            </button>
            <button className="btn" type="button" onClick={() => setAskingNotDone(false)}>
              {t("scoring.clock.cancel")}
            </button>
          </div>
        </div>
      )}
      {askingClock !== null && (
        <div className="alert alert-warning" role="alertdialog" aria-label={t("scoring.clockRunningHeading")}>
          <p>
            {askingClock === ""
              ? t("scoring.clockRunningWarningNoTime")
              : t("scoring.clockRunningWarning", { time: askingClock })}
          </p>
          <div className="form-actions">
            <button className="btn btn-primary" type="button" autoFocus onClick={() => setAskingClock(null)}>
              {t("scoring.clockRunningKeep")}
            </button>
          </div>
        </div>
      )}
      {live.missing.length > 0 && (
        <div className="alert alert-warning" role="alertdialog" aria-label={t("scoring.missingHeading")}>
          <p>
            {t(live.missing.length === 1 ? "scoring.missingOne" : "scoring.missingMany", {
              alliances: live.missing.map(allianceName).join(", "),
            })}
          </p>
          <div className="form-actions">
            <button className="btn btn-primary" type="button" onClick={() => live.confirmZeroAndSubmit()}>
              {t("scoring.saveZero")}
            </button>
            <button className="btn" type="button" onClick={() => live.cancelMissing()}>
              {t("scoring.clock.cancel")}
            </button>
          </div>
        </div>
      )}
      {live.violations && (
        <div className="alert alert-danger" role="alert">
          <p>{t("scoring.violationsHeading")}</p>
          <ul>
            {live.violations.map((violation) => (
              <li key={String(violation.alliance_id)}>{`${violationLabel(violation)}: ${violation.messages.join(" ")}`}</li>
            ))}
          </ul>
          <button className="btn btn-danger" type="button" disabled={live.submitting} onClick={() => live.submit(true)}>
            {t("scoring.submitAnyway")}
          </button>
        </div>
      )}
    </>
  );

  if (reviewStep && reviewing) {
    return (
      <div className="scoring scoring--review">
        {statusChip}
        {banners}
        {reviewDoneStates}
        <ScoreReview
          t={t}
          schema={sideSchema}
          matchFields={stripFields}
          winnerField={winnerField}
          matchValues={stripAllianceId === null ? {} : draftFor(stripAllianceId).data}
          secondsLeft={secondsLeft}
          sheets={sheets.map((sheet) => {
            const draft = draftFor(sheet.allianceId);
            const station = cooperative ? undefined : alliances.find((entry) => entry.alliance_id === sheet.allianceId)?.station;
            return {
              title: sheet.title,
              station,
              teams: sheet.teams.map((team) => ({
                number: team.number,
                noShow: flagOf(team.id, "no_show"),
                dq: flagOf(team.id, "dq"),
              })),
              values: { ...defaults, ...draft.data },
              total: draft.score,
            };
          })}
        />
        {prompts}
        <div className="form-actions">
          <button className="btn btn-large" type="button" onClick={backToEdit}>
            {t("scoring.backToEdit")}
          </button>
          <button className="btn btn-primary btn-large" type="button" disabled={busy} onClick={requestSubmit}>
            {live.submitting ? t("scoring.submitting") : t("scoring.teamsAgreeSubmit")}
          </button>
          {submitReason}
        </div>
      </div>
    );
  }

  return (
    <div className="scoring">
      {clock === "bar" ? (
        <ClockBar
          match={match}
          matchFormat={matchFormat}
          t={t}
          busy={clockBusy}
          onAction={(a, b) => void runClock(a, b)}
          status={statusChip}
        />
      ) : (
        <ClockControls match={match} matchFormat={matchFormat} t={t} busy={clockBusy} onAction={(a, b) => void runClock(a, b)} />
      )}
      {clock !== "bar" && statusChip}
      {clockError && (
        <p className="alert alert-danger" role="alert">
          {clockError}
        </p>
      )}
      {banners}
      {hiddenDoneStates}
      {matchStrip}
      {narrow && shown.length > 1 && (
        <div className="division-tabs" role="tablist" aria-label={t("scoring.alliances")}>
          {shown.map((sheet, index) => (
            <button
              key={sheet.allianceId}
              type="button"
              role="tab"
              className="division-tabs__tab"
              aria-selected={index === Math.min(tab, shown.length - 1)}
              onClick={() => setTab(index)}
            >
              {sheet.title}
            </button>
          ))}
        </div>
      )}
      <div className="scoring__columns">
        {visible.map((sheet) => {
          const draft = draftFor(sheet.allianceId);
          const values: ScoresheetValues = { ...defaults, ...draft.data };
          const notes: Record<string, string> = {};
          for (const field of sideSchema) {
            const device = live.flashing[flashKey(sheet.allianceId, field.name)];
            if (device) notes[field.name] = t("scoring.changedBy", { device });
          }
          const station = cooperative ? undefined : alliances.find((entry) => entry.alliance_id === sheet.allianceId)?.station;
          const stationClass = station === "red" || station === "blue" ? `scoring__column--${station}` : "";
          return (
            <section
              key={sheet.allianceId}
              className={stationClass ? `panel scoring__column ${stationClass}` : "panel scoring__column"}
              role="region"
              aria-label={sheet.title}
            >
              <header className="scoring__column-head">
                <h2>{sheet.title}</h2>
                <p className="scoring__total">{t("scoring.scoreSoFar", { score: draft.score })}</p>
                {showTags && !cooperative && (
                  <span className="scoring__done-tag" aria-live="polite" data-done={draft.done ? "true" : "false"}>
                    {t(draft.done ? "scoring.done" : "scoring.stillScoring", { alliance: stationOf(sheet.allianceId) })}
                  </span>
                )}
              </header>
              {showDone && (
                <button
                  className={draft.done ? "btn btn-primary scoring__done" : "btn scoring__done"}
                  type="button"
                  aria-pressed={draft.done}
                  onClick={() => live.setDone(sheet.allianceId, !draft.done)}
                >
                  {t("scoring.markDone", { alliance: sheet.title })}
                </button>
              )}
              <ul className="list-plain scoring__teams">
                {sheet.teams.map((team) => (
                  <li key={team.id}>
                    <span className="scoring__team">{`${team.number} ${team.name}`}</span>
                    {(["no_show", "dq"] as const).map((flag) => {
                      const device = flagFlash(team.id, flag);
                      return (
                        <span key={flag} className={device ? "scoring__flag scoring__flag--flash" : "scoring__flag"}>
                          <label className="choice">
                            <input
                              type="checkbox"
                              checked={flagOf(team.id, flag)}
                              onChange={(event) => live.setTeamFlag(team.allianceId, team.id, flag, event.target.checked)}
                            />{" "}
                            {t(flag === "no_show" ? "scoring.noShow" : "scoring.dq", { team: team.number })}
                          </label>
                          {device && (
                            <span className="field__hint scoresheet__note" role="status">
                              {t("scoring.changedBy", { device })}
                            </span>
                          )}
                        </span>
                      );
                    })}
                  </li>
                ))}
              </ul>
              <ScoresheetForm
                fields={sideSchema}
                values={values}
                notes={notes}
                t={t}
                optionLabel={optionLabel}
                idPrefix={`alliance-${sheet.allianceId}`}
                onChange={(next) => {
                  for (const field of sideSchema) {
                    if (next[field.name] !== values[field.name]) live.setItem(sheet.allianceId, field.name, next[field.name]);
                  }
                }}
              />
            </section>
          );
        })}
      </div>
      {prompts}
      <div className="form-actions">
        {reviewStep ? (
          <button className="btn btn-primary btn-large" type="button" onClick={() => setReviewing(true)}>
            {t("scoring.review")}
          </button>
        ) : (
          <button className="btn btn-primary btn-large" type="button" disabled={busy} onClick={requestSubmit}>
            {live.submitting ? t("scoring.submitting") : t("scoring.submit")}
          </button>
        )}
        {!reviewStep && submitReason}
      </div>
    </div>
  );
}
