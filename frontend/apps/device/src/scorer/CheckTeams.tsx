import { useState, type FormEvent } from "react";
import { useTranslation } from "react-i18next";
import { InspectionBadge, ViolationMarker, markerAriaLabel, markerCount, type TeamTotals, type InspectionStatus, type LiveDraftState, type ScoringAlliance, type ScoringTeam } from "@tournament-admin/shared";
import { violationsLabel } from "./violationsLabel";
import { Unreachable } from "../deviceApi";
import { useScorerT, type ScorerView } from "./useTeamworkData";

export interface CheckTeamsProps {
  alliances: ScoringAlliance[];
  /** The match's drafts, shared with the scoring screen so its queue carries on. */
  live: LiveDraftState;
  /** A cooperative game scores one shared sheet, so there is no red/blue view. */
  cooperative: boolean;
  view: ScorerView;
  onView: (view: ScorerView) => void;
  onContinue: () => void;
  /** Each checked-in team's inspection status; null with inspection off. */
  inspection: Map<number, InspectionStatus> | null;
  onFieldFail: (teamId: number, reason: string) => Promise<void>;
  onClearFieldFail: (teamId: number) => Promise<void>;
  /** Each team's violation totals; a marker shows beside a team with any. */
  totals?: Map<number, TeamTotals>;
  /** Opens the match's violations view, with a team selected when given. */
  onViolations?: (teamId?: number) => void;
  /** The just-submitted match's "Violations for Q1" link, while it lasts. */
  recentViolations?: { matchLabel: string; onOpen: () => void } | null;
}

const VIEWS: { view: ScorerView; key: string }[] = [
  { view: "both", key: "scorer.viewBoth" },
  { view: "red", key: "scorer.viewRed" },
  { view: "blue", key: "scorer.viewBlue" },
];

/**
 * Check teams (scorer app spec §3.3): each alliance's teams with a No-show
 * toggle that saves into the draft at once, the Both / Red only / Blue only
 * view choice, and "Teams are correct → Score". With inspection on, a team
 * that hasn't passed shows its status; a passed team can be marked field
 * fail (with a reason) and a field-fail team cleared (robot inspections spec).
 */
