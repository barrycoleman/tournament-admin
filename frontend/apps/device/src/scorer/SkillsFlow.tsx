import { useEffect, useMemo, useRef, useState } from "react";
import { useQueryClient } from "@tanstack/react-query";
import { useTranslation } from "react-i18next";
import {
  ApiError,
  defaultValues,
  errorText,
  scoringPaths,
  useSkillsRun,
  type ScoresheetField,
  type ScoringRequest,
} from "@tournament-admin/shared";
import { useFields, useParticipants, useSessionSkills, useSkillsAttempts, useSkillsSchema, useTeamsById } from "../display/api";
import { useScoringRequest } from "./scorerApi";
import { skillsCounts } from "./skillsCounts";
import { SkillsScoring } from "./SkillsScoring";
import { SkillsTeamList, type SkillsTeamRow } from "./SkillsTeamList";
import { SkillsTeamPick } from "./SkillsTeamPick";
import { SkillsTimer } from "./SkillsTimer";
import type { FlowProps } from "./TeamworkFlow";
import { useScoringSocket } from "./useTeamworkData";

type SkillsScreen =
  | { screen: "list" }
  | { screen: "pick"; teamId: number }
  | { screen: "timer" | "score" | "review" }
  | { screen: "saved" };

/**
 * Skills scoring on a skills field (scorer app spec §3.7–§3.11): team list →
 * team and run type → field timer → scoring → review with the team → submit
 * → saved → next team.
 */
export function SkillsFlow(props: FlowProps) {
  const { t } = useTranslation();
  const fields = useFields(props.sessionId).data;
  const fieldSetId = props.field ? fields?.find((entry) => entry.id === props.field!.id)?.field_set_id : undefined;
  return (
    <section className="scorer-flow" data-testid="skills-flow">
      {props.field && fieldSetId !== undefined ? (
        <SkillsField {...props} fieldId={props.field.id} fieldSetId={fieldSetId} />
      ) : (
        <p className="device-connecting">{t("connecting")}</p>
      )}
    </section>
  );
}

