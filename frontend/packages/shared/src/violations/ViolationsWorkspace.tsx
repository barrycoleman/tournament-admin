import {
  forwardRef,
  useCallback,
  useEffect,
  useImperativeHandle,
  useLayoutEffect,
  useReducer,
  useRef,
  useState,
} from "react";
import { createPortal } from "react-dom";
import type { InspectionStatus } from "../inspection/types";
import type { ScoresheetTranslate } from "../scoresheet";
import type { ViolationsApi } from "./api";
import {
  barReducer,
  barView,
  initialBarState,
  rememberKeptMinor,
  type BarAction,
  type Question,
} from "./feedback";
import { FeedbackBar } from "./FeedbackBar";
import { TeamPanel, type TeamPanelHandle } from "./TeamPanel";
import { TeamRows, teamOf, type WorkspaceSource } from "./TeamRows";
import type { ViolationTeam } from "./types";
import { useElementWidth } from "./useElementWidth";
import { useViolationTypes } from "./useViolationTypes";

export type { WorkspaceSource } from "./TeamRows";

/** Two panes from this workspace width (px) up; one column below. */
export const WIDE_MIN_WIDTH = 900;
/** How long a "Recorded" or "Major recorded" message stays in the bar. */
export const MESSAGE_MS = 5000;

export interface ViolationsWorkspaceProps {
  source: WorkspaceSource;
  teams: Map<number, ViolationTeam>;
  sessionId: number | null;
  canRecord: boolean;
  api: ViolationsApi;
  t: ScoresheetTranslate;
  /** The caller's time format; `formatViolationTime` is the shared one. */
  formatTime: (iso: string) => string;
  matchLabels: Record<number, string>;
  inspection: Map<number, InspectionStatus> | null;
  /** Opens with this team selected, if it is in the source. */
  initialTeamId?: number | null;
  backLabel: string;
  onBack(): void;
  /** Called after every successful write so the host can refresh its queries. */
  onChanged(): void;
  /** The host's live connection; going from false to true clears a save error. */
  connected?: boolean;
  /** For tests only: use this width instead of measuring the element (jsdom has no layout). */
  widthOverride?: number;
}

export interface ViolationsWorkspaceHandle {
  /** Leaves at once, or first asks about an open escalation question. */
  requestLeave(leave: () => void): void;
  /** Closes the selected team's innermost open part (a form, an open history row, major
   * mode, the inspection view); false when nothing was open. */
  stepBack(): boolean;
}

function statusOf(error: unknown): number | null {
  const status = (error as { status?: unknown } | null)?.status;
  return typeof status === "number" ? status : null;
}

function detailOf(error: unknown): string | null {
  const detail = (error as { body?: { detail?: unknown } | null } | null)?.body?.detail;
  return typeof detail === "string" ? detail : null;
}

function sourceHas(source: WorkspaceSource, teamId: number): boolean {
  return source.kind === "match"
    ? source.summary.teams.some((row) => row.team_id === teamId)
    : source.teams.some((team) => team.id === teamId);
}

/** The selected team's row in the host's data, as a string that changes only when the data does. */
function liveKeyOf(source: WorkspaceSource, teamId: number): string {
  const data =
    source.kind === "match"
      ? source.summary.teams.find((row) => row.team_id === teamId)?.summary
      : source.totals.get(teamId);
  return JSON.stringify(data ?? null);
}

/** One screen for a match (or for every team): the teams, the selected team's panel,
 * and a fixed feedback bar for messages, the escalation question and errors. */
