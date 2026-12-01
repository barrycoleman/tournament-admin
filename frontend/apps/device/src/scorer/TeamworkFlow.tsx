import { useEffect, useMemo, useState } from "react";
import { useQueryClient } from "@tanstack/react-query";
import { useTranslation } from "react-i18next";
import { useFields, useTeamsById } from "../display/api";
import { useLiveEvents } from "../display/events";
import { MatchList } from "./MatchList";
import { nextMatch } from "./nextMatch";
import { SavedNext } from "./SavedNext";
import { TeamworkScoring } from "./TeamworkScoring";
import { scoringStatusKey, useScorerMatches, useScoringStatus, type ScorerMatch } from "./useTeamworkData";
import type { ScorerField } from "./useScorerField";

export interface FlowProps {
  sessionId: number;
  /** The bound field, or null when the tablet moves around. */
  field: ScorerField | null;
  /** The flow reports false while a match or run is open, true when the
   * shell may swap it out (a binding or session change). */
  onIdleChange: (idle: boolean) => void;
  /** Whether the open match has changes this tablet hasn't sent yet, so a
   * field change can ask first. */
  onUnsavedChange?: (unsaved: boolean) => void;
  /** This tablet, for telling its own presence from another's and naming its draft changes. */
  deviceId: number;
  deviceName: string;
  /** The live socket is open. */
  connected: boolean;
}

export type TeamworkState = { screen: "list" } | { screen: "check" | "score"; matchId: number } | { screen: "saved"; matchId: number };

/** Events after which the list reads who is scoring what again. */
const STATUS_EVENTS = ["score_saved", "match_submitted", "match_viewers_changed", "match_phase_changed", "match_reset"];

/**
 * Teamwork scoring on the tablet (scorer app spec §3.2–§3.6): match list →
 * check teams → scoring → review → submit → saved and next.
 */
export function TeamworkFlow({ sessionId, field, onIdleChange, onUnsavedChange, deviceId, deviceName, connected }: FlowProps) {
  const { t } = useTranslation();
  const queryClient = useQueryClient();
  const [state, setState] = useState<TeamworkState>({ screen: "list" });
  // The open match was deleted or marked not played: back on the list with a notice (spec §7).
  const [goneNotice, setGoneNotice] = useState(false);
  const matches = useScorerMatches(sessionId);
  const status = useScoringStatus(sessionId);
  const teams = useTeamsById();
  const fields = useFields(sessionId).data;
  const fieldNames = useMemo(() => new Map((fields ?? []).map((entry) => [entry.id, entry.name])), [fields]);
  const fieldId = field?.id ?? null;

  const idle = state.screen === "list" || state.screen === "saved";
  useEffect(() => onIdleChange(idle), [idle, onIdleChange]);

  const refetchStatus = () => void queryClient.invalidateQueries({ queryKey: scoringStatusKey(sessionId) });
  useLiveEvents(STATUS_EVENTS, refetchStatus);
  // A first draft turns a match "started"; later changes to it don't need a read.
  useLiveEvents(["score_draft_changed"], (event) => {
    const matchId = (event.data as { match_id?: number } | null)?.match_id;
    if (matchId !== undefined && status && !status.get(matchId)?.has_draft) refetchStatus();
  });

  const toList = () => setState({ screen: "list" });
  const open = (match: ScorerMatch) => {
    setGoneNotice(false);
    setState({ screen: match.status === "completed" ? "score" : "check", matchId: match.id });
  };

  if (state.screen === "check" || state.screen === "score") {
    const match = matches?.find((entry) => entry.id === state.matchId);
    const matchField = match?.field_id != null ? fieldNames.get(match.field_id) ?? null : null;
    return (
      <TeamworkScoring
        key={state.matchId}
        sessionId={sessionId}
        matchId={state.matchId}
        screen={state.screen}
        onScreen={(screen) => setState({ screen, matchId: state.matchId })}
        onBack={toList}
        onSubmitted={() => setState({ screen: "saved", matchId: state.matchId })}
        onGone={() => {
          setGoneNotice(true);
          toList();
        }}
        onUnsavedChange={onUnsavedChange}
        fieldName={matchField}
        deviceName={deviceName}
        connected={connected}
      />
    );
  }

  if (!matches || !status || !teams) {
    return <p className="device-connecting">{t("connecting")}</p>;
  }

  if (state.screen === "saved") {
    const done = matches.find((entry) => entry.id === state.matchId);
    // The cached list may not show this match as done yet.
    const rest = matches.filter((entry) => entry.id !== state.matchId);
    const nextId = fieldId === null ? null : nextMatch(rest, status, fieldId, deviceId);
    const next = nextId === null ? null : { id: nextId, label: rest.find((entry) => entry.id === nextId)!.label };
    return (
      <section className="scorer-flow" data-testid="teamwork-flow">
        <SavedNext
          matchLabel={done?.label ?? ""}
          fieldName={field?.name ?? null}
          next={next}
          onNext={(matchId) => {
            setGoneNotice(false);
            setState({ screen: "check", matchId });
          }}
          onList={toList}
        />
      </section>
    );
  }

  return (
    <section className="scorer-flow" data-testid="teamwork-flow">
      <h2 className="scorer-flow__title">{t("scorer.matchesHeading")}</h2>
      {goneNotice && (
        <p className="alert alert-warning" role="status">
          {t("scoring.gone")}
        </p>
      )}
      <MatchList
        matches={matches}
        status={status}
        fieldId={fieldId}
        fieldNames={fieldNames}
        teamsById={teams}
        myDeviceId={deviceId}
        onOpen={open}
      />
    </section>
  );
}
