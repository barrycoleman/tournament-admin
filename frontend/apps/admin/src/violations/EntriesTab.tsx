import { useState, type ReactNode } from "react";
import { useTranslation } from "react-i18next";
import type { ViolationEntry, ViolationLevel, ViolationType } from "@tournament-admin/shared";
import { apiErrorMessage } from "../apiErrorMessage";
import { ConfirmDialog } from "../components/ConfirmDialog";
import { RowMenu } from "./RowMenu";
import type { useViolationsAdmin } from "./useViolationsAdmin";

const LEVELS: ViolationLevel[] = ["minor", "major", "yellow_card"];

type ViolationsAdminData = ReturnType<typeof useViolationsAdmin>;

/** The Entries tab's filters. Held by the route, so they survive a tab switch (and the
 * match filter is sent to the server). Each is "" for "All". */
export interface EntryFilters {
  matchId: string;
  typeId: string;
  level: string;
  sessionId: string;
}

export const NO_ENTRY_FILTERS: EntryFilters = { matchId: "", typeId: "", level: "", sessionId: "" };

/** /violations Entries tab: the filters and every entry, newest first, with a "⋯" menu per row. */
export function EntriesTab({
  data,
  entries,
  types,
  filters,
  onFiltersChange,
  teamSearch,
  teamLabel,
  matchesTeam,
  formatTime,
  onError,
}: {
  data: ViolationsAdminData;
  entries: ViolationEntry[];
  types: ViolationType[];
  filters: EntryFilters;
  onFiltersChange: (filters: EntryFilters) => void;
  teamSearch: ReactNode;
  teamLabel: (teamId: number) => string;
  matchesTeam: (teamId: number) => boolean;
  formatTime: (iso: string) => string;
  onError: (message: string | null) => void;
}) {
  const { t } = useTranslation();
  const [editing, setEditing] = useState<number | null>(null);
  const [deleting, setDeleting] = useState<ViolationEntry | null>(null);
  const { matchId, typeId, level, sessionId } = filters;
  const set = (change: Partial<EntryFilters>) => onFiltersChange({ ...filters, ...change });

  const matchLabel = new Map(data.matches.map((match) => [match.id, match.label]));
  const shown = [...entries]
    .sort((a, b) => b.recorded_at.localeCompare(a.recorded_at) || b.id - a.id)
    .filter(
      (entry) =>
        matchesTeam(entry.team_id) &&
        (!typeId || String(entry.type_id) === typeId) &&
        (!level || entry.level === level) &&
        (!sessionId || String(entry.session_id) === sessionId)
    );
  // The Match filter offers the chosen session's matches, else every session's, grouped.
  const matchSessions = (data.sessions ?? []).filter((session) => !sessionId || String(session.id) === sessionId);

  async function save(entry: ViolationEntry, body: { level: ViolationLevel; type_id: number | null; note: string | null }) {
    onError(null);
    try {
      await data.updateEntry.mutateAsync({ id: entry.id, body });
      setEditing(null);
    } catch (err) {
      onError(apiErrorMessage(err, t("violations.page.notSaved")));
    }
  }

  return (
    <>
      <section className="panel" aria-label={t("violations.page.filters")}>
        <div className="form-actions">
          {teamSearch}
          <label className="field">
            <span className="field__label">{t("violations.page.match")}</span>
            <select className="select" value={matchId} onChange={(event) => set({ matchId: event.target.value })}>
              <option value="">{t("violations.page.all")}</option>
              {matchSessions.map((session) => {
                const options = data.matches.filter((match) => match.session_id === session.id);
                return options.length === 0 ? null : (
                  <optgroup key={session.id} label={session.label}>
                    {options.map((match) => (
                      <option key={match.id} value={match.id}>{match.label}</option>
                    ))}
                  </optgroup>
                );
              })}
            </select>
          </label>
          <label className="field">
            <span className="field__label">{t("violations.page.type")}</span>
            <select className="select" value={typeId} onChange={(event) => set({ typeId: event.target.value })}>
              <option value="">{t("violations.page.all")}</option>
              {types.map((type) => (
                <option key={type.id} value={type.id}>{type.label}</option>
              ))}
            </select>
          </label>
          <label className="field">
            <span className="field__label">{t("violations.page.level")}</span>
            <select className="select" value={level} onChange={(event) => set({ level: event.target.value })}>
              <option value="">{t("violations.page.all")}</option>
              {LEVELS.map((value) => (
                <option key={value} value={value}>{t(`violations.level.${value}`)}</option>
              ))}
            </select>
          </label>
          <label className="field">
            <span className="field__label">{t("violations.page.session")}</span>
            <select
              className="select"
              value={sessionId}
              onChange={(event) => set({ sessionId: event.target.value, matchId: "" })}
            >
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
            <table className="table violations-entries" aria-label={t("violations.page.entries")}>
              <thead>
                <tr>
                  <th>{t("violations.page.time")}</th>
                  <th>{t("violations.page.match")}</th>
                  <th>{t("violations.page.team")}</th>
                  <th>{t("violations.page.level")}</th>
                  <th>{t("violations.page.type")}</th>
                  <th>{t("violations.page.noteCol")}</th>
                  <th>{t("violations.page.recordedBy")}</th>
                  <th className="table__actions"><span className="visually-hidden">{t("violations.page.actions")}</span></th>
                </tr>
              </thead>
              <tbody>
                {shown.map((entry) => {
                  const match = entry.match_id === null ? "" : matchLabel.get(entry.match_id) ?? "";
                  return editing === entry.id ? (
                    <EntryEditRow
                      key={entry.id}
                      entry={entry}
                      time={formatTime(entry.recorded_at)}
                      match={match}
                      teamLabel={teamLabel(entry.team_id)}
                      types={types}
                      pending={data.updateEntry.isPending}
                      onSave={(body) => void save(entry, body)}
                      onCancel={() => setEditing(null)}
                    />
                  ) : (
                    <tr key={entry.id}>
                      <td className="violations-entries__time">{formatTime(entry.recorded_at)}</td>
                      <td>{match}</td>
                      <td>{teamLabel(entry.team_id)}</td>
                      <td>{t(`violations.level.${entry.level}`)}</td>
                      <td>{entry.type_label ?? ""}</td>
                      <td>{entry.note ?? ""}</td>
                      <td>{entry.recorded_by}</td>
                      <td className="table__actions">
                        <RowMenu
                          label={t("violations.page.rowMenu", { team: teamLabel(entry.team_id) })}
                          onEdit={() => setEditing(entry.id)}
                          onDelete={() => setDeleting(entry)}
                        />
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}
      </section>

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
    </>
  );
}

function EntryEditRow({
  entry,
  time,
  match,
  teamLabel,
  types,
  pending,
  onSave,
  onCancel,
}: {
  entry: ViolationEntry;
  time: string;
  match: string;
  teamLabel: string;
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
      <td className="violations-entries__time">{time}</td>
      <td>{match}</td>
      <td>{teamLabel}</td>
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
