import { useEffect, useMemo, useRef, useState } from "react";
import { useQueryClient } from "@tanstack/react-query";
import { useTranslation } from "react-i18next";
import {
  LiveScoringView,
  ScoreReview,
  defaultValues,
  matchFields,
  matchStripAllianceId,
  sideFields,
  statusByTeam,
  useLiveDraft,
  type ScoresheetField,
  type ScoringAlliance,
  type ScoringMatchFormat,
} from "@tournament-admin/shared";
import { useInspections, useScores, useTeamsById } from "../display/api";
import { CheckTeams } from "./CheckTeams";
import { LeaveConfirm } from "./LeaveConfirm";
import { useScorerApi, useScoringRequest } from "./scorerApi";
import { useViolationSummaries } from "./useViolations";
import {
  useScorerMatches,
  useScorerT,
  useScorerView,
  useScoresheet,
  useScoringFormat,
  useScoringSocket,
  type ScorerMatch,
  type ScorerView,
} from "./useTeamworkData";
import { useViewing } from "./useViewing";

export interface TeamworkScoringProps {
  sessionId: number;
  matchId: number;
  screen: "check" | "score";
  onScreen: (screen: "check" | "score") => void;
  /** Back to the match list. */
  onBack: () => void;
  /** The match became submitted (here or on another tablet). */
  onSubmitted: () => void;
  /** The match was deleted or marked not played (spec §7); called once. */
  onGone: () => void;
  /** Whether the open match has changes this tablet hasn't sent yet. */
  onUnsavedChange?: (unsaved: boolean) => void;
  /** The name of the match's field. */
  fieldName: string | null;
  deviceName: string;
  connected: boolean;
  /** Opens the match's violations view (from check teams), with a team selected when given. */
  onViolations?: (teamId?: number) => void;
  /** The just-submitted match's "Violations for Q1" link, while it lasts. */
  recentViolations?: { matchLabel: string; onOpen: () => void } | null;
}

/**
 * One teamwork match on the tablet: check teams, then scoring and review
 * (scorer app spec §3.3–§3.5). Both screens share one set of drafts, so
 * changes queued on one are still sent from the other. A match that was
 * already submitted when opened (by the list or by its first draft read)
 * shows its official score read-only. Leaving with changes not sent yet asks first.
 */
export function TeamworkScoring(props: TeamworkScoringProps) {
  const { t } = useTranslation();
  const { sessionId, matchId, onBack, onGone, onUnsavedChange, fieldName } = props;
  const matches = useScorerMatches(sessionId);
  const teams = useTeamsById();
  const schema = useScoresheet();
  const format = useScoringFormat();
  const match = matches?.find((entry) => entry.id === matchId);
  // Decided once, when the match is first known: a submit made here stays on the live page.
  const [readOnly, setReadOnly] = useState<boolean | null>(null);
  if (readOnly === null && match) setReadOnly(match.status === "completed");
  const [view, setView] = useScorerView();
  const [reviewing, setReviewing] = useState(false);
  // Once the match is submitted the live page shows its saved panel, not scoring.
  const [submitted, setSubmitted] = useState(false);
  const [unsaved, setUnsaved] = useState(false);
  const [askLeave, setAskLeave] = useState(false);
  // Once everything is sent there is nothing left to ask about.
  if (askLeave && !unsaved) setAskLeave(false);
  const latestUnsaved = useRef(onUnsavedChange);
  latestUnsaved.current = onUnsavedChange;
  useEffect(() => latestUnsaved.current?.(unsaved), [unsaved]);
  useEffect(() => () => latestUnsaved.current?.(false), []);

  const alliances: ScoringAlliance[] | undefined = useMemo(
    () =>
      match && teams
        ? match.alliances.map((alliance) => ({
            alliance_id: alliance.id,
            station: alliance.station,
            teams: alliance.team_ids.map((id) => ({
              id,
              number: teams.get(id)?.number ?? String(id),
              name: teams.get(id)?.name ?? "",
            })),
          }))
        : undefined,
    [match, teams]
  );

  const missing = matches !== undefined && !match;
  useGoneOnce(missing, onGone);

  let body;
  if (missing) {
    body = (
      <p className="alert alert-warning" role="status">
        {t("scoring.gone")}
      </p>
    );
  } else if (!match || !alliances || !schema || !format || readOnly === null) {
    body = <p>{t("scoring.loading")}</p>;
  } else if (readOnly) {
    body = <SubmittedMatch sessionId={sessionId} match={match} alliances={alliances} schema={schema} format={format} />;
  } else {
    body = (
      <LiveTeamwork
        {...props}
        match={match}
        alliances={alliances}
        schema={schema}
        format={format}
        onUnsavedChange={setUnsaved}
        view={view}
        onView={setView}
        onReviewingChange={setReviewing}
        onSubmittedChange={setSubmitted}
        onAlreadySubmitted={() => setReadOnly(true)}
      />
    );
  }

  const cooperative = format?.game_model === "cooperative_score";
  const hasBoth = !!match && match.alliances.some((a) => a.station === "red") && match.alliances.some((a) => a.station === "blue");
  const onScore = props.screen === "score" && !readOnly && !missing && !!match && !!alliances && !!schema && !!format;
  const switchable = onScore && !cooperative && hasBoth && !submitted;
  const showSwitch = switchable && !reviewing;
  const colour = switchable && (view === "red" || view === "blue") ? ` scorer-flow--${view}` : "";

  return (
    <section className={`scorer-flow teamwork-match${colour}`} data-testid="teamwork-match">
      <header className="teamwork-match__header">
        <button
          type="button"
          className="scorer-button scorer-button--quiet"
          onClick={() => (unsaved && !readOnly ? setAskLeave(true) : onBack())}
        >
          {t("scorer.backToList")}
        </button>
        <h2 className="teamwork-match__title">{[match?.label, fieldName].filter(Boolean).join(" · ")}</h2>
        {showSwitch && <ViewSwitch view={view} onView={setView} />}
      </header>
      {askLeave && !readOnly && <LeaveConfirm onStay={() => setAskLeave(false)} onLeave={onBack} />}
      {body}
    </section>
  );
}

