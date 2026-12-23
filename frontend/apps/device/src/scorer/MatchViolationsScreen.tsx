import { useCallback, useState } from "react";
import { MatchViolationsView, TeamViolationsSheet } from "@tournament-admin/shared";
import { useTranslation } from "react-i18next";
import { useFields, useTeamsById } from "../display/api";
import { useMatchViolations, useViolationsApi, useViolationsChanged } from "./useViolations";
import { useScorerMatches, useScorerT } from "./useTeamworkData";

const formatTime = (iso: string) => new Date(iso).toLocaleString([], { month: "short", day: "numeric", hour: "2-digit", minute: "2-digit" });

/** One match's violations by team (referee violations spec, "Referee tablet"):
 * every team in the match, with a team sheet one tap away. A scorer's view has
 * no record buttons. */
export function MatchViolationsScreen({
  sessionId,
  matchId,
  canRecord,
  onClose,
}: {
  sessionId: number;
  matchId: number;
  canRecord: boolean;
  onClose: () => void;
}) {
  const { t } = useTranslation();
  const sharedT = useScorerT();
  const api = useViolationsApi();
  const onChanged = useViolationsChanged();
  const matches = useScorerMatches(sessionId);
  const teams = useTeamsById();
  const fields = useFields(sessionId).data;
  const data = useMatchViolations(matchId);
  const [teamId, setTeamId] = useState<number | null>(null);
  const closeSheet = useCallback(() => setTeamId(null), []);
  const match = matches?.find((entry) => entry.id === matchId);

  if (!match || !data || !teams) return <p className="device-connecting">{t("scoring.loading")}</p>;
  const team = teamId === null ? null : teams.get(teamId);
  if (team) {
    return (
      <section className="scorer-flow" data-testid="violations-sheet">
        <TeamViolationsSheet
          team={{ id: team.id, number: team.number, name: team.name }}
          matchId={matchId}
          sessionId={match.session_id}
          canRecord={canRecord}
          api={api}
          onChanged={onChanged}
          onClose={closeSheet}
          t={sharedT}
          formatTime={formatTime}
        />
      </section>
    );
  }
  const fieldName = match.field_id != null ? (fields ?? []).find((field) => field.id === match.field_id)?.name ?? "" : t("scorer.noField");
  const teamLabels = Object.fromEntries([...teams.values()].map((entry) => [entry.id, entry.number]));
  const allianceLabels = Object.fromEntries(
    match.alliances.map((alliance) => [alliance.id, t(`scoring.station.${alliance.station}`, { defaultValue: alliance.station }).toUpperCase()])
  );
  return (
    <section className="scorer-flow" data-testid="violations-match">
      <MatchViolationsView
        matchLabel={match.label}
        fieldName={fieldName}
        data={data}
        teamLabels={teamLabels}
        allianceLabels={allianceLabels}
        canRecord={canRecord}
        onOpenTeam={setTeamId}
        onClose={onClose}
        t={sharedT}
      />
    </section>
  );
}
