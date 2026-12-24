// The team panel's inline forms: yellow card, new type, note, and an entry's edit.
import { useEffect, useRef, useState, type FormEvent, type ReactNode } from "react";
import type { ScoresheetTranslate } from "../scoresheet";
import type { ViolationEntry, ViolationLevel, ViolationType } from "./types";

/** While the form is open, an on-screen keyboard (the visual viewport shrinking) scrolls
 * the focused field and Save back into the part of the screen still visible. */
function useKeyboardReveal(formRef: { current: HTMLFormElement | null }) {
  useEffect(() => {
    const viewport = window.visualViewport;
    if (!viewport) return;
    const reveal = () => {
      const form = formRef.current;
      if (!form) return;
      const focused = document.activeElement;
      const targets = [
        focused instanceof HTMLElement && form.contains(focused) ? focused : null,
        form.querySelector<HTMLElement>('button[type="submit"]'),
      ];
      for (const target of targets) {
        if (target && typeof target.scrollIntoView === "function") target.scrollIntoView({ block: "nearest" });
      }
    };
    viewport.addEventListener("resize", reveal);
    return () => viewport.removeEventListener("resize", reveal);
  }, [formRef]);
}

/** An inline form: Save and Cancel first, at the top right, so they stay above the
 * on-screen keyboard and the feedback bar; then the fields. */
function InlineForm({
  canSave, onSubmit, onCancel, t, children,
}: {
  canSave: boolean;
  onSubmit: () => void;
  onCancel: () => void;
  t: ScoresheetTranslate;
  children: ReactNode;
}) {
  const formRef = useRef<HTMLFormElement>(null);
  useKeyboardReveal(formRef);
  return (
    <form
      ref={formRef}
      className="violations-form"
      onSubmit={(event: FormEvent) => {
        event.preventDefault();
        if (canSave) onSubmit();
      }}
    >
      <div className="violations-row violations-form__actions">
        <button type="submit" className="violations-btn violations-btn--primary" disabled={!canSave}>
          {t("violations.form.save")}
        </button>
        <button type="button" className="violations-btn" onClick={onCancel}>
          {t("violations.form.cancel")}
        </button>
      </div>
      {children}
    </form>
  );
}

export function YellowCardForm({ onSave, onCancel, busy, t }: { onSave: (reason: string) => void; onCancel: () => void; busy: boolean; t: ScoresheetTranslate }) {
  const [reason, setReason] = useState("");
  return (
    <InlineForm canSave={!busy} onSubmit={() => onSave(reason)} onCancel={onCancel} t={t}>
      <label>
        {t("violations.panel.reason")}
        <textarea autoFocus value={reason} onChange={(event) => setReason(event.target.value)} maxLength={500} rows={2} />
      </label>
    </InlineForm>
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
    <InlineForm canSave={canSave} onSubmit={() => onSave(clean, value)} onCancel={onCancel} t={t}>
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
    </InlineForm>
  );
}

export function NoteForm({ initial, onSave, onCancel, busy, t }: { initial: string; onSave: (text: string) => void; onCancel: () => void; busy: boolean; t: ScoresheetTranslate }) {
  const [text, setText] = useState(initial);
  const clean = text.trim();
  const canSave = !busy && clean !== "";
  return (
    <InlineForm canSave={canSave} onSubmit={() => onSave(clean)} onCancel={onCancel} t={t}>
      <label>
        {t("violations.form.note")}
        <textarea autoFocus value={text} onChange={(event) => setText(event.target.value)} maxLength={1000} rows={3} />
      </label>
    </InlineForm>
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
    <InlineForm
      canSave={canSave}
      onSubmit={() => onSave({ level, type_id: typeId === "" ? null : Number(typeId), note: note.trim() || null })}
      onCancel={onCancel}
      t={t}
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
    </InlineForm>
  );
}
