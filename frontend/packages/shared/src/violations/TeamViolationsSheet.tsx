import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import type { InspectionItem } from "../inspection/types";
import type { ScoresheetTranslate } from "../scoresheet";
import type { ViolationsApi } from "./api";
import { InspectionReadOnly } from "./InspectionReadOnly";
import { currentCounts, orderTypesByUse, ordinalSuffix } from "./order";
import type {
  Escalation,
  InspectionReadOnlyDetail,
  TeamNote,
  ViolationEntry,
  ViolationLevel,
  ViolationTeam,
  ViolationType,
} from "./types";

interface Props {
  team: ViolationTeam;
  matchId: number | null;
  /** The match's session, else the active one; null hides the Inspection view. */
  sessionId: number | null;
  canRecord: boolean;
  api: ViolationsApi;
  /** Called after every successful write so the host can refresh its queries. */
  onChanged: () => void;
  onClose: () => void;
  t: ScoresheetTranslate;
  formatTime: (iso: string) => string;
}

type Panel =
  | { kind: "major" }
  | { kind: "yellow" }
  | { kind: "newType" }
  | { kind: "note" }
  | { kind: "edit"; entry: ViolationEntry }
  | { kind: "editNote"; note: TeamNote };

interface Toast {
  violationId: number;
  typeLabel: string;
}

interface Prompt {
  violationId: number;
  escalation: Escalation;
}

const UNDO_MS = 5000;
/** The server's refusal for a new entry with an archived type. */
const ARCHIVED_DETAIL = "That type is archived.";

function statusOf(error: unknown): number | null {
  const status = (error as { status?: unknown } | null)?.status;
  return typeof status === "number" ? status : null;
}

function detailOf(error: unknown): string | null {
  const detail = (error as { body?: { detail?: unknown } | null } | null)?.body?.detail;
  return typeof detail === "string" ? detail : null;
}

/** The button order: kept from when the sheet opened so a button never moves
 * under the referee's finger. Archived types drop out and new ones go last. */
function nextOrder(previous: number[] | null, types: ViolationType[], entries: ViolationEntry[]): number[] {
  if (previous === null) return orderTypesByUse(types, entries).map((type) => type.id);
  const active = types.filter((type) => !type.archived);
  const activeIds = new Set(active.map((type) => type.id));
  const kept = previous.filter((id) => activeIds.has(id));
  const added = active
    .filter((type) => !kept.includes(type.id))
    .sort((a, b) => a.label.localeCompare(b.label))
    .map((type) => type.id);
  return [...kept, ...added];
}

function existingTypeOf(error: unknown): ViolationType | null {
  const body = (error as { body?: { type?: ViolationType } | null } | null)?.body;
  return body?.type ?? null;
}

