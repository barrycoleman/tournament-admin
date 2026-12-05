import { Link } from "react-router-dom";
import { useTranslation } from "react-i18next";
import { useInspections } from "./useInspections";

/** The Today tab's Inspection card: how many checked-in teams have passed, the
 * other counts, and a link to inspecting (or, with inspection off, to Event setup). */
export function InspectionCard({ sessionId }: { sessionId: number }) {
  const { t } = useTranslation();
  const list = useInspections(sessionId);
  const totals = list.data?.totals;

  return (
    <section className="panel" aria-labelledby="today-inspection">
      <h2 id="today-inspection">{t("sessions.today.inspection.heading")}</h2>
      {list.isError && (
        <p className="alert alert-danger" role="alert">
          {t("errors.generic")}
        </p>
      )}
      {!list.data && !list.isError && <p>{t("sessions.loading")}</p>}
      {list.data && !list.data.enabled && (
        <>
          <p className="field__hint">{t("sessions.today.inspection.off")}</p>
          <p>
            <Link to="/events/setup" className="btn">
              {t("sessions.today.inspection.offAction")}
            </Link>
          </p>
        </>
      )}
      {list.data?.enabled && totals && (
        <>
          <p>{t("sessions.today.inspection.passed", { passed: totals.passed, checkedIn: totals.checked_in })}</p>
          <progress max={totals.checked_in} value={totals.passed} aria-label={t("sessions.today.inspection.heading")} />
          <p className="field__hint">
            {t("sessions.today.inspection.breakdown", {
              partial: totals.partial,
              notStarted: totals.not_started,
              fieldFail: totals.field_fail,
            })}
          </p>
          <p>
            <Link to={`/sessions/${sessionId}/inspection`} className="btn">
              {t("sessions.today.inspection.action")}
            </Link>
          </p>
        </>
      )}
    </section>
  );
}