const SWITCH_VIEWS: { view: ScorerView; key: string }[] = [
  { view: "both", key: "scorer.viewBoth" },
  { view: "red", key: "scorer.viewRed" },
  { view: "blue", key: "scorer.viewBlue" },
];

/** Which side this tablet scores, changeable while scoring; drafts are untouched. */
function ViewSwitch({ view, onView }: { view: ScorerView; onView: (view: ScorerView) => void }) {
  const { t } = useTranslation();
  return (
    <div className="view-switch" role="group" aria-label={t("scorer.viewSwitch")}>
      {SWITCH_VIEWS.map((entry) => (
        <button key={entry.view} type="button" className="scorer-button" aria-pressed={view === entry.view} onClick={() => onView(entry.view)}>
          {t(entry.key)}
        </button>
      ))}
    </div>
  );
}

/** Calls `onGone` once, the first time `gone` is true. */
function useGoneOnce(gone: boolean, onGone: () => void) {
  const latest = useRef(onGone);
  latest.current = onGone;
  const told = useRef(false);
  useEffect(() => {
    if (!gone || told.current) return;
    told.current = true;
    latest.current();
  }, [gone]);
}

function LiveTeamwork({
  sessionId,
  matchId,
  screen,
  onScreen,
  onSubmitted,
  onGone,
  onUnsavedChange,
  onAlreadySubmitted,
  view,
  onView,
  onReviewingChange,
  onSubmittedChange,
  onViolations,
  recentViolations,
  deviceName,
  connected,
  match,
  alliances,
  schema,
  format,
}: TeamworkScoringProps & {
  match: ScorerMatch;
  alliances: ScoringAlliance[];
  schema: ScoresheetField[];
  format: ScoringMatchFormat;
  /** The first draft read found the match submitted (the list was out of date). */
  onAlreadySubmitted: () => void;
  view: ScorerView;
  onView: (view: ScorerView) => void;
  onReviewingChange: (reviewing: boolean) => void;
  onSubmittedChange: (submitted: boolean) => void;
}) {
  const { t } = useTranslation();
  const scorerT = useScorerT();
  const queryClient = useQueryClient();
  const request = useScoringRequest();
  const socketEvents = useScoringSocket(connected);
  useViewing(matchId);
  const cooperative = format.game_model === "cooperative_score";
  // A missing side's zero fill must not reset the match items another side set.
  const defaults = useMemo(() => defaultValues(schema.filter((field) => field.scope !== "match")), [schema]);
  const matchItems = useMemo(() => matchFields(schema).map((field) => field.name), [schema]);
  const live = useLiveDraft({ matchId, sessionId, myDeviceName: deviceName, socketEvents, request, defaults, cooperative, matchItems });
  const scorerApi = useScorerApi();
  const inspection = statusByTeam(useInspections(sessionId).data);
  const totals = useViolationSummaries(sessionId);
  // The broadcast refreshes every tablet; this one reads its own change at once.
  const refreshInspections = () => void queryClient.invalidateQueries({ queryKey: ["inspections", sessionId] });
  useGoneOnce(live.gone || match.status === "not_played", onGone);
  useEffect(() => {
    onSubmittedChange(live.submitted);
    return () => onSubmittedChange(false);
  }, [live.submitted, onSubmittedChange]);
  const unsaved = live.pending > 0;
  useEffect(() => onUnsavedChange?.(unsaved), [unsaved, onUnsavedChange]);
  // Submitted before this tablet ever saw the draft open: another tablet's
  // submit, not this one's, so it gets the read-only view, not "Submitted ✓".
  const sawOpen = useRef(false);
  if (live.draft && !live.submitted) sawOpen.current = true;
  const submittedAtLoad = live.submitted && !sawOpen.current;
  useEffect(() => {
    if (!submittedAtLoad) return;
    void queryClient.invalidateQueries({ queryKey: ["matches", sessionId] });
    onAlreadySubmitted();
  }, [submittedAtLoad, onAlreadySubmitted, queryClient, sessionId]);
  if (submittedAtLoad) return <p>{t("scoring.loading")}</p>;

  if (screen === "check" && !live.submitted && !live.gone) {
    return (
      <CheckTeams
        alliances={alliances}
        live={live}
        cooperative={cooperative}
        view={view}
        onView={onView}
        onContinue={() => onScreen("score")}
        inspection={inspection}
        totals={totals}
        onViolations={onViolations}
        recentViolations={recentViolations}
        onFieldFail={async (teamId, reason) => {
          await scorerApi.fieldFail(sessionId, teamId, reason);
          refreshInspections();
        }}
        onClearFieldFail={async (teamId) => {
          await scorerApi.clearFieldFail(sessionId, teamId);
          refreshInspections();
        }}
      />
    );
  }

  // A view naming a colour this match doesn't have scores everything.
  const chosen = view === "both" ? [] : alliances.filter((alliance) => alliance.station === view).map((alliance) => alliance.alliance_id);
  const split = chosen.length > 0 && !cooperative;
  return (
    <LiveScoringView
      matchId={matchId}
      t={scorerT}
      match={match}
      alliances={alliances}
      schema={schema}
      matchFormat={format}
      request={request}
      onClockChanged={() => void queryClient.invalidateQueries({ queryKey: ["matches", sessionId] })}
      reviewStep
      clock="bar"
      saveStatus
      onReviewingChange={onReviewingChange}
      visibleAllianceIds={split ? chosen : undefined}
      doneMarks={split}
      doneHeader={!split && !cooperative}
      onSubmitted={onSubmitted}
      live={live}
    />
  );
}

