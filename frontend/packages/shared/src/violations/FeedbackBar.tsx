import { useState, type ReactNode } from "react";
import type { ScoresheetTranslate } from "../scoresheet";
import type { BarView, Question } from "./feedback";
import { ordinalSuffix } from "./order";

interface Props {
  view: BarView;
  /** The hint line for the current selection; null shows none (landscape with nothing selected). */
  hint: string | null;
  /** A write of the bar's own (Undo, Make it a major) is in flight. */
  busy: boolean;
  /** The minor that raised the open question, so the question can offer its Undo. */
  questionEntryId: number | null;
  /** The workspace's selected team: a message about another team names it on its buttons. */
  selectedTeamId: number | null;
  /** The leave dialog is asking the same question: the bar keeps only its text. */
  questionButtonsHidden: boolean;
  t: ScoresheetTranslate;
  onUndo(entryId: number, teamLabel: string): void;
  onAddNote(teamId: number): void;
  onMakeMajor(question: Question): void;
  onKeepMinor(question: Question): void;
}

export function questionText(question: Question, t: ScoresheetTranslate): string {
  const n = question.escalation.count;
  return t("violations.escalation.prompt", {
    ordinal: t("violations.ordinal", { n, suffix: ordinalSuffix(n) }),
    type: question.escalation.type_label,
    team: question.teamLabel,
  });
}

/** The question's second line: how far over the limit the team is (when it is), then what a major means. */
export function questionSubText(question: Question, t: ScoresheetTranslate): string {
  const line = t("violations.workspace.bar.questionLine");
  const over = question.escalation.count - question.escalation.threshold;
  return over > 0 ? `${t("violations.escalation.over", { n: over })} ${line}` : line;
}

/** One message's text, clamped to one line, with the full text in its title. */
function Text({ text }: { text: string }) {
  return (
    <span className="violations-bar__text" title={text}>
      {text}
    </span>
  );
}

/** The fixed strip at the bottom of the workspace: one message at a time, in one of two
 * live regions that are always present (status for hints and confirmations, alert for the
 * question and errors), so no element ever changes its role. */
export function FeedbackBar({
  view,
  hint,
  busy,
  questionEntryId,
  selectedTeamId,
  questionButtonsHidden,
  t,
  onUndo,
  onAddNote,
  onMakeMajor,
  onKeepMinor,
}: Props) {
  // A tapped Retry stays disabled until a new message replaces this one (a later
  // failure brings a fresh error; a success clears it).
  const [retried, setRetried] = useState<BarView | null>(null);
  const urgent = view.kind === "error" || view.kind === "question";

  const other = (teamId: number) => teamId !== selectedTeamId;
  const undoLabel = (teamId: number, team: string) =>
    other(teamId) ? t("violations.workspace.bar.undoFor", { team }) : t("violations.workspace.bar.undo");
  const addNoteLabel = (teamId: number, team: string) =>
    other(teamId) ? t("violations.workspace.bar.addNoteFor", { team }) : t("violations.workspace.bar.addNote");
  const tick = (
    <span className="violations-bar__icon" aria-hidden="true">
      {"\u2713"}
    </span>
  );
  const warning = (
    <span className="violations-bar__icon" aria-hidden="true">
      {"\u26A0"}
    </span>
  );

  let content: ReactNode;
  switch (view.kind) {
    case "hint":
      content = hint ? <Text text={hint} /> : null;
      break;
    case "recorded":
      content = (
        <>
          {tick}
          <Text text={t("violations.workspace.bar.recorded", { type: view.typeLabel, team: view.teamLabel })} />
          <button type="button" className="violations-btn violations-bar__btn" disabled={busy} onClick={() => onUndo(view.entryId, view.teamLabel)}>
            {undoLabel(view.teamId, view.teamLabel)}
          </button>
        </>
      );
      break;
    case "major":
      content = (
        <>
          {tick}
          <span className="violations-bar__tag">{t("violations.workspace.bar.majorTag")}</span>{" "}
          <Text text={t("violations.workspace.bar.major", { type: view.typeLabel, team: view.teamLabel })} />
          <button type="button" className="violations-btn violations-bar__btn" disabled={busy} onClick={() => onUndo(view.entryId, view.teamLabel)}>
            {undoLabel(view.teamId, view.teamLabel)}
          </button>
          <button type="button" className="violations-btn violations-bar__btn" onClick={() => onAddNote(view.teamId)}>
            {addNoteLabel(view.teamId, view.teamLabel)}
          </button>
        </>
      );
      break;
    case "already":
      content = <Text text={t("violations.workspace.bar.already")} />;
      break;
    case "error":
      content = (
        <>
          {warning}
          <Text text={t("violations.workspace.bar.error", { what: view.what, reason: view.reason })} />
          <button
            type="button"
            className="violations-btn violations-bar__btn"
            disabled={busy || retried === view}
            onClick={() => {
              setRetried(view);
              view.retry();
            }}
          >
            {t("violations.workspace.bar.retry")}
          </button>
        </>
      );
      break;
    case "question": {
      const question = view.question;
      const text = questionText(question, t);
      const sub = questionSubText(question, t);
      content = (
        <>
          {warning}
          <span className="violations-bar__text" title={`${text} ${sub}`}>
            <span className="violations-bar__question">{text}</span>
            <span className="violations-bar__sub">{sub}</span>
          </span>
          {questionButtonsHidden ? null : (
            <>
              {questionEntryId !== null ? (
                <button
                  type="button"
                  className="violations-btn violations-bar__btn violations-bar__btn--quiet"
                  disabled={busy}
                  onClick={() => onUndo(questionEntryId, question.teamLabel)}
                >
                  {undoLabel(question.teamId, question.teamLabel)}
                </button>
              ) : null}
              <span className="violations-bar__gap" aria-hidden="true" />
              <button type="button" className="violations-btn violations-bar__btn" disabled={busy} onClick={() => onKeepMinor(question)}>
                {t("violations.escalation.keepMinor")}
              </button>
              <button
                type="button"
                className="violations-btn violations-btn--danger violations-bar__btn"
                disabled={busy}
                onClick={() => onMakeMajor(question)}
              >
                {t("violations.escalation.makeMajor")}
              </button>
            </>
          )}
        </>
      );
      break;
    }
  }
  return (
    <div className={`violations-bar violations-bar--${view.kind}`}>
      <div className="violations-bar__status" role="status">
        {urgent ? null : content}
      </div>
      <div className="violations-bar__alert" role="alert">
        {urgent ? content : null}
      </div>
    </div>
  );
}
