import { useRef, useState, type ChangeEvent } from "react";
import { useTranslation } from "react-i18next";
import { ApiError, type InspectionSettings } from "@tournament-admin/shared";
import { apiErrorMessage } from "../apiErrorMessage";
import { ConfirmDialog } from "../components/ConfirmDialog";
import { downloadChecklist, fromFile } from "./checklistFile";
import { useInspectionSettings, useSaveInspectionSettings } from "./useInspectionSettings";

type Mode = InspectionSettings["mode"];
interface DraftItem {
  id: number;
  key?: string;
  text: string;
}

function readText(file: File): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result));
    reader.onerror = () => reject(reader.error);
    reader.readAsText(file);
  });
}

/** Event Setup's "Robot inspection" panel: the game's checklist, a customised one, or off. */
export function InspectionSettingsPanel() {
  const { data } = useInspectionSettings();
  // The save lives here, not in the form, so its "Saved." survives the form's remount.
  const save = useSaveInspectionSettings();
  if (!data) return null;
  // Remount (re-seeding the draft) whenever the saved list changes, here or on another device.
  return <InspectionSettingsForm key={`${data.mode}:${JSON.stringify(data.items)}`} settings={data} save={save} />;
}

function InspectionSettingsForm({
  settings,
  save,
}: {
  settings: InspectionSettings;
  save: ReturnType<typeof useSaveInspectionSettings>;
}) {
  const { t } = useTranslation();
  const nextId = useRef(0);
  const [draft, setDraft] = useState<DraftItem[]>(() =>
    settings.mode === "custom" ? settings.items.map((item) => ({ id: nextId.current++, ...item })) : []
  );
  const [pendingImport, setPendingImport] = useState<{ text: string }[] | null>(null);
  const [resetAsked, setResetAsked] = useState(false);
  const [fileError, setFileError] = useState<string | null>(null);
  const fileInput = useRef<HTMLInputElement>(null);
  const noGameList = settings.game_items === null;
  // With no game list, Customise first asks the server to bring back a list saved
  // earlier. Only when there is none (a 422) does it open an empty editor here,
  // and nothing is saved until the organiser saves some items.
  const [customising, setCustomising] = useState(false);
  const custom = settings.mode === "custom" || customising;
  const shownMode: Mode = customising ? "custom" : settings.mode;

  function chooseMode(mode: Mode) {
    if (mode === shownMode) return;
    setFileError(null);
    save.reset();
    if (mode === "custom" && noGameList) {
      save.mutate(
        { mode: "custom" },
        {
          onError: (error) => {
            if (!(error instanceof ApiError) || error.status !== 422) return;
            save.reset();
            setDraft([{ id: nextId.current++, text: "" }]);
            setCustomising(true);
          },
        }
      );
      return;
    }
    setCustomising(false);
    if (mode === settings.mode) return;
    save.mutate({ mode });
  }
  function edit(index: number, changes: Partial<DraftItem>) {
    save.reset();
    setDraft((items) => items.map((item, at) => (at === index ? { ...item, ...changes } : item)));
  }
  function move(index: number, by: -1 | 1) {
    save.reset();
    setDraft((items) => {
      const next = [...items];
      [next[index], next[index + by]] = [next[index + by], next[index]];
      return next;
    });
  }
  function remove(index: number) {
    save.reset();
    setDraft((items) => items.filter((_, at) => at !== index));
  }
  function add() {
    save.reset();
    setDraft((items) => [...items, { id: nextId.current++, text: "" }]);
  }
  function onSave() {
    save.mutate({
      mode: "custom",
      items: draft.map((item) => (item.key ? { key: item.key, text: item.text } : { text: item.text })),
    });
  }
  async function onFile(changeEvent: ChangeEvent<HTMLInputElement>) {
    const file = changeEvent.target.files?.[0];
    changeEvent.target.value = "";
    if (!file) return;
    setFileError(null);
    try {
      setPendingImport(fromFile(await readText(file)));
    } catch {
      setFileError(t("eventSetup.inspection.importInvalid"));
    }
  }

  const radios: { mode: Mode; label: string; disabled?: boolean }[] = [
    { mode: "game", label: t("eventSetup.inspection.modeGame"), disabled: noGameList },
    { mode: "custom", label: t("eventSetup.inspection.modeCustom") },
    { mode: "off", label: t("eventSetup.inspection.modeOff") },
  ];

  return (
    <section className="panel" aria-labelledby="inspection-settings-heading">
      <h2 id="inspection-settings-heading">{t("eventSetup.inspection.heading")}</h2>
      {noGameList && <p className="field__hint">{t("eventSetup.inspection.noGameList")}</p>}
      <fieldset className="settings-group" disabled={save.isPending}>
        <legend>{t("eventSetup.inspection.modeLegend")}</legend>
        {radios.map(({ mode, label, disabled }) => (
          <label className="choice" key={mode}>
            <input
              type="radio"
              name="inspection-mode"
              checked={shownMode === mode}
              disabled={disabled}
              onChange={() => chooseMode(mode)}
            />
            {label}
          </label>
        ))}
      </fieldset>

      {custom && (
        <div className="inspection-editor">
          {draft.length === 0 && <p className="field__hint">{t("eventSetup.inspection.empty")}</p>}
          <ol className="inspection-editor__list">
            {draft.map((item, index) => (
              <li className="inspection-editor__row" key={item.id}>
                <input
                  className="input"
                  aria-label={t("eventSetup.inspection.itemLabel", { number: index + 1 })}
                  value={item.text}
                  onChange={(changeEvent) => edit(index, { text: changeEvent.target.value })}
                />
                <button
                  type="button"
                  className="btn btn-small"
                  aria-label={t("eventSetup.inspection.moveUpItem", { number: index + 1 })}
                  disabled={index === 0}
                  onClick={() => move(index, -1)}
                >
                  {t("eventSetup.inspection.moveUp")}
                </button>
                <button
                  type="button"
                  className="btn btn-small"
                  aria-label={t("eventSetup.inspection.moveDownItem", { number: index + 1 })}
                  disabled={index === draft.length - 1}
                  onClick={() => move(index, 1)}
                >
                  {t("eventSetup.inspection.moveDown")}
                </button>
                <button
                  type="button"
                  className="btn btn-small"
                  aria-label={t("eventSetup.inspection.deleteItem", { number: index + 1 })}
                  onClick={() => remove(index)}
                >
                  {t("eventSetup.inspection.delete")}
                </button>
              </li>
            ))}
          </ol>
          <div className="form-actions">
            <button type="button" className="btn" onClick={add}>
              {t("eventSetup.inspection.add")}
            </button>
            <button type="button" className="btn btn-primary" disabled={save.isPending} onClick={onSave}>
              {t("eventSetup.inspection.save")}
            </button>
            {!noGameList && (
              <button type="button" className="btn" onClick={() => setResetAsked(true)}>
                {t("eventSetup.inspection.reset")}
              </button>
            )}
            <button
              type="button"
              className="btn"
              disabled={settings.items.length === 0}
              onClick={() => downloadChecklist(settings.items)}
            >
              {t("eventSetup.inspection.download")}
            </button>
          </div>
        </div>
      )}

      <div className="field">
        <label className="field__label" htmlFor="inspection-import">
          {t("eventSetup.inspection.import")}
        </label>
        <input
          ref={fileInput}
          className="input"
          id="inspection-import"
          type="file"
          accept=".json,application/json"
          onChange={onFile}
        />
      </div>

      {fileError && (
        <p className="alert alert-danger" role="alert">
          {fileError}
        </p>
      )}
      {save.isError && (
        <p className="alert alert-danger" role="alert">
          {apiErrorMessage(save.error, t("errors.generic"))}
        </p>
      )}
      {save.isSuccess && (
        <p className="alert alert-success" role="status">
          {t("eventSetup.inspection.saved")}
        </p>
      )}

      {resetAsked && (
        <ConfirmDialog
          heading={t("eventSetup.inspection.resetHeading")}
          body={t("eventSetup.inspection.resetBody")}
          confirmLabel={t("eventSetup.inspection.resetConfirm")}
          cancelLabel={t("eventSetup.inspection.cancel")}
          onConfirm={() => {
            setResetAsked(false);
            save.mutate({ mode: "custom", reset: true });
          }}
          onCancel={() => setResetAsked(false)}
        />
      )}
      {pendingImport && (
        <ConfirmDialog
          heading={t("eventSetup.inspection.importHeading")}
          body={t("eventSetup.inspection.importBody", { count: pendingImport.length })}
          confirmLabel={t("eventSetup.inspection.importConfirm")}
          cancelLabel={t("eventSetup.inspection.cancel")}
          onConfirm={() => {
            const items = pendingImport;
            setPendingImport(null);
            save.mutate({ mode: "custom", items });
          }}
          onCancel={() => setPendingImport(null)}
        />
      )}
    </section>
  );
}
