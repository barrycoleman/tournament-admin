import { useState } from "react";
import type { ScoresheetTranslate } from "../scoresheet";
import { InspectionBadge } from "./InspectionBadge";
import type { InspectionAction, InspectionDetail, InspectionItem } from "./types";

interface Props {
  team: { number: string; name: string };
  items: InspectionItem[];
  detail: InspectionDetail;
  saving: boolean;
  error: string | null;
  onSave: (action: InspectionAction, checkedKeys: string[], notes: string) => void;
  onBack: () => void;
  t: ScoresheetTranslate;
  formatTime: (iso: string) => string;
}

export function InspectionChecklist({ team, items, detail, saving, error, onSave, onBack, t, formatTime }: Props) {
  const [checked, setChecked] = useState<Set<string>>(() => new Set(detail.checked_keys));
  const [notes, setNotes] = useState(detail.notes);
  const [confirmingCancel, setConfirmingCancel] = useState(false);

  const allChecked = items.length > 0 && items.every((item) => checked.has(item.key));
  const orderedKeys = () => items.filter((item) => checked.has(item.key)).map((item) => item.key);

  function toggle(key: string) {
    setChecked((prev) => {
      const next = new Set(prev);
      if (next.has(key)) next.delete(key);
      else next.add(key);
      return next;
    });
  }

  return (
    <section className="inspection-checklist">
      <button type="button" className="inspection-checklist__back" onClick={onBack}>
        {t("inspection.back")}
      </button>
      <h2 className="inspection-checklist__team">
        <span className="inspection-checklist__number">{team.number}</span> {team.name}{" "}
        <InspectionBadge status={detail.status} t={t} />
      </h2>
      {detail.updated_by && detail.updated_at ? (
        <p className="inspection-checklist__saved">
          {t("inspection.lastSaved", { by: detail.updated_by, time: formatTime(detail.updated_at) })}
        </p>
      ) : null}
      {error ? (
        <p role="alert" className="inspection-checklist__error">
          {error}
        </p>
      ) : null}
      {items.length === 0 ? (
        <p className="inspection-checklist__empty">{t("inspection.noItems")}</p>
      ) : (
        <ul className="inspection-checklist__items">
          {items.map((item) => (
            <li key={item.key}>
              <label>
                <input type="checkbox" checked={checked.has(item.key)} onChange={() => toggle(item.key)} />
                {item.text}
              </label>
            </li>
          ))}
        </ul>
      )}
      <button type="button" className="inspection-checklist__check-all" onClick={() => setChecked(new Set(items.map((item) => item.key)))}>
        {t("inspection.checkAll")}
      </button>
      <label className="inspection-checklist__notes">
        {t("inspection.notes")}
        <textarea value={notes} onChange={(event) => setNotes(event.target.value)} maxLength={2000} rows={3} />
      </label>
      <div className="inspection-checklist__actions">
        <button type="button" disabled={saving} onClick={() => setConfirmingCancel(true)}>
          {t("inspection.cancel")}
        </button>
        <button type="button" disabled={saving} onClick={() => onSave("partial", orderedKeys(), notes)}>
          {t("inspection.partial")}
        </button>
        <button type="button" disabled={saving || !allChecked} onClick={() => onSave("complete", orderedKeys(), notes)}>
          {t("inspection.complete")}
        </button>
      </div>
      {confirmingCancel ? (
        <div role="alertdialog" aria-label={t("inspection.cancelConfirm")} className="inspection-checklist__confirm">
          <p>{t("inspection.cancelConfirm")}</p>
          <button
            type="button"
            disabled={saving}
            onClick={() => {
              setConfirmingCancel(false);
              onSave("cancel", [], "");
            }}
          >
            {t("inspection.cancelConfirmYes")}
          </button>
          <button type="button" onClick={() => setConfirmingCancel(false)}>
            {t("inspection.keep")}
          </button>
        </div>
      ) : null}
    </section>
  );
}
