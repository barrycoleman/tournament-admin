import type { ScoresheetTranslate } from "../scoresheet";
import type { BarView, Question } from "./feedback";
import { ordinalSuffix } from "./order";

interface Props {
  view: BarView;
  /** The hint line for the current selection. */
  hint: string;
  /** A write of the bar's own (Undo, Make it a major) is in flight. */
  busy: boolean;
  t: ScoresheetTranslate;
  onUndo(entryId: number): void;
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

/** The fixed strip at the bottom of the workspace: one message at a time. */
export function FeedbackBar({ view, hint, busy, t, onUndo, onAddNote, onMakeMajor, onKeepMinor }: Props) {
  const urgent = view.kind === "error" || view.kind === "question";
  let content;
  switch (view.kind) {
    case "hint":
      content = <span className="violations-bar__text">{hint}</span>;
      break;
    case "recorded":
      content = (
        <>
          <span className="violations-bar__text">
            {t("violations.workspace.bar.recorded", { type: view.typeLabel, team: view.teamLabel })}
          </span>
          <button type="button" className="violations-btn violations-bar__btn" disabled={busy} onClick={() => onUndo(view.entryId)}>
            {t("violations.workspace.bar.undo")}
          </button>
        </>
      );
      break;
    case "major":
      content = (
        <>
          <span className="violations-bar__text">
            {t("violations.workspace.bar.major", { type: view.typeLabel, team: view.teamLabel })}
          </span>
          <button type="button" className="violations-btn violations-bar__btn" disabled={busy} onClick={() => onUndo(view.entryId)}>
            {t("violations.workspace.bar.undo")}
          </button>
          <button type="button" className="violations-btn violations-bar__btn" onClick={() => onAddNote(view.teamId)}>
            {t("violations.workspace.bar.addNote")}
          </button>
        </>
      );
      break;
    case "already":
      content = <span className="violations-bar__text">{t("violations.workspace.bar.already")}</span>;
      break;
    case "error":
      content = (
        <>
          <span className="violations-bar__text">
            {t("violations.workspace.bar.error", { what: view.what, reason: view.reason })}
          </span>
          <button type="button" className="violations-btn violations-bar__btn" onClick={() => view.retry()}>
            {t("violations.workspace.bar.retry")}
          </button>
        </>
      );
      break;
    case "question":
      content = (
        <>
          <span className="violations-bar__icon" aria-hidden="true">
            {"\u26A0"}
          </span>
          <span className="violations-bar__text">
            <span className="violations-bar__question">{questionText(view.question, t)}</span>
            <span className="violations-bar__sub">{t("violations.workspace.bar.questionLine")}</span>
          </span>
          <button
            type="button"
            className="violations-btn violations-btn--danger violations-bar__btn"
            disabled={busy}
            onClick={() => onMakeMajor(view.question)}
          >
            {t("violations.escalation.makeMajor")}
          </button>
          <button type="button" className="violations-btn violations-bar__btn" disabled={busy} onClick={() => onKeepMinor(view.question)}>
            {t("violations.escalation.keepMinor")}
          </button>
        </>
      );
      break;
  }
  return (
    <div className={`violations-bar violations-bar--${view.kind}`} role={urgent ? "alert" : "status"}>
      {content}
    </div>
  );
}