export function CheckTeams({
  alliances,
  live,
  cooperative,
  view,
  onView,
  onContinue,
  inspection,
  onFieldFail,
  onClearFieldFail,
  totals,
  onViolations,
  recentViolations = null,
}: CheckTeamsProps) {
  const { t } = useTranslation();
  const sharedT = useScorerT();
  const [failing, setFailing] = useState<ScoringTeam | null>(null);
  const [clearing, setClearing] = useState<number | null>(null);
  const [clearError, setClearError] = useState<string | null>(null);
  const refusal = (error: unknown) =>
    error instanceof Unreachable ? t("scoring.offline") : (error as { detail?: string | null } | null)?.detail || t("scoring.error");
  const clear = async (teamId: number) => {
    setClearing(teamId);
    setClearError(null);
    try {
      await onClearFieldFail(teamId);
    } catch (error) {
      setClearError(refusal(error));
    } finally {
      setClearing(null);
    }
  };
  const noShow = (teamId: number) =>
    live.draft?.alliances.some((alliance) => alliance.teams.some((team) => team.team_id === teamId && team.no_show)) ?? false;
  const marked = (teamId: number) => {
    const row = totals?.get(teamId);
    return row !== undefined && (row.yellow_cards > 0 || markerCount(row) > 0);
  };
  const ordered = [...alliances].sort((a, b) => a.alliance_id - b.alliance_id);

  return (
    <div className="check-teams" data-testid="check-teams">
      <h3 className="check-teams__title">{t("scorer.checkTeams")}</h3>
      {live.offline && live.pending > 0 && (
        <p className="alert alert-warning" role="status">
          {t("scoring.offline")}
        </p>
      )}
      {clearError && (
        <p className="alert alert-danger" role="alert">
          {clearError}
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
                // A team missing from the list (not checked in yet) hasn't been inspected.
                const status = inspection ? (inspection.get(team.id) ?? "not_started") : null;
                return (
                  <li key={team.id} role="group" aria-label={`${team.number} ${team.name}`} className="check-teams__team">
                    <span className="check-teams__number">{team.number}</span>
                    <span className="check-teams__name">
                      <span className="check-teams__name-text">{team.name}</span>
                      {marked(team.id) && onViolations && (
                        <button
                          type="button"
                          className="check-teams__marker"
                          aria-label={`${violationsLabel(t, [totals?.get(team.id)])}: ${markerAriaLabel(totals!.get(team.id)!, sharedT)}`}
                          onClick={() => onViolations(team.id)}
                        >
                          <ViolationMarker summary={totals!.get(team.id)!} t={sharedT} showCount />
                        </button>
                      )}
                    </span>
                    <span className="check-teams__actions">
                    {status && status !== "passed" && <InspectionBadge status={status} t={sharedT} />}
                    {status === "passed" && (
                      <button type="button" className="scorer-button check-teams__field-fail" onClick={() => setFailing(team)}>
                        {t("scorer.fieldFail")}
                      </button>
                    )}
                    {status === "field_fail" && (
                      <button
                        type="button"
                        className="scorer-button check-teams__field-fail"
                        disabled={clearing === team.id}
                        onClick={() => void clear(team.id)}
                      >
                        {t("scorer.clearFieldFail")}
                      </button>
                    )}
                    <button
                      type="button"
                      className={on ? "scorer-button check-teams__no-show is-on" : "scorer-button check-teams__no-show"}
                      aria-pressed={on}
                      disabled={!live.draft}
                      onClick={() => live.setTeamFlag(alliance.alliance_id, team.id, "no_show", !on)}
                    >
                      {t("scorer.noShow")}
                    </button>
                    </span>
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
      {onViolations && (
        <div className="check-teams__violations">
          <button type="button" className="scorer-button" onClick={() => onViolations()}>
            {t("scorer.violations")}
          </button>
          {recentViolations && (
            <button type="button" className="scorer-button scorer-recent-violations" onClick={recentViolations.onOpen}>
              {t("violations.workspace.savedLink", { match: recentViolations.matchLabel })}
            </button>
          )}
        </div>
      )}
      <button type="button" className="scorer-button scorer-button--primary check-teams__go" onClick={onContinue}>
        {t("scorer.teamsCorrect")}
      </button>
      {failing && (
        <FieldFailDialog
          team={failing}
          refusal={refusal}
          onConfirm={(reason) => onFieldFail(failing.id, reason)}
          onClose={() => setFailing(null)}
        />
      )}
    </div>
  );
}

/** Asks for the field fail's reason, which is required; a refusal keeps it open with the server's reason. */
function FieldFailDialog({
  team,
  refusal,
  onConfirm,
  onClose,
}: {
  team: ScoringTeam;
  refusal: (error: unknown) => string;
  onConfirm: (reason: string) => Promise<void>;
  onClose: () => void;
}) {
  const { t } = useTranslation();
  const [reason, setReason] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const trimmed = reason.trim();
  const submit = async (event: FormEvent) => {
    event.preventDefault();
    if (!trimmed || busy) return;
    setBusy(true);
    setError(null);
    try {
      await onConfirm(trimmed);
      onClose();
    } catch (failure) {
      setError(refusal(failure));
      setBusy(false);
    }
  };
  return (
    <div className="field-fail-overlay">
      <form
        className="field-fail-dialog"
        role="dialog"
        aria-modal="true"
        aria-labelledby="field-fail-title"
        onSubmit={(event) => void submit(event)}
        onKeyDown={(event) => {
          if (event.key === "Escape") onClose();
        }}
      >
        <h3 id="field-fail-title">{`${t("scorer.fieldFail")}: ${team.number} ${team.name}`}</h3>
        <label className="field-fail-dialog__reason">
          {t("scorer.fieldFailReason")}
          <input type="text" value={reason} required maxLength={200} autoFocus onChange={(event) => setReason(event.target.value)} />
        </label>
        {error && (
          <p className="alert alert-danger" role="alert">
            {error}
          </p>
        )}
        <div className="form-actions">
          <button type="button" className="btn btn-large" onClick={onClose}>
            {t("inspection.back")}
          </button>
          <button type="submit" className="btn btn-danger btn-large" disabled={!trimmed || busy}>
            {t("scorer.fieldFailConfirm")}
          </button>
        </div>
      </form>
    </div>
  );
}
