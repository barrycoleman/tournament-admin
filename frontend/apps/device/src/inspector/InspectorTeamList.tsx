import { useMemo, useState } from "react";
import { useTranslation } from "react-i18next";
import { InspectionBadge, orderInspectionTeams, type InspectionStatus } from "@tournament-admin/shared";
import { useScorerT } from "../scorer/useTeamworkData";

export interface InspectorTeamRow {
  id: number;
  number: string;
  name: string;
  status: InspectionStatus;
}

/** The session's checked-in teams with their inspection status, searchable by
 * number: teams still to inspect (Not started, Partial) first, each part in
 * number order. */
export function InspectorTeamList({ teams, onPick }: { teams: InspectorTeamRow[]; onPick: (teamId: number) => void }) {
  const { t } = useTranslation();
  const sharedT = useScorerT();
  const [search, setSearch] = useState("");
  const shown = useMemo(() => orderInspectionTeams(teams, search), [teams, search]);

  return (
    <div className="inspector-teams">
      <h2 className="inspector-teams__heading">{t("inspector.teams")}</h2>
      <input
        type="search"
        className="input inspector-teams__search"
        aria-label={t("inspector.search")}
        placeholder={t("inspector.search")}
        value={search}
        onChange={(event) => setSearch(event.target.value)}
      />
      {teams.length === 0 && <p className="home__label">{t("inspector.noTeams")}</p>}
      <ul className="inspector-teams__rows">
        {shown.map((team) => (
          <li key={team.id}>
            <button type="button" className="inspector-team" data-testid={`inspection-team-${team.number}`} onClick={() => onPick(team.id)}>
              <span className="inspector-team__number">{team.number}</span>
              <span className="inspector-team__name">{team.name}</span>
              <InspectionBadge status={team.status} t={sharedT} />
            </button>
          </li>
        ))}
      </ul>
    </div>
  );
}
