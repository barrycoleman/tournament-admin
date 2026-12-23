import { useCallback, useMemo } from "react";
import { ViolationsWorkspace, formatViolationTime, statusByTeam, type WorkspaceSource } from "@tournament-admin/shared";
import { useTranslation } from "react-i18next";
import { useFields, useInspections, useTeamsById } from "../display/api";
import { useMatchViolations, useViolationsApi, useViolationsChanged } from "./useViolations";
import { useScorerMatches, useScorerT } from "./useTeamworkData";
import { useWorkspaceLeaveRef } from "./violationsLeave";

/** Where the view was opened from, which names its back button. */
export type ViolationsFrom = "list" | "check" | "saved";

const BACK_KEYS: Record<ViolationsFrom, string> = {
  list: "violations.workspace.back.matches",
  check: "violations.workspace.back.check",
  saved: "violations.workspace.back.saved",
};

/** The time format for history rows: the time alone for today, else the date too. */
export function useViolationTimeFormat(): (iso: string) => string {
  const { i18n } = useTranslation();
  const locale = i18n.language;
  return useCallback((iso: string) => formatViolationTime(iso, new Date(), locale), [locale]);
}

/** One match's violations (violations record flow spec): the shared workspace with
 * the match's teams, the selected team's panel and the feedback bar. A scorer's
 * view has no type pad. */
export function MatchViolationsScreen({
  sessionId,
  matchId,
  canRecord,
  from,
  initialTeamId = null,
  connected,
  onClose,
}: {
  sessionId: number;
  matchId: number;
  canRecord: boolean;
  from: ViolationsFrom;
  /** Opens with this team selected (a check teams marker). */
  initialTeamId?: number | null;
  /** The tablet reaches the server; a reconnect clears a failed save's message. */
  connected?: boolean;
  onClose: () => void;
}) {
  const { t } = useTranslation();
  const sharedT = useScorerT();
  const api = useViolationsApi();
  const onChanged = useViolationsChanged();
  const formatTime = useViolationTimeFormat();
  const leaveRef = useWorkspaceLeaveRef();
  const matches = useScorerMatches(sessionId);
  const teams = useTeamsById();
  const fields = useFields(sessionId).data;
  const inspection = statusByTeam(useInspections(sessionId).data);
  const data = useMatchViolations(matchId);
  const match = matches?.find((entry) => entry.id === matchId);
  const matchLabels = useMemo(() => Object.fromEntries((matches ?? []).map((entry) => [entry.id, entry.label])), [matches]);

  if (!match || !data || !teams) return <p className="device-connecting">{t("scoring.loading")}</p>;
  const fieldName = match.field_id != null ? (fields ?? []).find((field) => field.id === match.field_id)?.name ?? "" : t("scorer.noField");
  const source: WorkspaceSource = {
    kind: "match",
    matchId,
    matchLabel: match.label,
    fieldName,
    summary: data,
    stations: Object.fromEntries(match.alliances.map((alliance) => [alliance.id, alliance.station])),
  };
  return (
    <section className="scorer-flow scorer-violations" data-testid="violations-match">
      <ViolationsWorkspace
        ref={leaveRef}
        source={source}
        teams={teams}
        sessionId={match.session_id}
        canRecord={canRecord}
        api={api}
        t={sharedT}
        formatTime={formatTime}
        matchLabels={matchLabels}
        inspection={inspection}
        initialTeamId={initialTeamId}
        backLabel={t(BACK_KEYS[from])}
        onBack={onClose}
        onChanged={onChanged}
        connected={connected}
      />
    </section>
  );
}
