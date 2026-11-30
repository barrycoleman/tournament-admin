import { useTranslation } from "react-i18next";
import { skillsTotal, type TypeCount } from "./skillsCounts";

export interface SkillsTeamPickProps {
  team: { number: string; name: string };
  types: { key: string; label: string }[];
  counts: Record<string, TypeCount>;
  /** A run is being created. */
  busy: boolean;
  /** Why the last run couldn't be created; null when nothing went wrong. */
  error: string | null;
  onPick: (skillsType: string) => void;
  onBack: () => void;
}

/**
 * Team and run type (scorer app spec §3.8): per type the runs used, left and
 * the best score, the team's session total, and one big button per type. A
 * type with no runs left is crossed out and disabled. Back uses nothing.
 */
export function SkillsTeamPick({ team, types, counts, busy, error, onPick, onBack }: SkillsTeamPickProps) {
  const { t } = useTranslation();
  return (
    <div className="skills-pick">
      <header className="teamwork-match__header">
        <button type="button" className="scorer-button scorer-button--quiet" onClick={onBack}>
          {t("scorer.skills.backToTeams")}
        </button>
        <h2 className="teamwork-match__title">{`${team.number} ${team.name}`}</h2>
      </header>
      {error !== null && (
        <p className="alert alert-danger" role="alert">
          {error}
        </p>
      )}
      <ul className="skills-pick__types">
        {types.map((type) => {
          const count = counts[type.key] ?? { used: 0, left: 0, best: null };
          const none = count.left === 0;
          return (
            <li key={type.key} className={none ? "skills-type skills-type--none" : "skills-type"} data-testid={`skills-type-${type.key}`}>
              <button type="button" className="skills-type__go" disabled={none || busy} onClick={() => onPick(type.key)}>
                {type.label}
              </button>
              <p className="skills-type__stats">
                <span>{t("scorer.skills.used", { count: count.used })}</span>
                <span>{t("scorer.skills.leftCount", { count: count.left })}</span>
                <span>{t("scorer.skills.best", { score: count.best ?? t("scorer.skills.noBest") })}</span>
              </p>
            </li>
          );
        })}
      </ul>
      <p className="skills-pick__total">{t("scorer.skills.total", { score: skillsTotal(counts) })}</p>
    </div>
  );
}
