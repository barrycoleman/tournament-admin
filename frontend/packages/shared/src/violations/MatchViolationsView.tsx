import type { ScoresheetTranslate } from "../scoresheet";
import type { MatchViolationsSummary } from "./types";
import { ViolationMarker } from "./ViolationMarker";

interface Props {
  matchLabel: string;
  fieldName: string;
  data: MatchViolationsSummary;
  /** Team id to its number, for the row heading. */
  teamLabels: Record<number, string>;
  /** Alliance id to its heading (for example RED), shown above that alliance's rows. */
  allianceLabels?: Record<number, string>;
  canRecord: boolean;
  onOpenTeam: (teamId: number) => void;
  onClose: () => void;
  t: ScoresheetTranslate;
}

export function MatchViolationsView({ matchLabel, fieldName, data, teamLabels, allianceLabels, canRecord, onOpenTeam, onClose, t }: Props) {
  const alliances = [...new Set(data.teams.map((row) => row.alliance_id))];
  return (
    <section className="violations-match">
      <header className="violations-match__header">
        <h2>{t("violations.match.title", { match: matchLabel, field: fieldName })}</h2>
        <button type="button" className="violations-btn" onClick={onClose}>
          {t("violations.close")}
        </button>
      </header>
      {alliances.map((allianceId) => (
        <ul key={allianceId} className="violations-match__alliance" aria-label={allianceLabels?.[allianceId]}>
          {allianceLabels?.[allianceId] ? <li className="violations-match__alliance-label">{allianceLabels[allianceId]}</li> : null}
          {data.teams
            .filter((row) => row.alliance_id === allianceId)
            .map(({ team_id, summary }) => {
              const label = teamLabels[team_id] ?? String(team_id);
              const note = summary.latest_note;
              return (
                <li key={team_id} className="violations-match__row">
                  <span className="violations-match__number">{label}</span>
                  <ViolationMarker
                    summary={{
                      yellow_cards: summary.yellow_cards,
                      majors: summary.majors.reduce((sum, m) => sum + m.count, 0),
                      current_minors: summary.minors.reduce((sum, m) => sum + m.count, 0),
                    }}
                    t={t}
                  />
                  <span className="violations-match__counts">
                    {summary.minors.map((m) => (
                      <span key={`mi${m.type_id}`} className="violations-chip">
                        {t("violations.match.minor", { label: m.label, count: m.count, threshold: m.threshold })}
                      </span>
                    ))}
                    {summary.majors.map((m) => (
                      <span key={`ma${m.type_id}`} className="violations-chip violations-chip--major">
                        {t("violations.match.major", { label: m.label, count: m.count })}
                      </span>
                    ))}
                  </span>
                  {note ? (
                    <span className="violations-match__note">
                      <span>{note.text}</span>{" "}
                      {summary.note_count > 0 ? (
                        <span className="violations-match__note-count">
                          {summary.note_count === 1
                            ? t("violations.match.noteCount.one")
                            : t("violations.match.noteCount.many", { n: summary.note_count })}
                        </span>
                      ) : null}
                    </span>
                  ) : null}
                  {canRecord ? (
                    <button
                      type="button"
                      className="violations-btn violations-btn--add"
                      aria-label={t("violations.match.record", { team: label })}
                      onClick={() => onOpenTeam(team_id)}
                    >
                      +
                    </button>
                  ) : (
                    <button
                      type="button"
                      className="violations-btn violations-btn--open"
                      aria-label={t("violations.sheet.history")}
                      onClick={() => onOpenTeam(team_id)}
                    >
                      &rsaquo;
                    </button>
                  )}
                </li>
              );
            })}
        </ul>
      ))}
    </section>
  );
}
