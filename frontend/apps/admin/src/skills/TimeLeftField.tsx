import { useId } from "react";
import { useTranslation } from "react-i18next";

/** Blank is fine (no time left); otherwise whole seconds, 0 or more. */
export function parseTimeLeft(text: string): { valid: boolean; seconds: number | null } {
  const trimmed = text.trim();
  if (trimmed === "") return { valid: true, seconds: null };
  if (/^\d+$/.test(trimmed)) return { valid: true, seconds: Number(trimmed) };
  return { valid: false, seconds: null };
}

/** The optional "Time left (seconds)" input shared by the record form and the edit dialog. */
export function TimeLeftField({ value, onChange }: { value: string; onChange: (next: string) => void }) {
  const { t } = useTranslation();
  const id = useId();
  const invalid = !parseTimeLeft(value).valid;
  return (
    <div className="field">
      <label className="field__label" htmlFor={id}>
        {t("skills.timeLeftField")}
      </label>
      <input
        id={id}
        className="input"
        type="number"
        min={0}
        step={1}
        inputMode="numeric"
        value={value}
        aria-invalid={invalid}
        aria-describedby={invalid ? `${id}-error` : undefined}
        onChange={(event) => onChange(event.target.value)}
      />
      {invalid && (
        <p className="field__error" id={`${id}-error`} role="alert">
          {t("skills.timeLeftInvalid")}
        </p>
      )}
    </div>
  );
}
