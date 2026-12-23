import { useCallback, useMemo, type MutableRefObject } from "react";
import {
  ViolationsWorkspace,
  statusByTeam,
  type TeamTotals,
  type ViolationsWorkspaceHandle,
  type WorkspaceSource,
} from "@tournament-admin/shared";
import { useTranslation } from "react-i18next";
import { useInspections, useTeams } from "../display/api";
import { useScorerMatches, useScorerT } from "./useTeamworkData";
import { useViolationTimeFormat } from "./useViolationTimeFormat";
import { useViolationsApi, useViolationsChanged, useViolationSummaries } from "./useViolations";
import { useWorkspaceLeaveRef } from "./violationsLeave";

/** The ⚙ menu's "Teams…": the shared workspace over every team (a search box and
 * the list with markers), so entries made here have no match. It sits under the
 * top bar, so the offline banner stays in view. Shown only while there is a session. */
export function TeamsViolations({
  sessionId,
  canRecord,
  connected,
  handleRef,
  onClose,
}: {
  sessionId: number;
  canRecord: boolean;
  /** The tablet reaches the server; a reconnect clears a failed save's message. */
  connected?: boolean;
  /** Holds the workspace's handle while it is open, so the host can ask it to leave first. */
  handleRef?: MutableRefObject<ViolationsWorkspaceHandle | null>;
  onClose: () => void;
}) {
  const { t } = useTranslation();
  const sharedT = useScorerT();
  const api = useViolationsApi();
  const onChanged = useViolationsChanged();
  const formatTime = useViolationTimeFormat();
  const leaveRef = useWorkspaceLeaveRef();
  const workspaceRef = useCallback(
    (handle: ViolationsWorkspaceHandle | null) => {
      if (handleRef) handleRef.current = handle;
      const unregister = leaveRef(handle);
      return () => {
        if (handleRef) handleRef.current = null;
        unregister?.();
      };
    },
    [leaveRef, handleRef]
  );
  const teamList = useTeams().data;
  const totals = useViolationSummaries(sessionId);
  const matches = useScorerMatches(sessionId);
  const inspections = useInspections(sessionId).data;
  const inspection = useMemo(() => statusByTeam(inspections), [inspections]);
  const teams = useMemo(() => new Map((teamList ?? []).map((team) => [team.id, team])), [teamList]);
  const matchLabels = useMemo(() => Object.fromEntries((matches ?? []).map((entry) => [entry.id, entry.label])), [matches]);
  const source = useMemo<WorkspaceSource | null>(() => {
    if (!teamList) return null;
    const sorted = [...teamList].sort((a, b) => a.number.localeCompare(b.number, undefined, { numeric: true }));
    return { kind: "teams", teams: sorted, totals: totals ?? new Map<number, TeamTotals>() };
  }, [teamList, totals]);

  return (
    <div className="teams-violations" data-testid="teams-violations" role="dialog" aria-modal="true" aria-label={t("scorer.teamsMenu")}>
      <div className="teams-violations__panel">
        {!source ? (
          <p>{t("scoring.loading")}</p>
        ) : (
          <ViolationsWorkspace
            ref={workspaceRef}
            source={source}
            teams={teams}
            sessionId={sessionId}
            canRecord={canRecord}
            api={api}
            t={sharedT}
            formatTime={formatTime}
            matchLabels={matchLabels}
            inspection={inspection}
            backLabel={t("violations.workspace.back.teams")}
            onBack={onClose}
            onChanged={onChanged}
            connected={connected}
          />
        )}
      </div>
    </div>
  );
}