export function TeamViolationsSheet({ team, matchId, sessionId, canRecord, api, onChanged, onClose, t, formatTime }: Props) {
  const [types, setTypes] = useState<ViolationType[]>([]);
  const [entries, setEntries] = useState<ViolationEntry[]>([]);
  const [notes, setNotes] = useState<TeamNote[]>([]);
  const [loaded, setLoaded] = useState(false);
  const [panel, setPanel] = useState<Panel | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [toast, setToast] = useState<Toast | null>(null);
  const [prompt, setPrompt] = useState<Prompt | null>(null);
  const [view, setView] = useState<"main" | "inspection">("main");
  const [confirmDelete, setConfirmDelete] = useState<string | null>(null);
  const [order, setOrder] = useState<number[] | null>(null);
  // One write at a time: a second tap while one is in flight does nothing.
  const [busy, setBusy] = useState(false);
  const busyRef = useRef(false);

  const reload = useCallback(async () => {
    try {
      const [nextTypes, nextEntries, nextNotes] = await Promise.all([
        api.listTypes(),
        api.listViolations({}),
        api.listNotes(team.id),
      ]);
      setTypes(nextTypes);
      setEntries(nextEntries);
      setOrder((previous) => nextOrder(previous, nextTypes, nextEntries));
      setNotes(nextNotes);
    } catch {
      setError(t("violations.loadFailed"));
    } finally {
      setLoaded(true);
    }
  }, [api, team.id, t]);

  useEffect(() => {
    void reload();
  }, [reload]);

  useEffect(() => {
    if (!toast) return undefined;
    const timer = setTimeout(() => setToast(null), UNDO_MS);
    return () => clearTimeout(timer);
  }, [toast]);

  const ordered = useMemo(() => {
    const byId = new Map(types.map((type) => [type.id, type]));
    return (order ?? []).flatMap((id) => {
      const type = byId.get(id);
      return type && !type.archived ? [type] : [];
    });
  }, [types, order]);
  const history = useMemo(() => entries.filter((e) => e.team_id === team.id), [entries, team.id]);
  const counts = useMemo(() => currentCounts(entries, team.id), [entries, team.id]);
  const teamLabel = team.number;

  /** Runs a write; true when it succeeded. A failure shows the retry message and changes nothing else. */
  async function attempt(write: () => Promise<void>): Promise<boolean> {
    if (busyRef.current) return false;
    busyRef.current = true;
    setBusy(true);
    setError(null);
    try {
      await write();
      onChanged();
      void reload();
      return true;
    } catch (err) {
      if (statusOf(err) === 422 && detailOf(err) === ARCHIVED_DETAIL) {
        setError(ARCHIVED_DETAIL);
        void reload();
      } else {
        setError(t("violations.notSaved"));
      }
      return false;
    } finally {
      busyRef.current = false;
      setBusy(false);
    }
  }

  function recordMinor(type: ViolationType) {
    void attempt(async () => {
      const result = await api.record({ team_id: team.id, level: "minor", type_id: type.id, match_id: matchId });
      setToast({ violationId: result.violation.id, typeLabel: type.label });
      setPrompt(result.escalation ? { violationId: result.violation.id, escalation: result.escalation } : null);
    });
  }

  function undo() {
    if (!toast) return;
    const { violationId } = toast;
    void attempt(async () => {
      await api.remove(violationId);
      setToast(null);
      setPrompt((current) => (current?.violationId === violationId ? null : current));
    });
  }

  async function makeMajor() {
    if (!prompt || busyRef.current) return;
    const { escalation } = prompt;
    busyRef.current = true;
    setBusy(true);
    setError(null);
    try {
      await api.record({
        team_id: team.id,
        level: "major",
        type_id: escalation.type_id,
        match_id: matchId,
        escalated_from_count: escalation.count,
      });
    } catch (err) {
      if (statusOf(err) !== 409) {
        setError(t("violations.notSaved"));
        return;
      }
    } finally {
      busyRef.current = false;
      setBusy(false);
    }
    setPrompt(null);
    setToast(null);
    onChanged();
    void reload();
  }

  async function saveLevelForm(level: ViolationLevel, typeId: number | null, note: string): Promise<boolean> {
    return attempt(async () => {
      await api.record({ team_id: team.id, level, type_id: typeId, match_id: matchId, note: note.trim() || null });
      setPanel(null);
    });
  }

  async function saveNewType(label: string): Promise<boolean> {
    return attempt(async () => {
      let type: ViolationType;
      try {
        type = await api.createType({ label });
      } catch (err) {
        const existing = statusOf(err) === 409 ? existingTypeOf(err) : null;
        if (!existing) throw err;
        type = existing;
      }
      const result = await api.record({ team_id: team.id, level: "minor", type_id: type.id, match_id: matchId });
      setToast({ violationId: result.violation.id, typeLabel: type.label });
      setPrompt(result.escalation ? { violationId: result.violation.id, escalation: result.escalation } : null);
      setPanel(null);
    });
  }


  function escalationText(esc: Escalation): string {
    const n = esc.count;
    return t("violations.escalation.prompt", {
      ordinal: t("violations.ordinal", { n, suffix: ordinalSuffix(n) }),
      type: esc.type_label,
      team: teamLabel,
    });
  }

  if (view === "inspection" && sessionId !== null) {
    return (
      <section className="violations-sheet">
        <InspectionView team={team} sessionId={sessionId} api={api} t={t} formatTime={formatTime} onBack={() => setView("main")} />
      </section>
    );
  }

  return (
    <section className="violations-sheet">
      <header className="violations-sheet__header">
        <h2>{t("violations.sheet.title", { number: team.number, name: team.name })}</h2>
        <button type="button" className="violations-btn" onClick={onClose}>
          {t("violations.close")}
        </button>
      </header>

      {error ? (
        <p role="alert" className="violations-error">
          {error}
        </p>
      ) : null}

      {prompt ? (
        <div className="violations-prompt" role="group">
          <p>{escalationText(prompt.escalation)}</p>
          <div className="violations-row">
            <button type="button" className="violations-btn violations-btn--primary" disabled={busy} onClick={() => void makeMajor()}>
              {t("violations.escalation.makeMajor")}
            </button>
            <button type="button" className="violations-btn" onClick={() => setPrompt(null)}>
              {t("violations.escalation.keepMinor")}
            </button>
          </div>
        </div>
      ) : null}

      {toast ? (
        <div className="violations-toast" role="status">
          <span>{t("violations.undo.label", { type: toast.typeLabel })}</span>
          <button type="button" className="violations-btn" disabled={busy} onClick={undo}>
            {t("violations.undo.button")}
          </button>
        </div>
      ) : null}

      {!loaded ? <p>{t("violations.sheet.loading")}</p> : null}

      {canRecord && loaded ? (
        <div className="violations-record">
          {ordered.length === 0 ? <p>{t("violations.sheet.noTypes")}</p> : null}
          <div className="violations-types">
            {ordered.map((type) => (
              <button
                key={type.id}
                type="button"
                data-testid="violation-type-button"
                className="violations-btn violations-btn--type"
                disabled={busy}
                onClick={() => recordMinor(type)}
              >
                {t("violations.match.minor", { label: type.label, count: counts.get(type.id) ?? 0, threshold: type.threshold })}
              </button>
            ))}
          </div>
          <div className="violations-row">
            <button type="button" className="violations-btn" onClick={() => setPanel({ kind: "major" })}>
              {t("violations.sheet.major")}
            </button>
            <button type="button" className="violations-btn" onClick={() => setPanel({ kind: "yellow" })}>
              {t("violations.sheet.yellowCard")}
            </button>
            <button type="button" className="violations-btn" onClick={() => setPanel({ kind: "newType" })}>
              {t("violations.sheet.newType")}
            </button>
            <button type="button" className="violations-btn" onClick={() => setPanel({ kind: "note" })}>
              {t("violations.sheet.addNote")}
            </button>
          </div>
        </div>
      ) : null}

      {panel && (panel.kind === "major" || panel.kind === "yellow") ? (
        <LevelForm
          key={panel.kind}
          level={panel.kind === "major" ? "major" : "yellow_card"}
          types={ordered}
          onSave={(typeId, note) => saveLevelForm(panel.kind === "major" ? "major" : "yellow_card", typeId, note)}
          onCancel={() => setPanel(null)}
          busy={busy}
          t={t}
        />
      ) : null}
      {panel?.kind === "newType" ? <NewTypeForm onSave={saveNewType} onCancel={() => setPanel(null)} busy={busy} t={t} /> : null}
      {panel?.kind === "note" ? (
        <NoteForm
          initial=""
          onSave={(text) => attempt(async () => { await api.addNote(team.id, { text, match_id: matchId }); setPanel(null); })}
          onCancel={() => setPanel(null)}
          busy={busy}
          t={t}
        />
      ) : null}

      {sessionId !== null ? (
        <button type="button" className="violations-btn" onClick={() => setView("inspection")}>
          {t("violations.sheet.inspection")}
        </button>
      ) : null}

      <h3>{t("violations.sheet.history")}</h3>
      {loaded && history.length === 0 ? <p>{t("violations.sheet.historyEmpty")}</p> : null}
      <ul className="violations-history" aria-label={t("violations.sheet.history")}>
        {history.map((entry) => {
          const key = `v${entry.id}`;
          if (panel?.kind === "edit" && panel.entry.id === entry.id) {
            return (
              <li key={key}>
                <EditForm
                  entry={entry}
                  types={types.filter((ty) => !ty.archived || ty.id === entry.type_id)}
                  onSave={(body) => attempt(async () => { await api.update(entry.id, body); setPanel(null); })}
                  onCancel={() => setPanel(null)}
                  busy={busy}
                  t={t}
                />
              </li>
            );
          }
          return (
            <li key={key} className={`violations-history__row violations-history__row--${entry.level}`}>
              <span className="violations-history__level">{t(`violations.level.${entry.level}`)}</span>
              {entry.type_label ? <span className="violations-history__type"> {entry.type_label}</span> : null}
              {entry.note ? <span className="violations-history__note"> {entry.note}</span> : null}
              <span className="violations-history__by">
                {" "}
                {t("violations.form.recordedBy", { by: entry.recorded_by, time: formatTime(entry.recorded_at) })}
              </span>
              {canRecord && entry.can_edit ? (
                confirmDelete === key ? (
                  <span className="violations-row">
                    {t("violations.form.deleteConfirm")}
                    <button
                      type="button"
                      className="violations-btn violations-btn--danger"
                      disabled={busy}
                      onClick={() => attempt(async () => { await api.remove(entry.id); setConfirmDelete(null); })}
                    >
                      {t("violations.form.deleteYes")}
                    </button>
                    <button type="button" className="violations-btn" onClick={() => setConfirmDelete(null)}>
                      {t("violations.form.keep")}
                    </button>
                  </span>
                ) : (
                  <span className="violations-row">
                    <button type="button" className="violations-btn" onClick={() => setPanel({ kind: "edit", entry })}>
                      {t("violations.form.edit")}
                    </button>
                    <button type="button" className="violations-btn" onClick={() => setConfirmDelete(key)}>
                      {t("violations.form.delete")}
                    </button>
                  </span>
                )
              ) : null}
            </li>
          );
        })}
      </ul>

      {notes.length > 0 ? (
        <>
          <h3>{t("violations.sheet.notes")}</h3>
          <ul className="violations-notes">
            {notes.map((note) => {
              const key = `n${note.id}`;
              if (panel?.kind === "editNote" && panel.note.id === note.id) {
                return (
                  <li key={key}>
                    <NoteForm
                      initial={note.text}
                      onSave={(text) => attempt(async () => { await api.updateNote(note.id, { text }); setPanel(null); })}
                      onCancel={() => setPanel(null)}
                      busy={busy}
                      t={t}
                    />
                  </li>
                );
              }
              return (
                <li key={key} className="violations-notes__row">
                  <span>{note.text}</span>
                  <span className="violations-history__by">
                    {" "}
                    {t("violations.form.recordedBy", { by: note.recorded_by, time: formatTime(note.recorded_at) })}
                  </span>
                  {canRecord && note.can_edit ? (
                    confirmDelete === key ? (
                      <span className="violations-row">
                        {t("violations.form.deleteConfirm")}
                        <button
                          type="button"
                          className="violations-btn violations-btn--danger"
                          disabled={busy}
                          onClick={() => attempt(async () => { await api.removeNote(note.id); setConfirmDelete(null); })}
                        >
                          {t("violations.form.deleteYes")}
                        </button>
                        <button type="button" className="violations-btn" onClick={() => setConfirmDelete(null)}>
                          {t("violations.form.keep")}
                        </button>
                      </span>
                    ) : (
                      <span className="violations-row">
                        <button type="button" className="violations-btn" onClick={() => setPanel({ kind: "editNote", note })}>
                          {t("violations.form.edit")}
                        </button>
                        <button type="button" className="violations-btn" onClick={() => setConfirmDelete(key)}>
                          {t("violations.form.delete")}
                        </button>
                      </span>
                    )
                  ) : null}
                </li>
              );
            })}
          </ul>
        </>
      ) : null}
    </section>
  );
}

