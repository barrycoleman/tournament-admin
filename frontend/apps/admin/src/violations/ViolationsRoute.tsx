import { useId, useMemo, useState } from "react";
import { useTranslation } from "react-i18next";
import type { TeamNote, ViolationEntry, ViolationLevel, ViolationType } from "@tournament-admin/shared";
import { apiErrorMessage } from "../apiErrorMessage";
import { ConfirmDialog } from "../components/ConfirmDialog";
import { useViolationsAdmin } from "./useViolationsAdmin";

const LEVELS: ViolationLevel[] = ["minor", "major", "yellow_card"];
const formatTime = (iso: string) =>
  new Date(iso).toLocaleString([], { month: "short", day: "numeric", hour: "2-digit", minute: "2-digit" });

/** /violations: every entry, newest first, with filters, team totals and notes, and the types list (referee violations spec, "Admin app"). */
export function ViolationsRoute() {
  const { t } = useTranslation();
  const data = useViolationsAdmin();
  const [team, setTeam] = useState("");
  const [typeId, setTypeId] = useState("");
  const [level, setLevel] = useState("");
  const [sessionId, setSessionId] = useState("");
  const [deleting, setDeleting] = useState<ViolationEntry | null>(null);
  const [editing, setEditing] = useState<number | null>(null);
  const [editingNote, setEditingNote] = useState<number | null>(null);
  const [deletingNote, setDeletingNote] = useState<TeamNote | null>(null);
  const [error, setError] = useState<string | null>(null);

  const teamById = useMemo(() => new Map((data.teams ?? []).map((row) => [row.id, row])), [data.teams]);
  const label = (teamId: number) => teamById.get(teamId)?.number ?? String(teamId);
  const matchesTeam = (teamId: number) => {
    const needle = team.trim().toLowerCase();
    if (!needle) return true;
    const row = teamById.get(teamId);
    return `${row?.number ?? ""} ${row?.name ?? ""}`.toLowerCase().includes(needle);
  };

  if (data.failed) return <p className="alert alert-danger" role="alert">{t("violations.page.loadFailed")}</p>;
  if (!data.entries || !data.types || !data.teams) return <p>{t("violations.page.loading")}</p>;

  const shown = [...data.entries]
    .sort((a, b) => b.recorded_at.localeCompare(a.recorded_at) || b.id - a.id)
    .filter(
    (entry) =>
      matchesTeam(entry.team_id) &&
      (!typeId || String(entry.type_id) === typeId) &&
      (!level || entry.level === level) &&
      (!sessionId || String(entry.session_id) === sessionId)
  );
  const totals = (data.totals ?? []).filter((row) => matchesTeam(row.team_id) && (row.yellow_cards || row.majors || row.minors));
  const notes = data.notes.filter((note) => matchesTeam(note.team_id));
  const activeTypes = data.types.filter((type) => !type.archived);
  const archivedTypes = data.types.filter((type) => type.archived);

  async function save(entry: ViolationEntry, body: { level: ViolationLevel; type_id: number | null; note: string | null }) {
    setError(null);
    try {
      await data.updateEntry.mutateAsync({ id: entry.id, body });
      setEditing(null);
    } catch (err) {
      setError(apiErrorMessage(err, t("violations.page.notSaved")));
    }
  }

  async function saveNote(note: TeamNote, text: string) {
    setError(null);
    try {
      await data.updateNote.mutateAsync({ id: note.id, text });
      setEditingNote(null);
    } catch (err) {
      setError(apiErrorMessage(err, t("violations.page.notSaved")));
    }
  }

  return (
    <div className="violations-page">
      <h1>{t("violations.page.title")}</h1>
      {error && <p className="alert alert-danger" role="alert">{error}</p>}

      <section className="panel" aria-label={t("violations.page.filters")}>
        <div className="form-actions">
          <label className="field">
            <span className="field__label">{t("violations.page.team")}</span>
            <input
              className="input"
              type="search"
              value={team}
              placeholder={t("violations.page.teamPlaceholder")}
              onChange={(event) => setTeam(event.target.value)}
            />
          </label>
          <label className="field">
            <span className="field__label">{t("violations.page.type")}</span>
            <select className="select" value={typeId} onChange={(event) => setTypeId(event.target.value)}>
              <option value="">{t("violations.page.all")}</option>
              {data.types.map((type) => (
                <option key={type.id} value={type.id}>{type.label}</option>
              ))}
            </select>
          </label>
          <label className="field">
            <span className="field__label">{t("violations.page.level")}</span>
            <select className="select" value={level} onChange={(event) => setLevel(event.target.value)}>
              <option value="">{t("violations.page.all")}</option>
              {LEVELS.map((value) => (
                <option key={value} value={value}>{t(`violations.level.${value}`)}</option>
              ))}
            </select>
          </label>
          <label className="field">
            <span className="field__label">{t("violations.page.session")}</span>
            <select className="select" value={sessionId} onChange={(event) => setSessionId(event.target.value)}>
              <option value="">{t("violations.page.all")}</option>
              {(data.sessions ?? []).map((session) => (
                <option key={session.id} value={session.id}>{session.label}</option>
              ))}
            </select>
          </label>
        </div>
      </section>

      <section className="panel">
        <h2>{t("violations.page.entries")}</h2>
        {shown.length === 0 ? (
          <p>{t("violations.page.empty")}</p>
        ) : (
          <div className="table-wrap">
            <table className="table" aria-label={t("violations.page.entries")}>
              <thead>
                <tr>
                  <th>{t("violations.page.time")}</th>
                  <th>{t("violations.page.team")}</th>
                  <th>{t("violations.page.level")}</th>
                  <th>{t("violations.page.type")}</th>
                  <th>{t("violations.page.noteCol")}</th>
                  <th>{t("violations.page.recordedBy")}</th>
                  <th className="table__actions"><span className="visually-hidden">{t("violations.page.actions")}</span></th>
                </tr>
              </thead>
              <tbody>
                {shown.map((entry) =>
                  editing === entry.id ? (
                    <EntryEditRow
                      key={entry.id}
                      entry={entry}
                      types={data.types!}
                      pending={data.updateEntry.isPending}
                      onSave={(body) => void save(entry, body)}
                      onCancel={() => setEditing(null)}
                    />
                  ) : (
                    <tr key={entry.id}>
                      <td>{formatTime(entry.recorded_at)}</td>
                      <td>{label(entry.team_id)}</td>
                      <td>{t(`violations.level.${entry.level}`)}</td>
                      <td>{entry.type_label ?? ""}</td>
                      <td>{entry.note ?? ""}</td>
                      <td>{entry.recorded_by}</td>
                      <td className="table__actions">
                        <button type="button" className="btn btn-small" onClick={() => setEditing(entry.id)}>
                          {t("violations.form.edit")}
                        </button>{" "}
                        <button type="button" className="btn btn-small btn-danger" onClick={() => setDeleting(entry)}>
                          {t("violations.form.delete")}
                        </button>
                      </td>
                    </tr>
                  )
                )}
              </tbody>
            </table>
          </div>
        )}
      </section>

      <section className="panel">
        <h2>{t("violations.page.totals")}</h2>
        {totals.length === 0 ? (
          <p>{t("violations.page.empty")}</p>
        ) : (
          <div className="table-wrap">
            <table className="table" aria-label={t("violations.page.totals")}>
              <thead>
                <tr>
                  <th>{t("violations.page.team")}</th>
                  <th>{t("violations.page.yellowCards")}</th>
                  <th>{t("violations.page.majors")}</th>
                  <th>{t("violations.page.minors")}</th>
                </tr>
              </thead>
              <tbody>
                {totals.map((row) => (
                  <tr key={row.team_id}>
                    <td>{label(row.team_id)}</td>
                    <td>{row.yellow_cards}</td>
                    <td>{row.majors}</td>
                    <td>{row.minors}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </section>

      <section className="panel">
        <h2>{t("violations.page.notes")}</h2>
        {notes.length === 0 ? (
          <p>{t("violations.page.noNotes")}</p>
        ) : (
          <ul className="violations-page__notes" aria-label={t("violations.page.notes")}>
            {notes.map((note) =>
              editingNote === note.id ? (
                <li key={note.id}>
                  <NoteEditRow
                    note={note}
                    teamLabel={label(note.team_id)}
                    pending={data.updateNote.isPending}
                    onSave={(text) => void saveNote(note, text)}
                    onCancel={() => setEditingNote(null)}
                  />
                </li>
              ) : (
                <li key={note.id}>
                  <strong>{label(note.team_id)}</strong> {note.text}{" "}
                  <small>{t("violations.form.recordedBy", { by: note.recorded_by, time: formatTime(note.recorded_at) })}</small>{" "}
                  <button type="button" className="btn btn-small" onClick={() => setEditingNote(note.id)}>
                    {t("violations.form.edit")}
                  </button>{" "}
                  <button type="button" className="btn btn-small btn-danger" onClick={() => setDeletingNote(note)}>
                    {t("violations.form.delete")}
                  </button>
                </li>
              )
            )}
          </ul>
        )}
      </section>

      <TypesPanel active={activeTypes} archived={archivedTypes} patch={data.patchType} />

      {deleting && (
        <ConfirmDialog
          heading={t("violations.page.deleteTitle")}
          body={t("violations.form.deleteConfirm")}
          confirmLabel={t("violations.form.deleteYes")}
          cancelLabel={t("violations.form.keep")}
          isPending={data.deleteEntry.isPending}
          error={data.deleteEntry.isError ? apiErrorMessage(data.deleteEntry.error, t("violations.page.notSaved")) : null}
          onConfirm={() => data.deleteEntry.mutate(deleting.id, { onSuccess: () => setDeleting(null) })}
          onCancel={() => {
            data.deleteEntry.reset();
            setDeleting(null);
          }}
        />
      )}
      {deletingNote && (
        <ConfirmDialog
          heading={t("violations.page.deleteNoteTitle")}
          body={t("violations.page.deleteNoteBody")}
          confirmLabel={t("violations.form.deleteYes")}
          cancelLabel={t("violations.form.keep")}
          isPending={data.deleteNote.isPending}
          error={data.deleteNote.isError ? apiErrorMessage(data.deleteNote.error, t("violations.page.notSaved")) : null}
          onConfirm={() => data.deleteNote.mutate(deletingNote.id, { onSuccess: () => setDeletingNote(null) })}
          onCancel={() => {
            data.deleteNote.reset();
            setDeletingNote(null);
          }}
        />
      )}
    </div>
  );
}

function NoteEditRow({
  note,
  teamLabel,
  pending,
  onSave,
  onCancel,
}: {
  note: TeamNote;
  teamLabel: string;
  pending: boolean;
  onSave: (text: string) => void;
  onCancel: () => void;
}) {
  const { t } = useTranslation();
  const [text, setText] = useState(note.text);
  const clean = text.trim();
  return (
    <div className="form-actions">
      <strong>{teamLabel}</strong>
      <textarea
        className="input"
        aria-label={t("violations.form.note")}
        maxLength={1000}
        rows={2}
        value={text}
        onChange={(event) => setText(event.target.value)}
      />
      <button type="button" className="btn btn-small btn-primary" disabled={pending || clean === ""} onClick={() => onSave(clean)}>
        {t("violations.form.save")}
      </button>{" "}
      <button type="button" className="btn btn-small" onClick={onCancel}>{t("violations.form.cancel")}</button>
    </div>
  );
}

function EntryEditRow({
  entry,
  types,
  pending,
  onSave,
  onCancel,
}: {
  entry: ViolationEntry;
  types: ViolationType[];
  pending: boolean;
  onSave: (body: { level: ViolationLevel; type_id: number | null; note: string | null }) => void;
  onCancel: () => void;
}) {
  const { t } = useTranslation();
  const [level, setLevel] = useState<ViolationLevel>(entry.level);
  const [typeId, setTypeId] = useState(entry.type_id === null ? "" : String(entry.type_id));
  const [note, setNote] = useState(entry.note ?? "");
  const needsType = level !== "yellow_card";
  // An existing entry keeps its archived type; new choices are active types only.
  const choices = types.filter((type) => !type.archived || type.id === entry.type_id);
  return (
    <tr className="table__row--editing">
      <td colSpan={2}>{formatTime(entry.recorded_at)}</td>
      <td>
        <select className="select" aria-label={t("violations.form.level")} value={level} onChange={(event) => setLevel(event.target.value as ViolationLevel)}>
          {LEVELS.map((value) => (
            <option key={value} value={value}>{t(`violations.level.${value}`)}</option>
          ))}
        </select>
      </td>
      <td>
        <select className="select" aria-label={t("violations.form.type")} value={typeId} onChange={(event) => setTypeId(event.target.value)}>
          <option value="">{t("violations.form.noType")}</option>
          {choices.map((type) => (
            <option key={type.id} value={type.id}>{type.label}</option>
          ))}
        </select>
      </td>
      <td>
        <input className="input" aria-label={t("violations.form.note")} maxLength={500} value={note} onChange={(event) => setNote(event.target.value)} />
      </td>
      <td colSpan={2} className="table__actions">
        <button
          type="button"
          className="btn btn-small btn-primary"
          disabled={pending || (needsType && typeId === "")}
          onClick={() => onSave({ level, type_id: typeId === "" ? null : Number(typeId), note: note.trim() === "" ? null : note })}
        >
          {t("violations.form.save")}
        </button>{" "}
        <button type="button" className="btn btn-small" onClick={onCancel}>{t("violations.form.cancel")}</button>
      </td>
    </tr>
  );
}

type PatchMutation = ReturnType<typeof useViolationsAdmin>["patchType"];

function TypesPanel({ active, archived, patch }: { active: ViolationType[]; archived: ViolationType[]; patch: PatchMutation }) {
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
