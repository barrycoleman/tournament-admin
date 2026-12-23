import { useId, useMemo, useRef } from "react";
import { useQuery } from "@tanstack/react-query";
import { useTranslation } from "react-i18next";
import {
  ViolationsWorkspace,
  apiRequest,
  type LiveMatch,
  type TeamTotals,
  type ViolationsWorkspaceHandle,
  type WorkspaceSource,
} from "@tournament-admin/shared";
import { Modal } from "../components/Modal";
import { useScoresheetT } from "../skills/useScoresheetT";
import {
  useSessionContext,
  useTeamsById,
  useViolationTimeFormat,
  useViolationsApi,
  useViolationsChanged,
  useViolationsLive,
} from "./useViolationsAdmin";

/** The shared workspace in an admin modal, with record rights. Esc steps back one
 * level: an open form (or row, or major mode), then the inspection view, then the
 * dialog itself, asking first about an open escalation question. */
function WorkspaceModal({
  source,
  sessionId,
  initialTeamId = null,
  hostConnected,
  onClose,
}: {
  source: WorkspaceSource | null;
  sessionId: number | null;
  initialTeamId?: number | null;
  /** The host page's live connection when it already listens for violation events
   * (the Violations page); without it the dialog opens its own. */
  hostConnected?: boolean;
  onClose: () => void;
}) {
  const { t } = useTranslation();
  const sharedT = useScoresheetT();
  const api = useViolationsApi();
  const onChanged = useViolationsChanged();
  const formatTime = useViolationTimeFormat();
  const own = useViolationsLive(hostConnected === undefined);
  const connected = hostConnected ?? own.connected;
  const headingId = useId();
  const workspace = useRef<ViolationsWorkspaceHandle>(null);
  const teams = useTeamsById().byId;
  const { matchLabels, inspection } = useSessionContext(sessionId);

  function stepBack() {
    const handle = workspace.current;
    if (!handle) return onClose();
    if (!handle.stepBack()) handle.requestLeave(onClose);
  }

  return (
    <Modal
      labelledBy={headingId}
      onCancel={stepBack}
      className="dialog--violations"
      // A step back puts focus on the panel heading; keep it there if the browser reopened the dialog.
      focusAfterReopen={(dialog) => dialog.querySelector<HTMLElement>(".violations-panel__title")}
    >
      <h2 id={headingId} className="visually-hidden">{t("violations.page.title")}</h2>
      <div className="admin-violations">
        {!source || !teams ? (
          <p className="admin-violations__loading">{t("violations.page.loading")}</p>
        ) : (
          <ViolationsWorkspace
            ref={workspace}
            source={source}
            teams={teams}
            sessionId={sessionId}
            canRecord
            api={api}
            t={sharedT}
            formatTime={formatTime}
            matchLabels={matchLabels}
            inspection={inspection}
            initialTeamId={initialTeamId}
            backLabel={t("violations.page.matchDialogClose")}
            onBack={onClose}
            onChanged={onChanged}
            connected={connected}
          />
        )}
      </div>
    </Modal>
  );
}

/** A match's violations (scoring page, Match Control): its teams by alliance and the selected team's panel. */
export function MatchViolationsDialog({ match, onClose }: { match: LiveMatch; onClose: () => void }) {
  const api = useViolationsApi();
  const summary = useQuery({
    queryKey: ["violations", "match", match.id],
    queryFn: () => api.matchSummary(match.id),
  });
  const fields = useQuery({
    queryKey: ["fields", match.session_id],
    queryFn: () => apiRequest<{ id: number; name: string }[]>(`/api/fields?session_id=${match.session_id}`),
  });

  const source = useMemo<WorkspaceSource | null>(() => {
    if (!summary.data || !fields.data) return null;
    return {
      kind: "match",
      matchId: match.id,
      matchLabel: match.label,
      fieldName: fields.data.find((field) => field.id === match.field_id)?.name ?? "",
      summary: summary.data,
      stations: Object.fromEntries(match.alliances.map((alliance) => [alliance.id, alliance.station])),
    };
  }, [summary.data, fields.data, match]);

  return <WorkspaceModal source={source} sessionId={match.session_id} onClose={onClose} />;
}

/** Every team, opened on one of them (the Violations page's Teams tab): entries recorded here have no match. */
export function TeamsViolationsDialog({
  teamId,
  sessionId,
  totals,
  connected,
  onClose,
}: {
  teamId: number;
  /** The active session, for the inspection link; null hides it. */
  sessionId: number | null;
  totals: TeamTotals[] | undefined;
  /** The Violations page's live connection: the dialog shares it rather than opening another. */
  connected: boolean;
  onClose: () => void;
}) {
  const teamList = useTeamsById().list;
  const source = useMemo<WorkspaceSource | null>(() => {
    if (!teamList) return null;
    const sorted = [...teamList]
      .sort((a, b) => a.number.localeCompare(b.number, undefined, { numeric: true }))
      .map((team) => ({ id: team.id, number: team.number, name: team.name }));
    return { kind: "teams", teams: sorted, totals: new Map((totals ?? []).map((row) => [row.team_id, row])) };
  }, [teamList, totals]);

  return (
    <WorkspaceModal
      source={source}
      sessionId={sessionId}
      initialTeamId={teamId}
      hostConnected={connected}
      onClose={onClose}
    />
  );
}