function LevelForm({
  level, types, onSave, onCancel, busy, t,
}: {
  level: "major" | "yellow_card";
  types: ViolationType[];
  onSave: (typeId: number | null, note: string) => Promise<boolean>;
  onCancel: () => void;
  busy: boolean;
  t: ScoresheetTranslate;
}) {
  const [typeId, setTypeId] = useState<string>("");
  const [note, setNote] = useState("");
  const required = level === "major";
  const canSave = (!required || typeId !== "") && !busy;
  return (
    <form
      className="violations-form"
      onSubmit={(event) => {
        event.preventDefault();
        if (canSave) void onSave(typeId === "" ? null : Number(typeId), note);
      }}
    >
      <label>
        {t("violations.form.type")}
        <select value={typeId} onChange={(event) => setTypeId(event.target.value)}>
          <option value="">{required ? t("violations.form.chooseType") : t("violations.form.noType")}</option>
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
      <div className="violations-row">
        <button type="submit" className="violations-btn violations-btn--primary" disabled={!canSave}>
          {t("violations.form.save")}
        </button>
        <button type="button" className="violations-btn" onClick={onCancel}>
          {t("violations.form.cancel")}
        </button>
      </div>
    </form>
  );
}

function NewTypeForm({ onSave, onCancel, busy, t }: { onSave: (label: string) => Promise<boolean>; onCancel: () => void; busy: boolean; t: ScoresheetTranslate }) {
  const [label, setLabel] = useState("");
  const clean = busy ? "" : label.trim();
  return (
    <form
      className="violations-form"
      onSubmit={(event) => {
        event.preventDefault();
        if (clean) void onSave(clean);
      }}
    >
      <label>
        {t("violations.form.label")}
        <input type="text" value={label} maxLength={60} onChange={(event) => setLabel(event.target.value)} />
      </label>
      <div className="violations-row">
        <button type="submit" className="violations-btn violations-btn--primary" disabled={!clean}>
          {t("violations.form.save")}
        </button>
        <button type="button" className="violations-btn" onClick={onCancel}>
          {t("violations.form.cancel")}
        </button>
      </div>
    </form>
  );
}

