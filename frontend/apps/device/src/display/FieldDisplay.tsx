import { useTranslation } from "react-i18next";
import { currentMatchForField, statusByTeam, useServerNow } from "@tournament-admin/shared";
import { useFields, useInspections, useMatchFormat, useMatches, useRanks, useTeamsById, useViolationSummaries } from "./api";
import { InMatchView } from "./components/InMatchView";
import { BottomBar, MatchFrame } from "./components/MatchFrame";
import { ScreenNotice, WaitingForData } from "./components/ScreenFrame";
import { StartCountdown } from "./components/StartCountdown";
import { TeamBand } from "./components/TeamBand";
import { sideGroups } from "./logic/sides";
import { matchTitle } from "./matchTitle";

/** A field's own monitor: its next match in numbers big enough for the
 * referees' robot check, then the count-in and clock, then the next match
 * once the score is saved. */
export function FieldDisplay({ sessionId, fieldId }: { sessionId: number; fieldId: number }) {
  const { t } = useTranslation();
  const now = useServerNow();
  const matches = useMatches(sessionId);
  const fields = useFields(sessionId);
  const teams = useTeamsById();
  const format = useMatchFormat();
  const current = matches.data ? currentMatchForField(matches.data, fieldId) : undefined;
  // Ranks only decide the sides of a score-chase run; they are never shown here.
  const ranks = useRanks(sessionId, current?.division_id ?? null);
  // Not waited for: the bands show without the marks until the statuses load.
  const inspection = statusByTeam(useInspections(sessionId).data);
  // The current match's teams; the marker needs only their totals.
  const violationTotals = useViolationSummaries(current ? current.alliances.flatMap((a) => a.team_ids) : []);
  const violations = new Map((violationTotals.data ?? []).map((row) => [row.team_id, row]));
  const fieldName = fields.data?.find((f) => f.id === fieldId)?.name ?? "";
  if (!matches.data || !teams || !format.data) return <WaitingForData title={fieldName} />;
  const match = currentMatchForField(matches.data, fieldId);
  if (!match) return <ScreenNotice title={fieldName} text={t("display.fieldDone")} />;
  if (match.phase !== "not_started") return <InMatchView match={match} sessionId={sessionId} now={now} violations={violations} />;
  return (
    <MatchFrame
      className="field-next"
      bottom={<BottomBar title={matchTitle(t, match)} field={fieldName} end={<StartCountdown scheduledTime={match.scheduled_time} now={now} />} />}
    >
      {sideGroups(match, ranks).map((group) => (
        <TeamBand key={group.side} side={group.side} teamIds={group.teamIds} teams={teams} orientation="fill" inspection={inspection} violations={violations} />
      ))}
    </MatchFrame>
  );
}
