import { useCallback, useMemo, useState } from "react";
import { TeamViolationsSheet } from "@tournament-admin/shared";
import { useTranslation } from "react-i18next";
import { useTeams, type Team } from "../display/api";
import { useScorerT } from "./useTeamworkData";
import { useViolationsApi, useViolationsChanged } from "./useViolations";

const formatTime = (iso: string) => new Date(iso).toLocaleString([], { month: "short", day: "numeric", hour: "2-digit", minute: "2-digit" });

/** The ⚙ menu's "Teams…": a searchable team list that opens the team sheet
 * outside any match (entries made here have no match). */
export function TeamsViolations({ sessionId, canRecord, onClose }: { sessionId: number | null; canRecord: boolean; onClose: () => void }) {
  const { t } = useTranslation();
  const sharedT = useScorerT();
  const api = useViolationsApi();
  const onChanged = useViolationsChanged();
  const teams = useTeams().data;
  const [search, setSearch] = useState("");
  const [team, setTeam] = useState<Team | null>(null);
  const closeSheet = useCallback(() => setTeam(null), []);
  const shown = useMemo(() => {
    const needle = search.trim().toLowerCase();
    const all = [...(teams ?? [])].sort((a, b) => a.number.localeCompare(b.number, undefined, { numeric: true }));
    return needle ? all.filter((entry) => `${entry.number} ${entry.name}`.toLowerCase().includes(needle)) : all;
  }, [teams, search]);

  return (
    <div className="teams-violations" data-testid="teams-violations" role="dialog" aria-modal="true" aria-label={t("scorer.teamsMenu")}>
      <div className="teams-violations__panel">
        {team ? (
          <TeamViolationsSheet
            team={{ id: team.id, number: team.number, name: team.name }}
            matchId={null}
            sessionId={sessionId}
            canRecord={canRecord}
            api={api}
            onChanged={onChanged}
            onClose={closeSheet}
            t={sharedT}
            formatTime={formatTime}
          />
        ) : (
          <>
            <header className="teams-violations__header">
              <h2>{t("scorer.teamsMenu")}</h2>
              <button type="button" className="scorer-button" onClick={onClose}>
                {t("violations.close")}
              </button>
            </header>
            <input
              type="search"
              className="teams-violations__search"
              placeholder={t("scorer.teamSearch")}
              aria-label={t("scorer.teamSearch")}
              value={search}
              onChange={(event) => setSearch(event.target.value)}
            />
            {!teams ? (
              <p>{t("scoring.loading")}</p>
            ) : shown.length === 0 ? (
              <p>{t("scorer.noTeamsFound")}</p>
            ) : (
              <ul className="teams-violations__list">
                {shown.map((entry) => (
                  <li key={entry.id}>
                    <button type="button" className="scorer-button teams-violations__team" onClick={() => setTeam(entry)}>
                      <strong>{entry.number}</strong> {entry.name}
                    </button>
                  </li>
                ))}
              </ul>
            )}
          </>
        )}
      </div>
    </div>
  );
}