export const ViolationsWorkspace = forwardRef<ViolationsWorkspaceHandle, ViolationsWorkspaceProps>(
  function ViolationsWorkspace(
    {
      source,
      teams,
      sessionId,
      canRecord,
      api,
      t,
      formatTime,
      matchLabels,
      inspection,
      initialTeamId,
      backLabel,
      onBack,
      onChanged,
      connected,
      widthOverride,
    },
    ref,
  ) {
    const rootRef = useRef<HTMLDivElement>(null);
    const panelRef = useRef<HTMLDivElement>(null);
    const measured = useElementWidth(rootRef);
    const width = widthOverride ?? measured;
    // Until the width is known the body stays empty, so the panel mounts once, in its place.
    const layout = width === null ? null : width >= WIDE_MIN_WIDTH ? "wide" : "narrow";

    const [selectedId, setSelectedId] = useState<number | null>(() =>
      initialTeamId != null && sourceHas(source, initialTeamId) ? initialTeamId : null,
    );
    const [bar, dispatch] = useReducer(barReducer, initialBarState);
    const [refreshKey, setRefreshKey] = useState(0);
    const [openNoteKey, setOpenNoteKey] = useState(0);
    const [noteFor, setNoteFor] = useState<number | null>(null);
    const [busy, setBusy] = useState(false);
    const busyRef = useRef(false);
    const [leaving, setLeaving] = useState<(() => void) | null>(null);
    const focusPanel = useRef(false);
    const panelBack = useRef<TeamPanelHandle | null>(null);
    const [steppedBack, setSteppedBack] = useState(0);
    // The selected panel's mode, inspection view and open form, as it reports them: the hint follows.
    const [panelView, setPanelView] = useState<{ mode: "minor" | "major"; inspection: boolean; form: boolean }>({
      mode: "minor",
      inspection: false,
      form: false,
    });
    // The entry whose "Recorded" message is newest, and the one that raised the open question.
    const lastRecorded = useRef<number | null>(null);
    const questionEntry = useRef<number | null>(null);

    // Narrow layout: one panel element for the workspace's life, placed right after the
    // selected row. A team switch moves it rather than remounting the panel, so a save
    // still in flight stays under the panel's one-write-at-a-time guard.
    const narrow = layout === "narrow";
    const [narrowPanel] = useState(() => {
      const element = document.createElement("div");
      element.className = "violations-workspace__panel";
      return element;
    });
    // The selected team whose row a search has hidden: its panel goes too, until it shows again.
    const [hiddenRowId, setHiddenRowId] = useState<number | null>(null);
    // Called by the rows after each of their renders (so before this workspace's own
    // layout effects, which focus the panel): puts the panel after the selected row.
    function placeNarrowPanel() {
      const row =
        narrow && selectedId !== null
          ? rootRef.current?.querySelector(`.violations-team-row[data-team-id="${selectedId}"]`)
          : null;
      if (!row) narrowPanel.remove();
      else if (row.nextSibling !== narrowPanel) row.after(narrowPanel);
      if (narrow && selectedId !== null) setHiddenRowId(row ? null : selectedId);
    }
    const panelElement = () => (narrow ? narrowPanel : panelRef.current);

    // Read once per workspace (a scorer's panel needs the labels and thresholds too).
    const typeState = useViolationTypes(api);
    const matchId = source.kind === "match" ? source.matchId : null;
    const view = barView(bar);

    // A recorded, major or "already" message expires after MESSAGE_MS; a newer message
    // cancels its timer. "Already" has no entry: the message object itself is its token.
    const transient = bar.transient;
    useEffect(() => {
      if (!transient || transient.kind === "hint" || transient.kind === "error") return;
      const action: BarAction =
        transient.kind === "already"
          ? { type: "dismiss", message: transient }
          : { type: "expire", entryId: transient.entryId };
      const timer = setTimeout(() => dispatch(action), MESSAGE_MS);
      return () => clearTimeout(timer);
    }, [transient]);

    // A reconnect clears a failed save's message (the entry can be recorded again).
    const wasConnected = useRef(connected);
    useEffect(() => {
      if (connected && wasConnected.current === false) dispatch({ type: "clearError" });
      wasConnected.current = connected;
    }, [connected]);

    // Selecting a team moves focus to its panel's heading.
    useLayoutEffect(() => {
      if (!focusPanel.current) return;
      focusPanel.current = false;
      panelElement()?.querySelector<HTMLElement>(".violations-panel__title")?.focus();
    }, [selectedId]);

    // After a step back the closed part's focus is gone: put it on the panel heading.
    useLayoutEffect(() => {
      if (steppedBack === 0) return;
      panelElement()?.querySelector<HTMLElement>(".violations-panel__title")?.focus();
    }, [steppedBack]);

    // "Add note" for another team: open the form once that team's panel is showing.
    useEffect(() => {
      if (noteFor === null || noteFor !== selectedId) return;
      setNoteFor(null);
      setOpenNoteKey((key) => key + 1);
    }, [noteFor, selectedId]);

    function select(teamId: number) {
      focusPanel.current = true;
      setSelectedId(teamId);
      if (teamId === selectedId) {
        panelElement()?.querySelector<HTMLElement>(".violations-panel__title")?.focus();
        focusPanel.current = false;
      }
    }

    const onFeedback = useCallback((action: BarAction) => {
      if (action.type === "show" && action.message.kind === "recorded") lastRecorded.current = action.message.entryId;
      dispatch(action);
      // The minor that raised the question was deleted (from the history): the question goes too.
      if (action.type === "expire" && questionEntry.current === action.entryId) {
        questionEntry.current = null;
        dispatch({ type: "answer" });
      }
    }, []);

    const onEscalation = useCallback((question: Question) => {
      // The question is the answer to that tap: it replaces its "Recorded" message.
      const entryId = lastRecorded.current;
      questionEntry.current = entryId;
      if (entryId !== null) dispatch({ type: "expire", entryId });
      dispatch({ type: "ask", question });
    }, []);

    function reasonOf(error: unknown): string {
      const status = statusOf(error);
      if (status === null || status === 0) return t("violations.feedback.noConnection");
      return detailOf(error) ?? t("violations.feedback.serverError");
    }

    /** One write of the bar's own; a failure shows in the bar with a Retry. */
    async function attempt(what: string, write: () => Promise<void>): Promise<boolean> {
      if (busyRef.current) return false;
      busyRef.current = true;
      setBusy(true);
      try {
        await write();
        dispatch({ type: "clearError" });
        return true;
      } catch (error) {
        let used = false;
        const retry = () => {
          if (used || busyRef.current) return;
          used = true;
          void attempt(what, write);
        };
        dispatch({ type: "show", message: { kind: "error", what, reason: reasonOf(error), retry } });
        return false;
      } finally {
        busyRef.current = false;
        setBusy(false);
      }
    }

    function afterWrite() {
      setRefreshKey((key) => key + 1);
      onChanged();
    }

    function undo(entryId: number, team: string) {
      void attempt(t("violations.feedback.deleteWhat", { team }), async () => {
        await api.remove(entryId);
        dispatch({ type: "expire", entryId });
        // Undoing the minor that raised the question takes the question away too.
        if (questionEntry.current === entryId) {
          questionEntry.current = null;
          dispatch({ type: "answer" });
        }
        afterWrite();
      });
    }

    /** Records the major the question offers; resolves true once the question is answered. */
    function makeMajor(question: Question): Promise<boolean> {
      const esc = question.escalation;
      return attempt(t("violations.feedback.what", { type: esc.type_label, team: question.teamLabel }), async () => {
        try {
          const result = await api.record({
            team_id: question.teamId,
            level: "major",
            type_id: esc.type_id,
            match_id: matchId,
            escalated_from_count: esc.count,
          });
          dispatch({ type: "answer" });
          dispatch({
            type: "show",
            message: {
              kind: "major",
              entryId: result.violation.id,
              teamId: question.teamId,
              teamLabel: question.teamLabel,
              typeLabel: esc.type_label,
            },
          });
        } catch (error) {
          if (statusOf(error) !== 409) throw error;
          dispatch({ type: "answer" });
          dispatch({ type: "show", message: { kind: "already" } });
        }
        questionEntry.current = null;
        afterWrite();
      });
    }

    function keepMinor(question: Question) {
      rememberKeptMinor(question.teamId, question.escalation.type_id, question.escalation.count);
      questionEntry.current = null;
      dispatch({ type: "answer" });
    }

    function addNote(teamId: number) {
      // A message can outlive its team in the list (a search, a refetch): then there is nothing to open.
      if (!sourceHas(source, teamId) || !teamOf(teams, teamId)) return;
      if (teamId !== selectedId) setSelectedId(teamId);
      setNoteFor(teamId);
    }

    const requestLeave = useCallback(
      (leave: () => void) => {
        if (bar.question === null) leave();
        else setLeaving(() => leave);
      },
      [bar.question],
    );
    const stepBack = useCallback(() => {
      if (!panelBack.current?.stepBack()) return false;
      setSteppedBack((n) => n + 1);
      return true;
    }, []);
    useImperativeHandle(ref, () => ({ requestLeave, stepBack }), [requestLeave, stepBack]);
    // A question answered some other way (a 409, an Undo) closes a pending leave too.
    useEffect(() => {
      if (bar.question === null) setLeaving(null);
    }, [bar.question]);
    // The question is drawn upward over the content: the selected pad is scrolled clear of it.
    useEffect(() => {
      if (bar.question !== null) panelBack.current?.revealPad();
    }, [bar.question]);

    const selectedTeam = selectedId === null ? null : teamOf(teams, selectedId);
    // What the host's live data says about the selected team: when another device's
    // write changes it, the panel reads that team again.
    const liveKey = selectedId === null ? undefined : liveKeyOf(source, selectedId);
    // With nothing selected, the wide layout's right pane says what to do, so the bar stays quiet.
    const placeholder = canRecord ? t("violations.workspace.hint.chooseTeam") : t("violations.workspace.hint.view");
    // A scorer has no bar: the hint is a referee's.
    let hint: string | null;
    if (!selectedTeam) hint = narrow ? placeholder : null;
    // A form in the pad's place has its own Save and Cancel: the bar says nothing meanwhile.
    else if (panelView.form) hint = null;
    else if (panelView.inspection) hint = t("violations.workspace.hint.inspection");
    else if (panelView.mode === "major") hint = t("violations.workspace.hint.recordMajor", { team: selectedTeam.number });
    else hint = t("violations.workspace.hint.record", { team: selectedTeam.number });

    const teamPanel = selectedTeam ? (
      <TeamPanel
        team={selectedTeam}
        matchId={matchId}
        sessionId={sessionId}
        canRecord={canRecord}
        api={api}
        t={t}
        formatTime={formatTime}
        matchLabels={matchLabels}
        inspectionStatus={inspection?.get(selectedTeam.id) ?? null}
        onFeedback={onFeedback}
        onEscalation={onEscalation}
        onChanged={onChanged}
        refreshKey={refreshKey}
        liveKey={liveKey}
        openNoteKey={openNoteKey}
        typeState={typeState}
        backRef={panelBack}
        onViewChange={setPanelView}
      />
    ) : null;

    const title =
      source.kind === "match"
        ? t("violations.workspace.title", { match: source.matchLabel, field: source.fieldName })
        : t("violations.workspace.teamsTitle");

    return (
      <div
        ref={rootRef}
        className={`violations-workspace${layout ? ` violations-workspace--${layout}` : ""}${canRecord ? "" : " violations-workspace--readonly"}`}
      >
        <header className="violations-workspace__header">
          <button type="button" className="violations-btn violations-back" onClick={() => requestLeave(onBack)}>
            {backLabel}
          </button>
          <h2 className="violations-workspace__title">{title}</h2>
        </header>
        <div className="violations-workspace__body">
          {layout ? (
            <>
              <div className="violations-workspace__teams">
                <TeamRows
                  source={source}
                  teams={teams}
                  selectedId={selectedId}
                  onSelect={select}
                  afterRender={placeNarrowPanel}
                  t={t}
                />
              </div>
              {narrow ? (
                teamPanel && hiddenRowId !== selectedId ? createPortal(teamPanel, narrowPanel) : null
              ) : (
                <div className="violations-workspace__panel" ref={panelRef}>
                  {teamPanel ?? <p className="violations-workspace__empty">{placeholder}</p>}
                </div>
              )}
            </>
          ) : null}
        </div>
        {/* A scorer's view only reads: it has no messages, so no bar and no room kept for one. */}
        {canRecord ? (
          <FeedbackBar
            view={view}
            hint={hint}
            busy={busy}
            questionEntryId={bar.question ? questionEntry.current : null}
            selectedTeamId={selectedId}
            questionButtonsHidden={leaving !== null && bar.question !== null}
            t={t}
            onUndo={undo}
            onAddNote={addNote}
            onMakeMajor={(question) => void makeMajor(question)}
            onKeepMinor={keepMinor}
          />
        ) : null}
        {leaving && bar.question ? (
          <LeaveDialog
            title={
              source.kind === "match"
                ? t("violations.workspace.leave.title", { match: source.matchLabel })
                : t("violations.workspace.leave.titleTeams")
            }
            question={bar.question}
            busy={busy}
            t={t}
            onMakeMajor={async (question) => {
              const leave = leaving;
              setLeaving(null);
              if (await makeMajor(question)) leave();
            }}
            onKeepMinor={(question) => {
              const leave = leaving;
              setLeaving(null);
              keepMinor(question);
              leave();
            }}
            onStay={() => setLeaving(null)}
          />
        ) : null}
      </div>
    );
  },
);

