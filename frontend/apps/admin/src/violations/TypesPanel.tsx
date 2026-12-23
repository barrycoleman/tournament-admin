import { useId, useState } from "react";
import { useTranslation } from "react-i18next";
import type { ViolationType } from "@tournament-admin/shared";
import { apiErrorMessage } from "../apiErrorMessage";
import type { useViolationsAdmin } from "./useViolationsAdmin";

type PatchMutation = ReturnType<typeof useViolationsAdmin>["patchType"];

/** /violations Types tab: rename and threshold in one edit row, Archive, and the archived types to restore. */
export function TypesPanel({ active, archived, patch }: { active: ViolationType[]; archived: ViolationType[]; patch: PatchMutation }) {
  const { t } = useTranslation();
  const [editing, setEditing] = useState<number | null>(null);
  const [error, setError] = useState<string | null>(null);
  const headingId = useId();

  async function run(id: number, body: { label?: string; threshold?: number; archived?: boolean }): Promise<boolean> {
    setError(null);
    try {
      await patch.mutateAsync({ id, body });
      return true;
    } catch (err) {
      // A duplicate label is a 409 whose detail names the clash.
      setError(apiErrorMessage(err, t("violations.page.notSaved")));
      return false;
    }
  }

  const sourceText = (type: ViolationType) => t(`violations.page.source.${type.source}`);
  return (
    <section className="panel" aria-labelledby={headingId}>
      <h2 id={headingId}>{t("violations.page.types")}</h2>
      {error && <p className="alert alert-danger" role="alert">{error}</p>}
      {active.length === 0 ? (
        <p>{t("violations.page.noTypes")}</p>
      ) : (
        <div className="table-wrap">
          <table className="table" aria-label={t("violations.page.types")}>
            <thead>
              <tr>
                <th>{t("violations.form.label")}</th>
                <th>{t("violations.page.sourceCol")}</th>
                <th>{t("violations.page.threshold")}</th>
                <th className="table__actions"><span className="visually-hidden">{t("violations.page.actions")}</span></th>
              </tr>
            </thead>
            <tbody>
              {active.map((type) =>
                editing === type.id ? (
                  <TypeEditRow
                    key={type.id}
                    type={type}
                    sourceText={sourceText(type)}
                    onSave={async (body) => {
                      if (await run(type.id, body)) setEditing(null);
                    }}
                    onCancel={() => {
                      setError(null);
                      setEditing(null);
                    }}
                  />
                ) : (
                  <tr key={type.id}>
                    <td>{type.label}</td>
                    <td>{sourceText(type)}</td>
                    <td>{type.threshold}</td>
                    <td className="table__actions">
                      <button type="button" className="btn btn-small" onClick={() => setEditing(type.id)}>{t("violations.page.rename")}</button>{" "}
                      <button type="button" className="btn btn-small" onClick={() => void run(type.id, { archived: true })}>{t("violations.page.archive")}</button>
                    </td>
                  </tr>
                )
              )}
            </tbody>
          </table>
        </div>
      )}
      {archived.length > 0 && (
        <>
          <h3>{t("violations.page.archived")}</h3>
          <div className="table-wrap">
            <table className="table" aria-label={t("violations.page.archivedTypes")}>
              <tbody>
                {archived.map((type) => (
                  <tr key={type.id}>
                    <td>{type.label}</td>
                    <td>{sourceText(type)}</td>
                    <td>{type.threshold}</td>
                    <td className="table__actions">
                      <button type="button" className="btn btn-small" onClick={() => void run(type.id, { archived: false })}>{t("violations.page.restore")}</button>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </>
      )}
    </section>
  );
}

function TypeEditRow({
  type,
  sourceText,
  onSave,
  onCancel,
}: {
  type: ViolationType;
  sourceText: string;
  onSave: (body: { label?: string; threshold?: number }) => void;
  onCancel: () => void;
}) {
  const { t } = useTranslation();
  const [labelText, setLabelText] = useState(type.label);
  const [threshold, setThreshold] = useState(String(type.threshold));
  const thresholdNumber = Number(threshold);
  const valid = labelText.trim().length >= 1 && labelText.trim().length <= 60 && Number.isInteger(thresholdNumber) && thresholdNumber >= 1 && thresholdNumber <= 20;
  return (
    <tr className="table__row--editing">
      <td>
        <input className="input" aria-label={t("violations.form.label")} maxLength={60} value={labelText} onChange={(event) => setLabelText(event.target.value)} />
      </td>
      <td>{sourceText}</td>
      <td>
        <input className="input" type="number" min={1} max={20} aria-label={t("violations.page.threshold")} value={threshold} onChange={(event) => setThreshold(event.target.value)} />
      </td>
      <td className="table__actions">
        <button
          type="button"
          className="btn btn-small btn-primary"
          disabled={!valid}
          onClick={() => onSave({ label: labelText.trim(), threshold: thresholdNumber })}
        >
          {t("violations.form.save")}
        </button>{" "}
        <button type="button" className="btn btn-small" onClick={onCancel}>{t("violations.form.cancel")}</button>
      </td>
    </tr>
  );
}
