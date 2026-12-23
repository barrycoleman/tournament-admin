import { useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import type { InspectionItem, InspectionStatus } from "../inspection/types";
import type { ScoresheetTranslate } from "../scoresheet";
import type { ViolationsApi } from "./api";
import { isKeptMinor, type BarAction, type Question } from "./feedback";
import { InspectionReadOnly } from "./InspectionReadOnly";
import { currentCounts } from "./order";
import { matchChips } from "./rules";
import { ChipList } from "./TeamRows";
import { TypePad } from "./TypePad";
import type {
  InspectionReadOnlyDetail,
  TeamNote,
  TeamSummary,
  ViolationCreate,
  ViolationEntry,
  ViolationLevel,
  ViolationTeam,
  ViolationType,
} from "./types";
import { useTeamViolations } from "./useTeamViolations";
import { useViolationTypes, type ViolationTypesState } from "./useViolationTypes";

export interface TeamPanelProps {
  team: ViolationTeam;
  matchId: number | null;
  /** The match's session, else the active one; null hides the inspection link. */
  sessionId: number | null;
  canRecord: boolean;
  api: ViolationsApi;
  t: ScoresheetTranslate;
  /** The caller's time format (time only for today, date and time otherwise). */
  formatTime: (iso: string) => string;
  /** Match labels by id, for history rows ("Q4"). */
  matchLabels: Record<number, string>;
  inspectionStatus: InspectionStatus | null;
  /** Dispatches into the workspace's feedback bar. */
  onFeedback(action: BarAction): void;
  /** A minor reached its threshold: the workspace asks the question. */
  onEscalation(question: Question): void;
  /** Called after every successful write so the host can refresh its queries. */
  onChanged(): void;
  /** Bumped by the workspace after a write it made (an Undo, a major from the bar): reloads this team. */
  refreshKey?: number;
  /** Changes when the host's live data for this team changes (another device's write): reloads this team. */
  liveKey?: string;
  /** Bumped by the workspace to open the note form (the bar's "Add note"). */
  openNoteKey?: number;
  /** Types and pad order held by the caller (the workspace), so the order stays fixed
   * across team switches; without it the panel reads and orders the types itself. */
  typeState?: ViolationTypesState;
  /** Set by the panel to a function that closes its innermost open part (a form, an
   * open history row, major mode, the inspection view) and returns false when nothing
   * was open: Esc in the admin's dialog steps back with it. */
  backRef?: { current: (() => boolean) | null };
}

type Form = "yellow" | "newType" | "note";

/** The server's refusal for a new entry with an archived type. */
const ARCHIVED_DETAIL = "That type is archived.";

let tempIds = 0;
function nextTempId(): number {
  tempIds -= 1;
  return tempIds;
}

function statusOf(error: unknown): number | null {
  const status = (error as { status?: unknown } | null)?.status;
  return typeof status === "number" ? status : null;
}

function detailOf(error: unknown): string | null {
  const detail = (error as { body?: { detail?: unknown } | null } | null)?.body?.detail;
  return typeof detail === "string" ? detail : null;
}

function existingTypeOf(error: unknown): ViolationType | null {
  const body = (error as { body?: { type?: ViolationType } | null } | null)?.body;
  return body?.type ?? null;
}

/** Runs only after the value changes from the one it started with. */
function useOnChange(value: number | undefined, effect: () => void) {
  const first = useRef(value);
  const effectRef = useRef(effect);
  effectRef.current = effect;
  useEffect(() => {
    if (value === first.current) return;
    first.current = value;
    effectRef.current();
  }, [value]);
}

type HistoryItem =
  | { key: string; at: string; kind: "entry"; entry: ViolationEntry }
  | { key: string; at: string; kind: "note"; note: TeamNote };

/** The selected team: its type pad, secondary actions, inline forms and history. */
export function TeamPanel({
  team,
  matchId,
  sessionId,
  canRecord,
  api,
  t,
  formatTime,
  matchLabels,
  inspectionStatus,
  onFeedback,
  onEscalation,
  onChanged,
  refreshKey,
  liveKey,
  openNoteKey,
  typeState,
  backRef,
}: TeamPanelProps) {
  const { entries, notes, loadFailed, addOptimistic, replace, drop, reload } = useTeamViolations(api, team.id);
  // The workspace holds the types and the pad order, so the order survives a team switch.
  const ownTypes = useViolationTypes(api, typeState === undefined);
  const { types, order, failed: typesFailed, reload: reloadTypes } = typeState ?? ownTypes;
  const [mode, setMode] = useState<"minor" | "major">("minor");
  const [form, setForm] = useState<Form | null>(null);
  const [view, setView] = useState<"main" | "inspection">("main");
  const [openRow, setOpenRow] = useState<string | null>(null);
  const [editing, setEditing] = useState<string | null>(null);
  const [confirmDelete, setConfirmDelete] = useState<string | null>(null);
  // One write at a time: a tap while one is in flight does nothing.
  const [busy, setBusy] = useState(false);
  const busyRef = useRef(false);
  const teamLabel = team.number;

  // A new team starts with a clean panel.
  useEffect(() => {
    setMode("minor");
    setForm(null);
    setView("main");
    setOpenRow(null);
    setEditing(null);
    setConfirmDelete(null);
  }, [team.id]);

  function stepBack(): boolean {
    if (editing !== null || confirmDelete !== null) {
      setEditing(null);
      setConfirmDelete(null);
      return true;
    }
    if (openRow !== null) {
      setOpenRow(null);
      return true;
    }
    if (form !== null) {
      setForm(null);
      return true;
    }
    if (mode === "major") {
      setMode("minor");
      return true;
    }
    if (view === "inspection") {
      setView("main");
      return true;
    }
    return false;
  }
  // Each render hands the current stepBack to the caller.
  useLayoutEffect(() => {
    if (!backRef) return;
    backRef.current = stepBack;
    return () => {
      backRef.current = null;
    };
  });

  useOnChange(refreshKey, () => {
    void reload();
    void reloadTypes();
  });
  // A team switch reads the new team anyway: only a change for the same team reloads.
  const lastLive = useRef({ teamId: team.id, liveKey });
  useEffect(() => {
    const last = lastLive.current;
    lastLive.current = { teamId: team.id, liveKey };
    if (last.teamId === team.id && last.liveKey !== liveKey) void reload();
  }, [team.id, liveKey, reload]);
  useOnChange(openNoteKey, () => {
    if (!canRecord) return;
    setView("main");
    setMode("minor");
    setForm("note");
  });

  const ordered = useMemo(() => {
    const byId = new Map((types ?? []).map((type) => [type.id, type]));
    return (order ?? []).flatMap((id) => {
      const type = byId.get(id);
      return type && !type.archived ? [type] : [];
    });
  }, [types, order]);
  const counts = useMemo(() => currentCounts(entries ?? [], team.id), [entries, team.id]);
  const majors = useMemo(() => {
    const result = new Map<number, number>();
    for (const e of entries ?? []) {
      if (e.level === "major" && e.type_id !== null) result.set(e.type_id, (result.get(e.type_id) ?? 0) + 1);
    }
    return result;
  }, [entries]);
  // The scorer's summary: the same chips as the team's row, from this panel's own entries.
  const chips = useMemo(() => {
    const byId = new Map((types ?? []).map((type) => [type.id, type]));
    const labelOf = (typeId: number) =>
      byId.get(typeId)?.label ?? (entries ?? []).find((e) => e.type_id === typeId)?.type_label ?? "";
    const summary: TeamSummary = {
      team_id: team.id,
      minors: [...counts].flatMap(([typeId, count]) => {
        const type = byId.get(typeId);
        return type ? [{ type_id: typeId, label: type.label, count, total: count, threshold: type.threshold }] : [];
      }),
      majors: [...majors].map(([typeId, count]) => ({ type_id: typeId, label: labelOf(typeId), count })),
      yellow_cards: (entries ?? []).filter((e) => e.level === "yellow_card").length,
      latest_note: null,
      note_count: 0,
    };
    return matchChips(summary);
  }, [types, entries, counts, majors, team.id]);
  const sortedNotes = useMemo(
    () => [...(notes ?? [])].sort((a, b) => b.recorded_at.localeCompare(a.recorded_at) || b.id - a.id),
    [notes],
  );
  const history = useMemo<HistoryItem[]>(() => {
    const items: HistoryItem[] = [
      ...(entries ?? []).map((entry) => ({ key: `v${entry.id}`, at: entry.recorded_at, kind: "entry" as const, entry })),
      ...sortedNotes.map((note) => ({ key: `n${note.id}`, at: note.recorded_at, kind: "note" as const, note })),
    ];
    return items.sort((a, b) => b.at.localeCompare(a.at) || b.key.localeCompare(a.key));
  }, [entries, sortedNotes]);

  function reasonOf(error: unknown): string {
    const status = statusOf(error);
    if (status === null || status === 0) return t("violations.feedback.noConnection");
    const detail = detailOf(error);
    if (detail === ARCHIVED_DETAIL) {
      void reloadTypes();
      return t("violations.feedback.archived");
    }
    return detail ?? t("violations.feedback.serverError");
  }

  /** Runs one write; a failure goes to the bar with a Retry that sends it once more. */
  async function attempt(what: string, write: () => Promise<void>): Promise<boolean> {
    if (busyRef.current) return false;
    busyRef.current = true;
    setBusy(true);
    try {
      await write();
      onFeedback({ type: "clearError" });
      return true;
    } catch (error) {
      let used = false;
      const retry = () => {
        if (used || busyRef.current) return;
        used = true;
        void attempt(what, write);
      };
      onFeedback({ type: "show", message: { kind: "error", what, reason: reasonOf(error), retry } });
      return false;
    } finally {
      busyRef.current = false;
      setBusy(false);
    }
  }

  /** Records an entry at once on screen, then saves it; rolls it back if the save fails. */
  function entryWrite(body: ViolationCreate, typeLabel: string | null): () => Promise<void> {
    return async () => {
      const tempId = nextTempId();
      addOptimistic({
        id: tempId,
        team_id: body.team_id,
        level: body.level,
        type_id: body.type_id ?? null,
        type_label: typeLabel,
        match_id: body.match_id ?? null,
        session_id: sessionId,
        note: body.note ?? null,
        recorded_by: "",
        recorded_at: new Date().toISOString(),
        can_edit: false,
      });
      let result;
      try {
        result = await api.record(body);
      } catch (error) {
        drop(tempId);
        if (body.level === "major" && body.escalated_from_count != null && statusOf(error) === 409) {
          onFeedback({ type: "show", message: { kind: "already" } });
          void reload();
          return;
        }
        throw error;
      }
      replace(tempId, result.violation);
      const shownLabel = typeLabel ?? t("violations.level.yellow_card");
      if (body.level === "major") {
        onFeedback({
          type: "show",
          message: { kind: "major", entryId: result.violation.id, teamId: team.id, teamLabel, typeLabel: shownLabel },
        });
      } else {
        onFeedback({
          type: "show",
          message: { kind: "recorded", entryId: result.violation.id, teamLabel, typeLabel: shownLabel },
        });
      }
      const esc = result.escalation;
      if (esc && !isKeptMinor(body.team_id, esc.type_id, esc.count)) {
        onEscalation({ teamId: body.team_id, teamLabel, escalation: esc });
      }
      onChanged();
      void reload();
    };
  }

  function whatFor(typeLabel: string): string {
    return t("violations.feedback.what", { type: typeLabel, team: teamLabel });
  }

  function tapType(type: ViolationType) {
    if (busyRef.current) return;
    if (mode === "major") {
      setMode("minor");
      const count = counts.get(type.id) ?? 0;
      const body: ViolationCreate = { team_id: team.id, level: "major", type_id: type.id, match_id: matchId };
      if (count >= 1) body.escalated_from_count = count;
      void attempt(whatFor(type.label), entryWrite(body, type.label));
      return;
    }
    void attempt(
      whatFor(type.label),
      entryWrite({ team_id: team.id, level: "minor", type_id: type.id, match_id: matchId }, type.label),
    );
  }

  function saveYellow(reason: string) {
    setForm(null);
    void attempt(
      whatFor(t("violations.level.yellow_card")),
      entryWrite({ team_id: team.id, level: "yellow_card", match_id: matchId, note: reason.trim() || null }, null),
    );
  }

  function saveNewType(label: string, threshold: number) {
    setForm(null);
    void attempt(whatFor(label), async () => {
      let type: ViolationType;
      try {
        type = await api.createType({ label, threshold });
      } catch (error) {
        const existing = statusOf(error) === 409 ? existingTypeOf(error) : null;
        if (!existing) throw error;
        type = existing;
      }
      await reloadTypes();
      await entryWrite({ team_id: team.id, level: "minor", type_id: type.id, match_id: matchId }, type.label)();
    });
  }

  /** A plain write (notes, edits, deletes): no optimistic copy, then reload this team. */
  function plainWrite(write: () => Promise<void>): () => Promise<void> {
    return async () => {
      await write();
      onChanged();
      void reload();
    };
  }

  function saveNote(text: string) {
    setForm(null);
    void attempt(
      t("violations.feedback.noteWhat", { team: teamLabel }),
      plainWrite(async () => {
        await api.addNote(team.id, { text, match_id: matchId });
      }),
    );
  }

  const editWhat = t("violations.feedback.editWhat", { team: teamLabel });
  const deleteWhat = t("violations.feedback.deleteWhat", { team: teamLabel });

  function closeRow() {
    setOpenRow(null);
    setEditing(null);
    setConfirmDelete(null);
  }

  if (view === "inspection" && sessionId !== null) {
    return (
      <section className="violations-panel">
        <PanelTitle team={team} t={t} />
        <InspectionView
          team={team}
          sessionId={sessionId}
          api={api}
          t={t}
          formatTime={formatTime}
          backLabel={t("violations.panel.back", { team: teamLabel })}
          onBack={() => setView("main")}
        />
      </section>
    );
  }

  const latestNote = sortedNotes[0] ?? null;
  const loaded = entries !== undefined && notes !== undefined && types !== undefined;
  const failed = !loaded && (loadFailed || typesFailed);

  function historyText(item: HistoryItem): string {
    const parts: string[] = [];
    const matchIdOf = item.kind === "entry" ? item.entry.match_id : item.note.match_id;
    if (matchIdOf !== null && matchLabels[matchIdOf]) parts.push(matchLabels[matchIdOf]);
    parts.push(formatTime(item.at));
    if (item.kind === "entry") {
      parts.push(t(`violations.level.${item.entry.level}`));
      if (item.entry.type_label) parts.push(item.entry.type_label);
      if (item.entry.recorded_by) parts.push(item.entry.recorded_by);
    } else {
      parts.push(t("violations.history.note"));
      parts.push(item.note.text);
      if (item.note.recorded_by) parts.push(item.note.recorded_by);
    }
    return parts.join(t("violations.history.separator"));
  }

  function historyRow(item: HistoryItem) {
    const editable =
      canRecord && (item.kind === "entry" ? item.entry.can_edit && item.entry.id > 0 : item.note.can_edit);
    const open = editable && openRow === item.key;
    if (open && editing === item.key) {
      return (
        <li key={item.key} className="violations-history__item">
          {item.kind === "entry" ? (
            <EditForm
              entry={item.entry}
              types={(types ?? []).filter((ty) => !ty.archived || ty.id === item.entry.type_id)}
              onSave={(body) => {
                closeRow();
                void attempt(editWhat, plainWrite(async () => { await api.update(item.entry.id, body); }));
              }}
              onCancel={() => setEditing(null)}
              busy={busy}
              t={t}
            />
          ) : (
            <NoteForm
              initial={item.note.text}
              onSave={(text) => {
                closeRow();
                void attempt(editWhat, plainWrite(async () => { await api.updateNote(item.note.id, { text }); }));
              }}
              onCancel={() => setEditing(null)}
              busy={busy}
              t={t}
            />
          )}
        </li>
      );
    }
    const text = historyText(item);
    const entryNote = item.kind === "entry" && item.entry.note ? item.entry.note : null;
    const rowClass = `violations-history__row violations-history__row--${item.kind === "entry" ? item.entry.level : "note"}`;
    const body = (
      <>
        <span className="violations-history__text">{text}</span>
        {entryNote ? <span className="violations-history__note">{entryNote}</span> : null}
      </>
    );
    return (
      <li key={item.key} className="violations-history__item">
        {editable ? (
          <button
            type="button"
            className={rowClass}
            aria-expanded={open}
            onClick={() => {
              setEditing(null);
              setConfirmDelete(null);
              setOpenRow(open ? null : item.key);
            }}
          >
            {body}
          </button>
        ) : (
          <div className={rowClass}>{body}</div>
        )}
        {open ? (
          confirmDelete === item.key ? (
            <div className="violations-row violations-history__actions">
              <span>{t("violations.form.deleteConfirm")}</span>
              <button
                type="button"
                className="violations-btn violations-btn--danger"
                disabled={busy}
                onClick={() => {
                  closeRow();
                  if (item.kind === "entry") {
                    const id = item.entry.id;
                    void attempt(
                      deleteWhat,
                      plainWrite(async () => {
                        await api.remove(id);
                        drop(id);
                        onFeedback({ type: "expire", entryId: id });
                      }),
                    );
                  } else {
                    void attempt(deleteWhat, plainWrite(async () => { await api.removeNote(item.note.id); }));
                  }
                }}
              >
                {t("violations.form.deleteYes")}
              </button>
              <button type="button" className="violations-btn" onClick={() => setConfirmDelete(null)}>
                {t("violations.form.keep")}
              </button>
            </div>
          ) : (
            <div className="violations-row violations-history__actions">
              <button type="button" className="violations-btn" disabled={busy} onClick={() => setEditing(item.key)}>
                {t("violations.form.edit")}
              </button>
              <button type="button" className="violations-btn" disabled={busy} onClick={() => setConfirmDelete(item.key)}>
                {t("violations.form.delete")}
              </button>
            </div>
          )
        ) : null}
      </li>
    );
  }

  return (
    <section className="violations-panel">
      <header className="violations-panel__header">
        <PanelTitle team={team} t={t} />
        {sessionId !== null ? (
          <button type="button" className="violations-link violations-panel__inspection" onClick={() => setView("inspection")}>
            {inspectionStatus
              ? t("violations.panel.inspection", { status: t(`inspection.status.${inspectionStatus}`) })
              : t("violations.panel.inspectionNoStatus")}
          </button>
        ) : null}
      </header>

      {/* Always one line, so a first note never moves the pad. */}
      <p className="violations-panel__latest-note">
        {latestNote ? t("violations.panel.latestNote", { text: latestNote.text }) : "\u00A0"}
      </p>

      {failed ? (
        <p role="alert" className="violations-error">
          {t("violations.loadFailed")}
        </p>
      ) : null}
      {!loaded && !failed ? <p className="violations-panel__loading">{t("violations.sheet.loading")}</p> : null}

      {!canRecord && loaded ? (
        <div className="violations-panel__counts" role="group" aria-label={t("violations.panel.counts")}>
          {chips.length > 0 ? <ChipList chips={chips} t={t} /> : t("violations.panel.noCounts")}
        </div>
      ) : null}

      {canRecord && loaded ? (
        <div className="violations-panel__record">
          {ordered.length === 0 ? <p>{t("violations.sheet.noTypes")}</p> : null}
          <TypePad types={ordered} counts={counts} majors={majors} mode={mode} busy={busy} onTap={tapType} t={t} />
          <div className="violations-row violations-secondary">
            {mode === "major" ? (
              <button type="button" className="violations-btn violations-secondary__btn" onClick={() => setMode("minor")}>
                {t("violations.panel.cancel")}
              </button>
            ) : (
              <>
                <button
                  type="button"
                  className="violations-btn violations-secondary__btn"
                  disabled={busy}
                  onClick={() => {
                    setForm(null);
                    setMode("major");
                  }}
                >
                  {t("violations.panel.major")}
                </button>
                <SecondaryButton form="yellow" label={t("violations.panel.yellowCard")} current={form} busy={busy} onOpen={setForm} />
                <SecondaryButton form="newType" label={t("violations.panel.newType")} current={form} busy={busy} onOpen={setForm} />
                <SecondaryButton form="note" label={t("violations.panel.note")} current={form} busy={busy} onOpen={setForm} />
              </>
            )}
          </div>
          <div className="violations-panel__form-slot">
            {form === "yellow" ? <YellowCardForm onSave={saveYellow} onCancel={() => setForm(null)} busy={busy} t={t} /> : null}
            {form === "newType" ? <NewTypeForm onSave={saveNewType} onCancel={() => setForm(null)} busy={busy} t={t} /> : null}
            {form === "note" ? (
              <NoteForm initial="" onSave={saveNote} onCancel={() => setForm(null)} busy={busy} t={t} />
            ) : null}
          </div>
        </div>
      ) : null}

      {loaded ? (
        <>
          <h3 className="violations-panel__history-title">{t("violations.sheet.history")}</h3>
          {history.length === 0 ? <p>{t("violations.sheet.historyEmpty")}</p> : null}
          <ul className="violations-history" aria-label={t("violations.sheet.history")}>
            {history.map(historyRow)}
          </ul>
        </>
      ) : null}
    </section>
  );
}

function PanelTitle({ team, t }: { team: ViolationTeam; t: ScoresheetTranslate }) {
  // Focusable so the workspace can move focus here when a team is selected.
  return (
    <h2 className="violations-panel__title" tabIndex={-1}>
      {t("violations.sheet.title", { number: team.number, name: team.name })}
    </h2>
  );
}

function SecondaryButton({
  form, label, current, busy, onOpen,
}: {
  form: Form;
  label: string;
  current: Form | null;
  busy: boolean;
  onOpen: (form: Form | null) => void;
}) {
  return (
    <button
      type="button"
      className="violations-btn violations-secondary__btn"
      aria-expanded={current === form}
      disabled={busy}
      onClick={() => onOpen(current === form ? null : form)}
    >
      {label}
    </button>
  );
}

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

function YellowCardForm({ onSave, onCancel, busy, t }: { onSave: (reason: string) => void; onCancel: () => void; busy: boolean; t: ScoresheetTranslate }) {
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

function NewTypeForm({ onSave, onCancel, busy, t }: { onSave: (label: string, threshold: number) => void; onCancel: () => void; busy: boolean; t: ScoresheetTranslate }) {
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

function NoteForm({ initial, onSave, onCancel, busy, t }: { initial: string; onSave: (text: string) => void; onCancel: () => void; busy: boolean; t: ScoresheetTranslate }) {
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

function EditForm({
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

function InspectionView({
  team, sessionId, api, t, formatTime, backLabel, onBack,
}: {
  team: ViolationTeam;
  sessionId: number;
  api: ViolationsApi;
  t: ScoresheetTranslate;
  formatTime: (iso: string) => string;
  backLabel: string;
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

  const shown = typeof state === "object" && !(state.items.length === 0 && state.detail.status === "not_started");
  return (
    <div className="violations-inspection-view">
      {!shown ? (
        <button type="button" className="violations-btn violations-back" onClick={onBack}>
          {backLabel}
        </button>
      ) : null}
      {state === "loading" ? <p>{t("violations.sheet.loading")}</p> : null}
      {state === "failed" ? <p role="alert" className="violations-error">{t("violations.loadFailed")}</p> : null}
      {typeof state === "object" && !shown ? <p>{t("violations.inspection.off")}</p> : null}
      {typeof state === "object" && shown ? (
        <InspectionReadOnly
          team={team}
          items={state.items}
          detail={state.detail}
          t={t}
          formatTime={formatTime}
          backLabel={backLabel}
          onBack={onBack}
        />
      ) : null}
    </div>
  );
}
