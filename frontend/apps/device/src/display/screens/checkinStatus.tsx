import { useTranslation } from "react-i18next";
import { statusByTeam } from "@tournament-admin/shared";
import { useDivisionFilter, useInspections, useParticipants, useSessions, useTeamsById } from "../api";
import { ScreenFrame, ScreenNotice, WaitingForData } from "../components/ScreenFrame";
import { ScrollingList } from "../components/ScrollingList";
import { checkinSummary, type CheckinRow } from "../logic/checkin";
import type { ScreenModule, ScreenProps } from "../screenTypes";

/** More than this many teams and the grid goes to four columns. */
const FOUR_COLUMNS_ABOVE = 30;

type TileState = "out" | "in" | "passed" | "partial" | "field_fail";
type IconName = TileState | "total";

/** The shape each mark draws: no two share one, so none relies on colour alone. */
const SHAPES: Record<IconName, string> = {
  out: "ring-dashed",
  in: "dot",
  total: "circle-tick",
  passed: "shield-tick",
  partial: "half",
  field_fail: "circle-cross",
};

/**
 * Each state has its own shape, not only a colour (TV readability §9):
 * dashed ring: not checked in; solid white dot: checked in (not inspected yet);
 * circle with a tick: the checked-in total; green shield with a tick: passed
 * inspection; amber half-filled circle: partial; red circle with a cross: field fail.
 */
function Icon({ name }: { name: IconName }) {
  return (
    <svg className={`checkin-icon checkin-icon--${name}`} viewBox="0 0 24 24" aria-hidden="true" data-shape={SHAPES[name]}>
      {name === "out" && <circle cx="12" cy="12" r="9" fill="none" stroke="currentColor" strokeWidth="2" strokeDasharray="3 3" />}
      {name === "in" && <circle cx="12" cy="12" r="10" fill="currentColor" />}
      {name === "total" && (
        <>
          <circle cx="12" cy="12" r="10" fill="currentColor" />
          <path d="M7 12.5l3.2 3.2L17 9" fill="none" className="checkin-icon__tick" strokeWidth="2.6" strokeLinecap="round" strokeLinejoin="round" />
        </>
      )}
      {name === "passed" && (
        <>
          <path d="M12 1.5l9 3.4v6.4c0 5.6-3.8 10.2-9 11.7-5.2-1.5-9-6.1-9-11.7V4.9z" fill="currentColor" />
          <path d="M7.6 12.2l3 3L16.6 9" fill="none" className="checkin-icon__tick" strokeWidth="2.6" strokeLinecap="round" strokeLinejoin="round" />
        </>
      )}
      {name === "partial" && (
        <>
          <circle cx="12" cy="12" r="9" fill="none" stroke="currentColor" strokeWidth="2.4" />
          <path d="M12 3a9 9 0 0 0 0 18z" fill="currentColor" />
        </>
      )}
      {name === "field_fail" && (
        <>
          <circle cx="12" cy="12" r="10" fill="currentColor" />
          <path d="M8.5 8.5l7 7M15.5 8.5l-7 7" fill="none" className="checkin-icon__tick" strokeWidth="2.6" strokeLinecap="round" />
        </>
      )}
    </svg>
  );
}

function tileState({ checkedIn, inspection }: CheckinRow): TileState {
  if (!checkedIn) return "out";
  if (inspection === "passed" || inspection === "partial" || inspection === "field_fail") return inspection;
  return "in";
}

function Total({ testId, icon, count, of, label }: { testId: string; icon: IconName; count: number; of: number; label: string }) {
  return (
    <div className={`checkin-total checkin-total--${icon}`} data-testid={testId}>
      <Icon name={icon} />
      <div>
        <div className="checkin-total__count">{count} <small>/ {of}</small></div>
        <div className="checkin-total__label">{label}</div>
      </div>
    </div>
  );
}

function CheckinStatusScreen({ context, onDone, fitSeconds }: ScreenProps) {
  const { t } = useTranslation();
  const participants = useParticipants(context.sessionId);
  const teams = useTeamsById();
  const sessions = useSessions();
  // Not waited for: the screen shows check-in only until the statuses load.
  const inspection = statusByTeam(useInspections(context.sessionId).data);
  const keep = useDivisionFilter(context.divisionId);
  const title = t(inspection ? "display.checkin.titleInspection" : "display.checkin.title");
  if (!participants.data || !teams || !sessions.data) return <WaitingForData title={title} onDone={onDone} fitSeconds={fitSeconds} />;
  const summary = checkinSummary(participants.data, teams, keep, inspection);
  if (summary.rows.length === 0) return <ScreenNotice title={title} text={t("display.checkin.none")} onDone={onDone} fitSeconds={fitSeconds} />;
  const sessionLabel = sessions.data.find((s) => s.id === context.sessionId)?.label ?? "";
  return (
    <ScreenFrame title={title} context={sessionLabel} className={`checkin ${context.fieldSetId === null ? "checkin--pit" : "checkin--audience"}`}>
      <div className="checkin-totals">
        <Total testId="total-in" icon="total" count={summary.checkedIn} of={summary.total} label={t("display.checkin.checkedIn")} />
        {inspection ? (
          <>
            <Total testId="total-inspected" icon="passed" count={summary.inspected} of={summary.checkedIn} label={t("display.checkin.inspected")} />
            <Total testId="total-partial" icon="partial" count={summary.partial} of={summary.checkedIn} label={t("display.checkin.partial")} />
            <Total testId="total-not-started" icon="in" count={summary.notStarted} of={summary.checkedIn} label={t("display.checkin.notStarted")} />
            {summary.fieldFail > 0 && (
              <Total testId="total-field-fail" icon="field_fail" count={summary.fieldFail} of={summary.checkedIn} label={t("display.checkin.fieldFail")} />
            )}
          </>
        ) : (
          <Total testId="total-out" icon="out" count={summary.total - summary.checkedIn} of={summary.total} label={t("display.checkin.notCheckedIn")} />
        )}
      </div>
      <ScrollingList onDone={onDone} fitSeconds={fitSeconds}>
        <div className={`checkin-grid${summary.total > FOUR_COLUMNS_ABOVE ? " checkin-grid--four" : ""}`}>
          {summary.rows.map((row) => {
            const state = tileState(row);
            return (
              <div key={row.team.id} className="checkin-tile" data-testid={`checkin-${row.team.id}`} data-state={state}>
                <Icon name={state} />
                <span className="checkin-tile__number">{row.team.number}</span>
                <span className="checkin-tile__name">{row.team.name}</span>
              </div>
            );
          })}
        </div>
      </ScrollingList>
    </ScreenFrame>
  );
}

export const checkinStatusScreen: ScreenModule = { key: "checkin_status", scrolls: true, Component: CheckinStatusScreen };
