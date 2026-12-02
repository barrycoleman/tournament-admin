import type { ScoresheetField, ScoresheetTranslate, ScoresheetValue, ScoresheetValues } from "../scoresheet";
import { winnerOptionLabel } from "./optionLabels";
import { formatTimeLeft } from "./timeLeft";

export interface ScoreReviewTeam {
  number: string;
  noShow: boolean;
  dq: boolean;
}

export interface ScoreReviewSheet {
  title: string;
  /** The alliance's station ("red", "blue"), for its colour; absent for a skills run. */
  station?: string;
  teams: ScoreReviewTeam[];
  values: ScoresheetValues;
  total: number;
}

export interface ScoreReviewProps {
  t: ScoresheetTranslate;
  schema: ScoresheetField[];
  sheets: ScoreReviewSheet[];
  /** Match-scope items, listed once under "Match" before the sides (none: no strip). */
  matchFields?: ScoresheetField[];
  /** Their values as entered; a missing one shows its default. */
  matchValues?: ScoresheetValues;
  /** Whole seconds left when the clock was stopped early; null when it ran out. */
  secondsLeft: number | null;
  /** Name of the autonomous winner field, whose "tie" shows translated. */
  winnerField?: string | null;
}

export function shownValue(
  field: ScoresheetField,
  value: ScoresheetValue,
  t: ScoresheetTranslate,
  winnerField?: string | null
): string {
  if (winnerField && field.name === winnerField && value === "tie") return winnerOptionLabel(t, winnerField)(field, value);
  if (field.widget === "toggle" || field.data_type === "boolean") return t(value === true ? "scoring.yes" : "scoring.no");
  // A winner-style choice names a side: use the app's translated station label (a tie stays as the game words it).
  if (field.data_type === "enum" && (value === "red" || value === "blue")) return t(`scoring.station.${value}`, { defaultValue: value });
  return String(value);
}

/**
 * A read-only score sheet for the teams to check before Submit: the
 * match items once, then per sheet the team numbers, every scoresheet item with
 * its value as entered (defaults included), each team's No-show/DQ mark and
 * the total.
 */
export function ScoreReview({ t, schema, sheets, secondsLeft, matchFields = [], matchValues = {}, winnerField }: ScoreReviewProps) {
  return (
    <div className="score-review">
      {matchFields.length > 0 && (
        <section className="panel score-review__match" role="region" aria-label={t("scoring.matchStrip")}>
          <h2>{t("scoring.matchStrip")}</h2>
          <dl className="score-review__items">
            {matchFields.map((field) => (
              <div key={field.name} className="score-review__item">
                <dt>{field.label}</dt>
                <dd>{shownValue(field, matchValues[field.name] ?? field.default, t, winnerField)}</dd>
              </div>
            ))}
          </dl>
        </section>
      )}
      <div className="score-review__sheets">
        {sheets.map((sheet) => (
          <section
            key={`${sheet.station ?? ""}:${sheet.title}`}
            className={sheet.station ? `panel score-review__sheet score-review__sheet--${sheet.station}` : "panel score-review__sheet"}
            role="region"
            aria-label={sheet.title}
          >
            <h2>{sheet.title}</h2>
            <p className="score-review__teams">
              {sheet.teams.map((team) => (
                <span key={team.number} className="score-review__team">
                  {team.number}
                </span>
              ))}
            </p>
            <dl className="score-review__items">
              {schema.map((field) => (
                <div key={field.name} className="score-review__item">
                  <dt>{field.label}</dt>
                  <dd>{shownValue(field, sheet.values[field.name] ?? field.default, t)}</dd>
                </div>
              ))}
            </dl>
            {sheet.teams.some((team) => team.noShow || team.dq) && (
              <ul className="list-plain score-review__marks">
                {sheet.teams.flatMap((team) => [
                  ...(team.noShow ? [<li key={`${team.number}:no_show`}>{t("scoring.noShow", { team: team.number })}</li>] : []),
                  ...(team.dq ? [<li key={`${team.number}:dq`}>{t("scoring.dq", { team: team.number })}</li>] : []),
                ])}
              </ul>
            )}
            <p className="score-review__total">{t("scoring.total", { score: sheet.total })}</p>
          </section>
        ))}
      </div>
      {secondsLeft !== null && (
        <p className="score-review__stopped">{t("scoring.stoppedEarly", { time: formatTimeLeft(secondsLeft) })}</p>
      )}
    </div>
  );
}
