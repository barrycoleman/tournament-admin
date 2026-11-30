import { useTranslation } from "react-i18next";
import type { LiveDraftState, ScoringAlliance } from "@tournament-admin/shared";
import type { ScorerView } from "./useTeamworkData";

export interface CheckTeamsProps {
  alliances: ScoringAlliance[];
  /** The match's drafts, shared with the scoring screen so its queue carries on. */
  live: LiveDraftState;
  /** A cooperative game scores one shared sheet, so there is no red/blue view. */
  cooperative: boolean;
  view: ScorerView;
  onView: (view: ScorerView) => void;
  onContinue: () => void;
}

const VIEWS: { view: ScorerView; key: string }[] = [
  { view: "both", key: "scorer.viewBoth" },
  { view: "red", key: "scorer.viewRed" },
  { view: "blue", key: "scorer.viewBlue" },
];

/**
 * Check teams (scorer app spec §3.3): each alliance's teams with a No-show
 * toggle that saves into the draft at once, the Both / Red only / Blue only
 * view choice, and "Teams are correct → Score".
 */
export function CheckTeams({ alliances, live, cooperative, view, onView, onContinue }: CheckTeamsProps) {
  const { t } = useTranslation();
  const noShow = (teamId: number) =>
    live.draft?.alliances.some((alliance) => alliance.teams.some((team) => team.team_id === teamId && team.no_show)) ?? false;
  const ordered = [...alliances].sort((a, b) => a.alliance_id - b.alliance_id);

  return (
    <div className="check-teams" data-testid="check-teams">
      <h3 className="check-teams__title">{t("scorer.checkTeams")}</h3>
      {live.offline && live.pending > 0 && (
        <p className="alert alert-warning" role="status">
          {t("scoring.offline")}
        </p>
      )}
      <div className="check-teams__alliances">
        {ordered.map((alliance) => (
          <section
            key={alliance.alliance_id}
            className={`check-teams__alliance check-teams__alliance--${alliance.station}`}
            aria-label={t(`scoring.station.${alliance.station}`, { defaultValue: alliance.station })}
          >
            <h4>{t(`scoring.station.${alliance.station}`, { defaultValue: alliance.station })}</h4>
            <ul className="check-teams__teams">
              {alliance.teams.map((team) => {
                const on = noShow(team.id);
                return (
                  <li key={team.id} role="group" aria-label={`${team.number} ${team.name}`} className="check-teams__team">
                    <span className="check-teams__number">{team.number}</span>
                    <span className="check-teams__name">{team.name}</span>
                    <button
                      type="button"
                      className={on ? "scorer-button check-teams__no-show is-on" : "scorer-button check-teams__no-show"}
                      aria-pressed={on}
                      disabled={!live.draft}
                      onClick={() => live.setTeamFlag(alliance.alliance_id, team.id, "no_show", !on)}
                    >
                      {t("scorer.noShow")}
                    </button>
                  </li>
                );
              })}
            </ul>
          </section>
        ))}
      </div>
      {!cooperative && (
        <div className="check-teams__view" role="group" aria-label={t("scorer.viewLabel")}>
          <span className="check-teams__view-label">{t("scorer.viewLabel")}</span>
          {VIEWS.map((choice) => (
            <button
              key={choice.view}
              type="button"
              className="scorer-button"
              aria-pressed={view === choice.view}
              onClick={() => onView(choice.view)}
            >
              {t(choice.key)}
            </button>
          ))}
        </div>
      )}
      <button type="button" className="scorer-button scorer-button--primary check-teams__go" onClick={onContinue}>
        {t("scorer.teamsCorrect")}
      </button>
    </div>
  );
}
