import { useState, type ReactNode } from "react";
import { useTranslation } from "react-i18next";
import type { TeamNote } from "@tournament-admin/shared";
import { apiErrorMessage } from "../apiErrorMessage";
import { ConfirmDialog } from "../components/ConfirmDialog";
import type { TeamSummary } from "../types";
import type { useViolationsAdmin } from "./useViolationsAdmin";

type ViolationsAdminData = ReturnType<typeof useViolationsAdmin>;

/** /violations Teams tab: every team with its totals (a team's number opens its panel)
 * and the team notes, with Edit and Delete. */
export function TeamsTab({
  data,
  teams,
  teamSearch,
  teamLabel,
  matchesTeam,
  formatTime,
  onOpenTeam,
  onError,
}: {
  data: ViolationsAdminData;
  teams: TeamSummary[];
  teamSearch: ReactNode;
  teamLabel: (teamId: number) => string;
  matchesTeam: (teamId: number) => boolean;
  formatTime: (iso: string) => string;
  onOpenTeam: (teamId: number) => void;
  onError: (message: string | null) => void;
}) {
  const { t } = useTranslation();
  const [editingNote, setEditingNote] = useState<number | null>(null);
  const [deletingNote, setDeletingNote] = useState<TeamNote | null>(null);

  const totalsById = new Map((data.totals ?? []).map((row) => [row.team_id, row]));
  const teamRows = [...teams]
    .filter((row) => matchesTeam(row.id))
    .sort((a, b) => a.number.localeCompare(b.number, undefined, { numeric: true }));
  const notes = data.notes.filter((note) => matchesTeam(note.team_id));

  async function saveNote(note: TeamNote, text: string) {
    onError(null);
    try {
      await data.updateNote.mutateAsync({ id: note.id, text });
      setEditingNote(null);
    } catch (err) {
      onError(apiErrorMessage(err, t("violations.page.notSaved")));
    }
  }

  return (
    <>
      <section className="panel" aria-label={t("violations.page.filters")}>
        <div className="form-actions">{teamSearch}</div>
      </section>
      <section className="panel">
        <h2>{t("violations.page.totals")}</h2>
        <p className="violations-page__hint">{t("violations.page.teamsHint")}</p>
        {teamRows.length === 0 ? (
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
                {teamRows.map((row) => {
                  const totals = totalsById.get(row.id);
                  return (
                    <tr key={row.id}>
                      <td>
                        <button type="button" className="btn btn-small" onClick={() => onOpenTeam(row.id)}>
                          {row.number}
                        </button>{" "}
                        <span className="violations-page__team-name">{row.name}</span>
                      </td>
                      <td>{totals?.yellow_cards ?? 0}</td>
                      <td>{totals?.majors ?? 0}</td>
                      <td>{totals?.minors ?? 0}</td>
                    </tr>
                  );
                })}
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
                    teamLabel={teamLabel(note.team_id)}
                    pending={data.updateNote.isPending}
                    onSave={(text) => void saveNote(note, text)}
                    onCancel={() => setEditingNote(null)}
                  />
                </li>
              ) : (
                <li key={note.id}>
                  <strong>{teamLabel(note.team_id)}</strong> {note.text}{" "}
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
    </>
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
