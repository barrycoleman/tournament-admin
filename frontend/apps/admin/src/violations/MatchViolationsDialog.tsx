import { useCallback, useId, useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { useTranslation } from "react-i18next";
import { MatchViolationsView, TeamViolationsSheet, apiRequest, type LiveMatch } from "@tournament-admin/shared";
import { Modal } from "../components/Modal";
import { useScoresheetT } from "../skills/useScoresheetT";
import type { TeamSummary } from "../types";
import { useViolationsApi, useViolationsChanged, useViolationsLive } from "./useViolationsAdmin";

const formatTime = (iso: string) =>
  new Date(iso).toLocaleString([], { month: "short", day: "numeric", hour: "2-digit", minute: "2-digit" });

/** A match's violations in a dialog, with record rights: the shared match view, and a team's sheet one click away. */
export function MatchViolationsDialog({ match, onClose }: { match: LiveMatch; onClose: () => void }) {
  const { t } = useTranslation();
  const sharedT = useScoresheetT();
  const api = useViolationsApi();
  const onChanged = useViolationsChanged();
  useViolationsLive();
  const headingId = useId();
  const [teamId, setTeamId] = useState<number | null>(null);
  const closeSheet = useCallback(() => setTeamId(null), []);

  const summary = useQuery({
    queryKey: ["violations", "match", match.id],
    queryFn: () => api.matchSummary(match.id),
  });
  const teams = useQuery({ queryKey: ["teams"], queryFn: () => apiRequest<TeamSummary[]>("/api/teams") });
  const fields = useQuery({
    queryKey: ["fields", match.session_id],
    queryFn: () => apiRequest<{ id: number; name: string }[]>(`/api/fields?session_id=${match.session_id}`),
  });

  const team = teamId === null ? undefined : teams.data?.find((row) => row.id === teamId);
  const fieldName = fields.data?.find((field) => field.id === match.field_id)?.name ?? "";
  const teamLabels = Object.fromEntries((teams.data ?? []).map((row) => [row.id, row.number]));
  const allianceLabels = Object.fromEntries(
    match.alliances.map((alliance) => [alliance.id, t(`scoring.station.${alliance.station}`, { defaultValue: alliance.station }).toUpperCase()])
  );

  return (
    <Modal labelledBy={headingId} onCancel={onClose}>
      <h2 id={headingId} className="visually-hidden">{t("violations.page.title")}</h2>
      {!summary.data || !teams.data ? (
        <p>{t("violations.page.loading")}</p>
      ) : team ? (
        <TeamViolationsSheet
          team={{ id: team.id, number: team.number, name: team.name }}
          matchId={match.id}
          sessionId={match.session_id}
          canRecord
          api={api}
          onChanged={onChanged}
          onClose={closeSheet}
          t={sharedT}
          formatTime={formatTime}
        />
      ) : (
        <MatchViolationsView
          matchLabel={match.label}
          fieldName={fieldName}
          data={summary.data}
          teamLabels={teamLabels}
          allianceLabels={allianceLabels}
          canRecord
          onOpenTeam={setTeamId}
          onClose={onClose}
          t={sharedT}
        />
      )}
    </Modal>
  );
}