function SkillsField({
  sessionId,
  fieldId,
  fieldSetId,
  onIdleChange,
  deviceName,
  connected,
}: FlowProps & { fieldId: number; fieldSetId: number }) {
  const { t } = useTranslation();
  const queryClient = useQueryClient();
  const [state, setState] = useState<SkillsScreen>({ screen: "list" });
  const [creating, setCreating] = useState(false);
  const [createError, setCreateError] = useState<string | null>(null);
  const [noRunsLeft, setNoRunsLeft] = useState(false);

  const sessionSkills = useSessionSkills(sessionId).data;
  const attempts = useSkillsAttempts(sessionId).data;
  const participants = useParticipants(sessionId).data;
  const teams = useTeamsById();

  // A submit refused with 409 means the team's last run of the type went elsewhere meanwhile (spec §7).
  const baseRequest = useScoringRequest();
  const request = useMemo<ScoringRequest>(() => {
    const submitPath = scoringPaths.skillsRunSubmit(fieldId);
    return async (path, options) => {
      try {
        return await baseRequest(path, options);
      } catch (error) {
        if (path === submitPath && error instanceof ApiError && error.status === 409) setNoRunsLeft(true);
        throw error;
      }
    };
  }, [baseRequest, fieldId]);

  // The schema follows the run's type, which is only known once the run is read.
  const [runType, setRunType] = useState<string | null>(null);
  const schema = useSkillsSchema(runType).data as ScoresheetField[] | undefined;
  const defaults = useMemo(() => defaultValues(schema ?? []), [schema]);
  const socketEvents = useScoringSocket(connected);
  const live = useSkillsRun({ fieldId, fieldSetId, myDeviceName: deviceName, socketEvents, request, defaults });
  const run = live.run;
  if (run && run.skills_type !== runType) setRunType(run.skills_type);

  // The run last on this field, for the saved screen once it is gone.
  const lastRun = useRef<{ teamId: number; skillsType: string } | null>(null);
  if (run) lastRun.current = { teamId: run.team_id, skillsType: run.skills_type };

  const runId = run?.id ?? null;
  useEffect(() => setNoRunsLeft(false), [runId]);

  // A run on the field (reloaded, or started by the admin) opens at once from
  // any screen outside a run; one that is gone ends the run screens: saved
  // after this tablet's submit, else the team list.
  const hasRun = run !== null;
  const ended = run?.phase === "ended";
  const screen = state.screen;
  const loading = live.loading;
  const saved = live.saved !== null;
  useEffect(() => {
    if (loading) return;
    if (hasRun && (screen === "list" || screen === "pick" || screen === "saved")) setState({ screen: ended ? "score" : "timer" });
    else if (!hasRun && (screen === "timer" || screen === "score" || screen === "review")) setState({ screen: saved ? "saved" : "list" });
  }, [loading, hasRun, ended, screen, saved]);

  const idle = screen === "list" || screen === "saved";
  useEffect(() => onIdleChange(idle), [idle, onIdleChange]);

  useEffect(() => {
    if (screen === "saved") void queryClient.invalidateQueries({ queryKey: ["skillsAttempts", sessionId] });
  }, [screen, queryClient, sessionId]);

  const types = useMemo(() => sessionSkills?.types ?? [], [sessionSkills]);
  const allowed = useMemo(() => Object.fromEntries(types.map((type) => [type.key, type.allowed])), [types]);
  const typeOf = (key: string) => types.find((type) => type.key === key);
  const countsFor = (teamId: number) => skillsCounts(attempts ?? [], allowed, teamId);

  if (live.gone) return <p role="status">{t("scoring.skills.gone")}</p>;
  if (!sessionSkills || !attempts || !participants || !teams || live.loading) {
    return <p className="device-connecting">{t("connecting")}</p>;
  }

  if ((screen === "timer" || screen === "score" || screen === "review") && run) {
    const type = typeOf(run.skills_type);
    const typeLabel = type?.label ?? run.skills_type;
    const typeSeconds = type?.run_seconds ?? null;
    if (screen === "timer") {
      return <SkillsTimer run={run} live={live} typeLabel={typeLabel} typeSeconds={typeSeconds} onScoring={() => setState({ screen: "score" })} />;
    }
    if (!schema) return <p>{t("scoring.loading")}</p>;
    return (
      <SkillsScoring
        run={run}
        live={live}
        schema={schema}
        defaults={defaults}
        typeLabel={typeLabel}
        typeSeconds={typeSeconds}
        runNumber={(countsFor(run.team_id)[run.skills_type]?.used ?? 0) + 1}
        maxRuns={type?.allowed ?? 0}
        reviewing={screen === "review"}
        onReview={() => setState({ screen: "review" })}
        onBackToEdit={() => setState({ screen: "score" })}
        noRunsLeft={noRunsLeft}
      />
    );
  }

  if (screen === "saved" && live.saved) {
    const last = lastRun.current;
    const count = last ? countsFor(last.teamId)[last.skillsType] : undefined;
    const label = typeOf(live.saved.skills_type)?.label ?? live.saved.skills_type;
    return (
      <div className="saved-next" data-testid="skills-saved">
        <p className="saved-next__done" role="status">
          {t("scoring.skills.saved", { team: `${live.saved.team_number} ${live.saved.team_name}`, type: label, score: live.saved.score })}
        </p>
        {count && (
          <p className="saved-next__next">
            {`${t("scorer.skills.best", { score: count.best ?? t("scorer.skills.noBest") })} · ${t("scorer.skills.leftCount", { count: count.left })}`}
          </p>
        )}
        <button type="button" className="btn btn-primary btn-large" onClick={() => setState({ screen: "list" })}>
          {t("scorer.skills.nextTeam")}
        </button>
      </div>
    );
  }

  const checkedIn = participants.filter((entry) => entry.checked_in).map((entry) => entry.team_id);

  if (screen === "pick") {
    const team = teams.get(state.teamId);
    const pick = async (skillsType: string) => {
      setCreating(true);
      setCreateError(null);
      const setType = live.set?.timer.skills_type ?? types[0]?.key;
      try {
        await baseRequest(scoringPaths.skillsRun(fieldId), {
          method: "POST",
          body: { team_id: state.teamId, skills_type: skillsType, follows_set: skillsType !== setType ? false : undefined },
        });
        live.refresh();
      } catch (error) {
        setCreateError(errorText(error) ?? t("scoring.error"));
      } finally {
        setCreating(false);
      }
    };
    return (
      <SkillsTeamPick
        team={{ number: team?.number ?? String(state.teamId), name: team?.name ?? "" }}
        types={types}
        counts={countsFor(state.teamId)}
        busy={creating}
        error={createError}
        onPick={(skillsType) => void pick(skillsType)}
        onBack={() => setState({ screen: "list" })}
      />
    );
  }

  const rows: SkillsTeamRow[] = checkedIn.map((teamId) => ({
    id: teamId,
    number: teams.get(teamId)?.number ?? String(teamId),
    name: teams.get(teamId)?.name ?? "",
    counts: countsFor(teamId),
  }));
  return (
    <>
      <h2 className="scorer-flow__title">{t("scorer.skills.pickTeam")}</h2>
      <SkillsTeamList
        teams={rows}
        types={types}
        onPick={(teamId) => {
          setCreateError(null);
          setState({ screen: "pick", teamId });
        }}
      />
    </>
  );
}
