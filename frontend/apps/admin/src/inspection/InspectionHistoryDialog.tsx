import { useId } from "react";
import { useTranslation } from "react-i18next";
import { Modal } from "../components/Modal";
import { formatMatchTime } from "../matchTime";
import { useInspection } from "./useInspections";

const ACTIONS = new Set(["partial", "complete", "cancel", "field_fail", "clear_field_fail"]);

/** Every change to one team's inspection, newest first: time, action, who and the reason. */
export function InspectionHistoryDialog({
  sessionId,
  teamId,
  teamLabel,
  timeZone,
  onClose,
}: {
  sessionId: number;
  teamId: number;
  /** "<number> <name>", for the heading. */
  teamLabel: string;
  /** The session's time zone; times show in it, never the browser's. */
  timeZone: string | null;
  onClose: () => void;
}) {
  const { t, i18n } = useTranslation();
  const headingId = useId();
  const detail = useInspection(sessionId, teamId);
  const history = detail.data?.history;

  return (
    <Modal labelledBy={headingId} onCancel={onClose}>
      <h2 id={headingId}>{t("inspection.history.heading", { team: teamLabel })}</h2>
      {detail.isError && (
        <p className="alert alert-danger" role="alert">
          {t("errors.generic")}
        </p>
      )}
      {!history && !detail.isError && <p>{t("sessions.loading")}</p>}
      {history && history.length === 0 && <p className="field__hint">{t("inspection.history.empty")}</p>}
      {history && history.length > 0 && (
        <div className="table-wrap">
          <table className="table inspection-history">
            <thead>
              <tr>
                <th scope="col">{t("inspection.history.time")}</th>
                <th scope="col">{t("inspection.history.action")}</th>
                <th scope="col">{t("inspection.history.actor")}</th>
                <th scope="col">{t("inspection.history.reason")}</th>
              </tr>
            </thead>
            <tbody>
              {history.map((change, index) => (
                <tr key={`${change.at}-${index}`}>
                  <td>{formatMatchTime(change.at, timeZone, false, i18n.language)}</td>
                  <td>{ACTIONS.has(change.action) ? t(`inspection.history.actions.${change.action}`) : change.action}</td>
                  <td>{change.actor}</td>
                  <td>{change.reason ?? ""}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
      <div className="dialog__actions">
        <button type="button" className="btn" data-autofocus onClick={onClose}>
          {t("inspection.history.close")}
        </button>
      </div>
    </Modal>
  );
}
