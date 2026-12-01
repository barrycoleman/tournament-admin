import { useTranslation } from "react-i18next";

/**
 * "Changes not saved yet — leave anyway?" before leaving a match whose draft
 * still has changes this tablet hasn't sent (offline or still sending).
 */
export function LeaveConfirm({ onStay, onLeave }: { onStay: () => void; onLeave: () => void }) {
  const { t } = useTranslation();
  return (
    <div className="alert alert-warning scorer-leave" role="alertdialog" aria-label={t("scorer.leaveUnsaved")}>
      <p>{t("scorer.leaveUnsaved")}</p>
      <div className="form-actions">
        <button type="button" className="btn btn-primary" onClick={onStay}>
          {t("scorer.stay")}
        </button>
        <button type="button" className="btn" onClick={onLeave}>
          {t("scorer.leaveAnyway")}
        </button>
      </div>
    </div>
  );
}
