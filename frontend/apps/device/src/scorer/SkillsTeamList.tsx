import { useMemo, useState } from "react";
import { useTranslation } from "react-i18next";
import { hasRunsLeft, type TypeCount } from "./skillsCounts";

export interface SkillsTeamRow {
  id: number;
  number: string;
  name: string;
  counts: Record<string, TypeCount>;
}

export interface SkillsTeamListProps {
  teams: SkillsTeamRow[];
  /** The session's skills types, in the game's order. */
  types: { key: string; label: string }[];
  onPick: (teamId: number) => void;
}

/**
 * Skills team list (scorer app spec §3.7): the session's checked-in teams,
 * searchable by number, each with its runs left per type. Teams with no runs
 * left sink to the bottom and can't be picked.
 */
export function SkillsTeamList({ teams, types, onPick }: SkillsTeamListProps) {
  const { t } = useTranslation();
  const [search, setSearch] = useState("");
  const shown = useMemo(() => {
    const needle = search.trim().toLowerCase();
    return teams
      .filter((team) => team.number.toLowerCase().includes(needle))
      .map((team) => ({ team, open: hasRunsLeft(team.counts) }))
      .sort((a, b) => Number(b.open) - Number(a.open) || a.team.number.localeCompare(b.team.number, undefined, { numeric: true }));
  }, [teams, search]);

  return (
    <div className="skills-teams">
      <input
        type="search"
        className="input skills-teams__search"
        aria-label={t("scorer.skills.search")}
        placeholder={t("scorer.skills.search")}
        value={search}
        onChange={(event) => setSearch(event.target.value)}
      />
      {teams.length === 0 && <p className="home__label">{t("scorer.skills.noTeams")}</p>}
      <ul className="skills-teams__rows">
        {shown.map(({ team, open }) => (
          <li key={team.id}>
            <button
              type="button"
              className={open ? "skills-team" : "skills-team skills-team--none"}
              data-testid={`skills-team-${team.number}`}
              disabled={!open}
              onClick={() => onPick(team.id)}
            >
              <span className="skills-team__number">{team.number}</span>
              <span className="skills-team__name">{team.name}</span>
              <span className="skills-team__left">
                {open
                  ? types.map((type) => (
                      <span key={type.key} className={team.counts[type.key]?.left ? "skills-team__type" : "skills-team__type is-none"}>
                        {t("scorer.skills.left", { type: type.label, count: team.counts[type.key]?.left ?? 0 })}
                      </span>
                    ))
                  : t("scorer.skills.noneLeft")}
              </span>
            </button>
          </li>
        ))}
      </ul>
    </div>
  );
}
