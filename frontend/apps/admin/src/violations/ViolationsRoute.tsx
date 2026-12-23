import { useId, useMemo, useRef, useState, type KeyboardEvent } from "react";
import { useTranslation } from "react-i18next";
import type { TeamNote, ViolationEntry, ViolationLevel, ViolationType } from "@tournament-admin/shared";
import { apiErrorMessage } from "../apiErrorMessage";
import { ConfirmDialog } from "../components/ConfirmDialog";
import { useEvent } from "../orientation/useOrientationData";
import { TeamsViolationsDialog } from "./MatchViolationsDialog";
import { RowMenu } from "./RowMenu";
import { useViolationTimeFormat, useViolationsAdmin } from "./useViolationsAdmin";

const LEVELS: ViolationLevel[] = ["minor", "major", "yellow_card"];
const TABS = ["entries", "teams", "types"] as const;
type Tab = (typeof TABS)[number];

/** /violations: three tabs (violations record flow spec, "Admin"). Entries: every entry,
 * newest first, with filters and a "⋯" menu per row. Teams: totals and notes; a team
 * opens its panel in a dialog, to record outside a match. Types: the types list. */
export function ViolationsRoute() {
  const { t } = useTranslation();
  const formatTime = useViolationTimeFormat();
  const [matchId, setMatchId] = useState("");
  const data = useViolationsAdmin(matchId === "" ? null : Number(matchId));
  const activeSessionId = useEvent().data?.active_session_id ?? null;
  const [tab, setTab] = useState<Tab>("entries");
  const [team, setTeam] = useState("");
  const [typeId, setTypeId] = useState("");
  const [level, setLevel] = useState("");
  const [sessionId, setSessionId] = useState("");
  const [deleting, setDeleting] = useState<ViolationEntry | null>(null);
  const [editing, setEditing] = useState<number | null>(null);
  const [editingNote, setEditingNote] = useState<number | null>(null);
  const [deletingNote, setDeletingNote] = useState<TeamNote | null>(null);
  const [teamDialog, setTeamDialog] = useState<number | null>(null);
  const [error, setError] = useState<string | null>(null);
  const idPrefix = useId();
  const tabRefs = useRef<Record<Tab, HTMLButtonElement | null>>({ entries: null, teams: null, types: null });

  const teamById = useMemo(() => new Map((data.teams ?? []).map((row) => [row.id, row])), [data.teams]);
  const label = (teamId: number) => teamById.get(teamId)?.number ?? String(teamId);
  const matchLabel = new Map(data.matches.map((match) => [match.id, match.label]));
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
  const totalsById = new Map((data.totals ?? []).map((row) => [row.team_id, row]));
  const teamRows = [...data.teams]
    .filter((row) => matchesTeam(row.id))
    .sort((a, b) => a.number.localeCompare(b.number, undefined, { numeric: true }));
  const notes = data.notes.filter((note) => matchesTeam(note.team_id));
  const activeTypes = data.types.filter((type) => !type.archived);
  const archivedTypes = data.types.filter((type) => type.archived);
  // The Match filter offers the chosen session's matches, else every session's, grouped.
  const matchSessions = (data.sessions ?? []).filter((session) => !sessionId || String(session.id) === sessionId);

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

  function onTabKey(event: KeyboardEvent<HTMLDivElement>) {
    const step = event.key === "ArrowRight" ? 1 : event.key === "ArrowLeft" ? -1 : 0;
    if (step === 0) return;
    event.preventDefault();
    const next = TABS[(TABS.indexOf(tab) + step + TABS.length) % TABS.length];
    setTab(next);
    tabRefs.current[next]?.focus();
  }

  const teamSearch = (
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
  );

  return (
    <div className="violations-page">
      <h1>{t("violations.page.title")}</h1>
      {error && <p className="alert alert-danger" role="alert">{error}</p>}

      <div className="division-tabs" role="tablist" aria-label={t("violations.page.title")} onKeyDown={onTabKey}>
        {TABS.map((id) => (
          <button
            key={id}
            ref={(element) => {
              tabRefs.current[id] = element;
            }}
            type="button"
            role="tab"
            id={`${idPrefix}-tab-${id}`}
            aria-selected={tab === id}
            aria-controls={`${idPrefix}-panel`}
            tabIndex={tab === id ? 0 : -1}
            className="division-tabs__tab"
            onClick={() => setTab(id)}
          >
            {t(`violations.page.tabs.${id}`)}
          </button>
        ))}
      </div>

      <div role="tabpanel" id={`${idPrefix}-panel`} aria-labelledby={`${idPrefix}-tab-${tab}`}>
        {tab === "entries" && (
          <>
            <section className="panel" aria-label={t("violations.page.filters")}>
              <div className="form-actions">
                {teamSearch}
                <label className="field">
                  <span className="field__label">{t("violations.page.match")}</span>
                  <select className="select" value={matchId} onChange={(event) => setMatchId(event.target.value)}>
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
                  <select
                    className="select"
                    value={sessionId}
                    onChange={(event) => {
                      setSessionId(event.target.value);
                      setMatchId("");
                    }}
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
                            teamLabel={label(entry.team_id)}
                            types={data.types!}
                            pending={data.updateEntry.isPending}
                            onSave={(body) => void save(entry, body)}
                            onCancel={() => setEditing(null)}
                          />
                        ) : (
                          <tr key={entry.id}>
                            <td className="violations-entries__time">{formatTime(entry.recorded_at)}</td>
                            <td>{match}</td>
                            <td>{label(entry.team_id)}</td>
                            <td>{t(`violations.level.${entry.level}`)}</td>
                            <td>{entry.type_label ?? ""}</td>
                            <td>{entry.note ?? ""}</td>
                            <td>{entry.recorded_by}</td>
                            <td className="table__actions">
                              <RowMenu
                                label={t("violations.page.rowMenu", { team: label(entry.team_id) })}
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
          </>
        )}

        {tab === "teams" && (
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
                              <button type="button" className="btn btn-small" onClick={() => setTeamDialog(row.id)}>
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
          </>
        )}

        {tab === "types" && <TypesPanel active={activeTypes} archived={archivedTypes} patch={data.patchType} />}
      </div>

      {teamDialog !== null && (
        <TeamsViolationsDialog
          teamId={teamDialog}
          sessionId={activeSessionId}
          totals={data.totals}
          onClose={() => setTeamDialog(null)}
        />
      )}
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
