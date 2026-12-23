// The team panel's inline forms: yellow card, new type, note, and an entry's edit.
import { useState } from "react";
import type { ScoresheetTranslate } from "../scoresheet";
import type { ViolationEntry, ViolationLevel, ViolationType } from "./types";

function FormButtons({ canSave, onCancel, t }: { canSave: boolean; onCancel: () => void; t: ScoresheetTranslate }) {
  return (
    <div className="violations-row">
      <button type="submit" className="violations-btn violations-btn--primary" disabled={!canSave}>
        {t("violations.form.save")}
      </button>
      <button type="button" className="violations-btn" onClick={onCancel}>
        {t("violations.form.cancel")}
      </button>
    </div>
  );
}

export function YellowCardForm({ onSave, onCancel, busy, t }: { onSave: (reason: string) => void; onCancel: () => void; busy: boolean; t: ScoresheetTranslate }) {
  const [reason, setReason] = useState("");
  return (
    <form
      className="violations-form"
      onSubmit={(event) => {
        event.preventDefault();
        if (!busy) onSave(reason);
      }}
    >
      <label>
        {t("violations.panel.reason")}
        <textarea autoFocus value={reason} onChange={(event) => setReason(event.target.value)} maxLength={500} rows={2} />
      </label>
      <FormButtons canSave={!busy} onCancel={onCancel} t={t} />
    </form>
  );
}

const MIN_THRESHOLD = 1;
const MAX_THRESHOLD = 20;
const DEFAULT_THRESHOLD = 3;

export function NewTypeForm({ onSave, onCancel, busy, t }: { onSave: (label: string, threshold: number) => void; onCancel: () => void; busy: boolean; t: ScoresheetTranslate }) {
  const [label, setLabel] = useState("");
  const [threshold, setThreshold] = useState(String(DEFAULT_THRESHOLD));
  const clean = label.trim();
  const value = Number(threshold);
  const validThreshold = Number.isInteger(value) && value >= MIN_THRESHOLD && value <= MAX_THRESHOLD;
  const canSave = !busy && clean !== "" && validThreshold;
  return (
    <form
      className="violations-form"
      onSubmit={(event) => {
        event.preventDefault();
        if (canSave) onSave(clean, value);
      }}
    >
      <label>
        {t("violations.panel.typeName")}
        <input autoFocus type="text" value={label} maxLength={60} onChange={(event) => setLabel(event.target.value)} />
      </label>
      <label>
        {t("violations.panel.threshold")}
        <input
          type="number"
          inputMode="numeric"
          min={MIN_THRESHOLD}
          max={MAX_THRESHOLD}
          value={threshold}
          onChange={(event) => setThreshold(event.target.value)}
        />
      </label>
      <FormButtons canSave={canSave} onCancel={onCancel} t={t} />
    </form>
  );
}

export function NoteForm({ initial, onSave, onCancel, busy, t }: { initial: string; onSave: (text: string) => void; onCancel: () => void; busy: boolean; t: ScoresheetTranslate }) {
  const [text, setText] = useState(initial);
  const clean = text.trim();
  const canSave = !busy && clean !== "";
  return (
    <form
      className="violations-form"
      onSubmit={(event) => {
        event.preventDefault();
        if (canSave) onSave(clean);
      }}
    >
      <label>
        {t("violations.form.note")}
        <textarea autoFocus value={text} onChange={(event) => setText(event.target.value)} maxLength={1000} rows={3} />
      </label>
      <FormButtons canSave={canSave} onCancel={onCancel} t={t} />
    </form>
  );
}

export function EditForm({
  entry, types, onSave, onCancel, busy, t,
}: {
  entry: ViolationEntry;
  types: ViolationType[];
  onSave: (body: { level: ViolationLevel; type_id: number | null; note: string | null }) => void;
  onCancel: () => void;
  busy: boolean;
  t: ScoresheetTranslate;
}) {
  const [level, setLevel] = useState<ViolationLevel>(entry.level);
  const [typeId, setTypeId] = useState(entry.type_id === null ? "" : String(entry.type_id));
  const [note, setNote] = useState(entry.note ?? "");
  const canSave = (level === "yellow_card" || typeId !== "") && !busy;
  return (
    <form
      className="violations-form"
      onSubmit={(event) => {
        event.preventDefault();
        if (canSave) onSave({ level, type_id: typeId === "" ? null : Number(typeId), note: note.trim() || null });
      }}
    >
      <label>
        {t("violations.form.level")}
        <select autoFocus value={level} onChange={(event) => setLevel(event.target.value as ViolationLevel)}>
          {(["minor", "major", "yellow_card"] as const).map((l) => (
            <option key={l} value={l}>
              {t(`violations.level.${l}`)}
            </option>
          ))}
        </select>
      </label>
      <label>
        {t("violations.form.type")}
        <select value={typeId} onChange={(event) => setTypeId(event.target.value)}>
          <option value="">{t("violations.form.noType")}</option>
          {types.map((type) => (
            <option key={type.id} value={type.id}>
              {type.label}
            </option>
          ))}
        </select>
      </label>
      <label>
        {t("violations.form.note")}
        <textarea value={note} onChange={(event) => setNote(event.target.value)} maxLength={500} rows={2} />
      </label>
      <FormButtons canSave={canSave} onCancel={onCancel} t={t} />
    </form>
  );
}
