import { useId, useState, type FormEvent } from "react";
import { useTranslation } from "react-i18next";
import { Modal } from "../components/Modal";

/** Asks for the reason a passed team failed at the field; the reason is required. */
export function FieldFailDialog({
  teamNumber,
  onConfirm,
  onClose,
  busy = false,
  error = null,
}: {
  teamNumber: string;
  onConfirm: (reason: string) => void;
  onClose: () => void;
  busy?: boolean;
  error?: string | null;
}) {
  const { t } = useTranslation();
  const headingId = useId();
  const reasonId = useId();
  const [reason, setReason] = useState("");
  const trimmed = reason.trim();

  function handleSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (trimmed) onConfirm(trimmed);
  }

  return (
    <Modal labelledBy={headingId} onCancel={onClose}>
      <form onSubmit={handleSubmit}>
        <h2 id={headingId}>{t("inspection.fieldFail.heading", { team: teamNumber })}</h2>
        <div className="field">
          <label className="field__label" htmlFor={reasonId}>
            {t("inspection.fieldFail.reason")}
          </label>
          <input
            id={reasonId}
            className="input"
            value={reason}
            required
            maxLength={200}
            data-autofocus
            onChange={(event) => setReason(event.target.value)}
          />
        </div>
        {error && (
          <p className="alert alert-danger" role="alert">
            {error}
          </p>
        )}
        <div className="dialog__actions">
          <button type="submit" className="btn btn-danger" disabled={!trimmed || busy}>
            {t("inspection.fieldFail.confirm")}
          </button>
          <button type="button" className="btn" onClick={onClose}>
            {t("inspection.fieldFail.cancel")}
          </button>
        </div>
      </form>
    </Modal>
  );
}