function NoteForm({ initial, onSave, onCancel, busy, t }: { initial: string; onSave: (text: string) => Promise<boolean>; onCancel: () => void; busy: boolean; t: ScoresheetTranslate }) {
  const [text, setText] = useState(initial);
  const clean = busy ? "" : text.trim();
  return (
    <form
      className="violations-form"
      onSubmit={(event) => {
        event.preventDefault();
        if (clean) void onSave(clean);
      }}
    >
      <label>
        {t("violations.form.note")}
        <textarea value={text} onChange={(event) => setText(event.target.value)} maxLength={1000} rows={3} />
      </label>
      <div className="violations-row">
        <button type="submit" className="violations-btn violations-btn--primary" disabled={!clean}>
          {t("violations.form.save")}
        </button>
        <button type="button" className="violations-btn" onClick={onCancel}>
          {t("violations.form.cancel")}
        </button>
      </div>
    </form>
  );
}

function EditForm({
  entry, types, onSave, onCancel, busy, t,
}: {
  entry: ViolationEntry;
  types: ViolationType[];
  onSave: (body: { level: ViolationLevel; type_id: number | null; note: string | null }) => Promise<boolean>;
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
        if (canSave) void onSave({ level, type_id: typeId === "" ? null : Number(typeId), note: note.trim() || null });
      }}
    >
      <label>
        {t("violations.form.level")}
        <select value={level} onChange={(event) => setLevel(event.target.value as ViolationLevel)}>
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
      <div className="violations-row">
        <button type="submit" className="violations-btn violations-btn--primary" disabled={!canSave}>
          {t("violations.form.save")}
        </button>
        <button type="button" className="violations-btn" onClick={onCancel}>
          {t("violations.form.cancel")}
        </button>
      </div>
    </form>
  );
}

