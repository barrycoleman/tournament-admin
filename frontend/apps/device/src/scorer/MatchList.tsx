import { useState } from "react";
import { useTranslation } from "react-i18next";
import { ViolationMarker, type TeamTotals } from "@tournament-admin/shared";
import { violationsLabel } from "./violationsLabel";
import type { Team } from "../display/api";
import { isFinished, nextMatch, scheduleOrder, viewedByOther, type MatchStatus } from "./nextMatch";
import { useScorerT, type ScorerMatch } from "./useTeamworkData";

export interface MatchListProps {
  matches: ScorerMatch[];
  status: Map<number, MatchStatus>;
  /** The bound teamwork field, or null when the tablet moves around. */
  fieldId: number | null;
  fieldNames: Map<number, string>;
  teamsById: Map<number, Team>;
  myDeviceId: number;
  onOpen: (match: ScorerMatch) => void;
  /** Each team's violation totals, for the markers; absent while loading. */
  totals?: Map<number, TeamTotals>;
  /** Opens the match's violations view. */
  onViolations?: (match: ScorerMatch) => void;
}

type RowState = "done" | "beingScored" | "started" | "notStarted";

function rowState(match: ScorerMatch, status: MatchStatus | undefined, myDeviceId: number): RowState {
  if (match.status === "completed") return "done";
  if (viewedByOther(status, myDeviceId)) return "beingScored";
  if (status?.has_draft) return "started";
  return "notStarted";
}

/**
 * The teamwork match list (scorer app spec §3.2). With a field: that field's
 * matches, the next one highlighted, and "Other fields…" for the rest. Without
 * one: every match not done, with its field, and "Show done" for the rest.
 * Matches marked not played are never listed.
 */
export function MatchList({ matches, status, fieldId, fieldNames, teamsById, myDeviceId, onOpen, totals, onViolations }: MatchListProps) {
  const { t } = useTranslation();
  const sharedT = useScorerT();
  const [showOthers, setShowOthers] = useState(false);
  const [showDone, setShowDone] = useState(false);
  const listed = matches.filter((match) => match.status !== "not_played").sort(scheduleOrder);
  const next = nextMatch(listed, status, fieldId, myDeviceId);

  const renderRow = (match: ScorerMatch, withField: boolean) => {
    const state = rowState(match, status.get(match.id), myDeviceId);
    const isNext = match.id === next;
    const side = (station: string) => match.alliances.find((alliance) => alliance.station === station)?.team_ids ?? [];
    // Each team number with its marker right after it, so a marker names its team.
    const sideTeams = (ids: number[]) =>
      ids.map((id, index) => {
        const row = totals?.get(id);
        return (
          <span key={id} className="match-row__team">
            {index > 0 ? " " : null}
            <span className="match-row__number">{teamsById.get(id)?.number ?? String(id)}</span>
            {row ? <ViolationMarker summary={row} t={sharedT} showCount /> : null}
          </span>
        );
      });
    return (
      <li key={match.id} className="match-list__item">
        <button
          type="button"
          className={`match-row match-row--${state}${isNext ? " match-row--next" : ""}`}
          data-testid={`match-row-${match.label}`}
          aria-current={isNext ? "true" : undefined}
          onClick={() => onOpen(match)}
        >
          <span className="match-row__label">{match.label}</span>
          <span className="match-row__teams">
            <span className="match-row__side match-row__side--red">{sideTeams(side("red"))}</span>
            <span className="match-row__side match-row__side--blue">{sideTeams(side("blue"))}</span>
          </span>
          {withField && (
            <span className="match-row__field">
              {match.field_id !== null ? fieldNames.get(match.field_id) ?? "" : t("scorer.noField")}
            </span>
          )}
          <span className="match-row__status">
            {isNext && <span className="match-row__next">{t("scorer.next")}</span>}
            {t(`scorer.${state}`)}
          </span>
        </button>
        {onViolations && (
          <button
            type="button"
            className="scorer-button match-row__violations"
            aria-label={violationsLabel(t, match.alliances.flatMap((alliance) => alliance.team_ids).map((id) => totals?.get(id)))}
            onClick={() => onViolations(match)}
          >
            {t("scorer.violations")}
          </button>
        )}
      </li>
    );
  };

  if (listed.length === 0) return <p className="scorer-waiting">{t("scorer.noMatches")}</p>;

  if (fieldId !== null) {
    const own = listed.filter((match) => match.field_id === fieldId);
    const others = listed.filter((match) => match.field_id !== fieldId);
    return (
      <div className="match-list">
        <ul className="match-list__rows">{own.map((match) => renderRow(match, false))}</ul>
        {others.length > 0 && (
          <>
            <button type="button" className="scorer-button scorer-button--quiet" aria-expanded={showOthers} onClick={() => setShowOthers((s) => !s)}>
              {t("scorer.otherFields")}
            </button>
            {showOthers && <ul className="match-list__rows">{others.map((match) => renderRow(match, true))}</ul>}
          </>
        )}
      </div>
    );
  }

  const shown = showDone ? listed : listed.filter((match) => !isFinished(match));
  return (
    <div className="match-list">
      <label className="match-list__toggle">
        <input type="checkbox" checked={showDone} onChange={(event) => setShowDone(event.target.checked)} /> {t("scorer.showDone")}
      </label>
      <ul className="match-list__rows">{shown.map((match) => renderRow(match, true))}</ul>
    </div>
  );
}