function LeaveDialog({
  title, question, busy, t, onMakeMajor, onKeepMinor, onStay,
}: {
  title: string;
  question: Question;
  busy: boolean;
  t: ScoresheetTranslate;
  onMakeMajor(question: Question): void;
  onKeepMinor(question: Question): void;
  onStay(): void;
}) {
  const dialogRef = useRef<HTMLDialogElement>(null);
  const firstRef = useRef<HTMLButtonElement>(null);
  const stayRef = useRef(onStay);
  stayRef.current = onStay;
  useEffect(() => {
    const dialog = dialogRef.current;
    if (!dialog) return;
    // A modal dialog sits in the top layer: its backdrop covers the whole page
    // (top bar included) and the page behind takes no taps.
    if (typeof dialog.showModal === "function") {
      if (!dialog.open) dialog.showModal();
    } else dialog.setAttribute("open", "");
    firstRef.current?.focus();
    // Escape on a modal dialog is its cancel: that is Stay, never a close.
    const cancel = (event: Event) => {
      event.preventDefault();
      stayRef.current();
    };
    dialog.addEventListener("cancel", cancel);
    return () => {
      dialog.removeEventListener("cancel", cancel);
      if (dialog.open && typeof dialog.close === "function") dialog.close();
    };
  }, []);
  const esc = question.escalation;
  return (
    <dialog
      ref={dialogRef}
      className="violations-leave"
      role="alertdialog"
      aria-modal="true"
      aria-labelledby="violations-leave-title"
      aria-describedby="violations-leave-text"
      onKeyDown={(event) => {
        if (event.key === "Escape") {
          event.preventDefault();
          event.stopPropagation();
          onStay();
        }
      }}
    >
      <h2 id="violations-leave-title" className="violations-leave__title">
        {title}
      </h2>
      <p id="violations-leave-text" className="violations-leave__text">
        {t("violations.workspace.leave.prompt", {
          type: esc.type_label,
          team: question.teamLabel,
          count: esc.count,
          threshold: esc.threshold,
        })}
      </p>
      <div className="violations-row violations-leave__actions">
        {/* Stay is the default: first, focused first, and the safe choice. */}
        <button ref={firstRef} type="button" className="violations-btn violations-btn--safe" onClick={onStay}>
          {t("violations.workspace.leave.stay")}
        </button>
        <button type="button" className="violations-btn" disabled={busy} onClick={() => onKeepMinor(question)}>
          {t("violations.escalation.keepMinor")}
        </button>
        <button
          type="button"
          className="violations-btn violations-btn--danger"
          disabled={busy}
          onClick={() => onMakeMajor(question)}
        >
          {t("violations.escalation.makeMajor")}
        </button>
      </div>
    </dialog>
  );
}