function InspectionView({
  team, sessionId, api, t, formatTime, onBack,
}: {
  team: ViolationTeam;
  sessionId: number;
  api: ViolationsApi;
  t: ScoresheetTranslate;
  formatTime: (iso: string) => string;
  onBack: () => void;
}) {
  const [state, setState] = useState<{ items: InspectionItem[]; detail: InspectionReadOnlyDetail } | "loading" | "failed">("loading");
  useEffect(() => {
    let live = true;
    Promise.all([api.teamInspection(sessionId, team.id), api.inspectionSettings()])
      .then(([detail, settings]) => {
        if (live) setState({ items: settings.items, detail });
      })
      .catch(() => {
        if (live) setState("failed");
      });
    return () => {
      live = false;
    };
  }, [api, sessionId, team.id]);

  return (
    <div className="violations-inspection-view">
      <button type="button" className="violations-btn" onClick={onBack}>
        {t("violations.sheet.back")}
      </button>
      {state === "loading" ? <p>{t("violations.sheet.loading")}</p> : null}
      {state === "failed" ? <p role="alert" className="violations-error">{t("violations.loadFailed")}</p> : null}
      {typeof state === "object" ? (
        state.items.length === 0 && state.detail.status === "not_started" ? (
          <p>{t("violations.inspection.off")}</p>
        ) : (
          <InspectionReadOnly team={team} items={state.items} detail={state.detail} t={t} formatTime={formatTime} />
        )
      ) : null}
    </div>
  );
}