/** A submitted match: the official score read-only (spec §3.4). */
function SubmittedMatch({
  sessionId,
  match,
  alliances,
  schema,
  format,
}: {
  sessionId: number;
  match: ScorerMatch;
  alliances: ScoringAlliance[];
  schema: ScoresheetField[];
  format: ScoringMatchFormat;
}) {
  const { t } = useTranslation();
  const scorerT = useScorerT();
  const scores = useScores(sessionId);
  const rows = scores.data?.filter((row) => row.match_id === match.id);
  const sideSchema = sideFields(schema, { finals: match.is_finals, autonomous: format.autonomous ?? null });
  // The match items show once, read from the alliance that carries the strip.
  const stripFields = alliances.length >= 2 ? matchFields(schema) : [];
  const stripRow =
    stripFields.length > 0 ? rows?.find((entry) => entry.alliance_id === matchStripAllianceId(alliances.map((a) => ({ id: a.alliance_id, station: a.station })))) : undefined;
  return (
    <div className="scoring scoring--review" data-testid="submitted-match">
      <p className="alert alert-warning" role="status">
        {t("scorer.adminOnly")}
      </p>
      {rows ? (
        <ScoreReview
          t={scorerT}
          schema={sideSchema}
          matchFields={stripFields}
          winnerField={format.autonomous?.winner_field ?? null}
          matchValues={{ ...defaultValues(stripFields), ...(stripRow?.data ?? {}) }}
          secondsLeft={match.seconds_left_at_finish ?? null}
          sheets={[...alliances]
            .sort((a, b) => a.alliance_id - b.alliance_id)
            .map((alliance) => {
              const row = rows.find((entry) => entry.alliance_id === alliance.alliance_id);
              const flags = (teamId: number) => row?.teams.find((team) => team.team_id === teamId);
              return {
                title: t(`scoring.station.${alliance.station}`, { defaultValue: alliance.station }),
                station: alliance.station,
                teams: alliance.teams.map((team) => ({
                  number: team.number,
                  noShow: flags(team.id)?.no_show ?? false,
                  dq: flags(team.id)?.dq ?? false,
                })),
                values: { ...defaultValues(schema), ...(row?.data ?? {}) },
                total: row?.score ?? 0,
              };
            })}
        />
      ) : (
        <p>{t("scoring.loading")}</p>
      )}
    </div>
  );
}
