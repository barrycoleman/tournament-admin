import { useState } from "react";
import type { ScoresheetTranslate } from "../scoresheet";
import type { BarView, Question } from "./feedback";
import { ordinalSuffix } from "./order";

interface Props {
  view: BarView;
  /** The hint line for the current selection. */
  hint: string;
  /** A write of the bar's own (Undo, Make it a major) is in flight. */
  busy: boolean;
  /** The minor that raised the open question, so the question can offer its Undo. */
  questionEntryId: number | null;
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

/** The fixed strip at the bottom of the workspace: one message at a time. */
export function FeedbackBar({ view, hint, busy, questionEntryId, t, onUndo, onAddNote, onMakeMajor, onKeepMinor }: Props) {
  // A tapped Retry stays disabled until a new message replaces this one (a later
  // failure brings a fresh error; a success clears it).
  const [retried, setRetried] = useState<BarView | null>(null);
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
          <button type="button" className="violations-btn violations-bar__btn" disabled={busy} onClick={() => onUndo(view.entryId, view.teamLabel)}>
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
          <button type="button" className="violations-btn violations-bar__btn" disabled={busy} onClick={() => onUndo(view.entryId, view.teamLabel)}>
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
          {questionEntryId !== null ? (
            <button
              type="button"
              className="violations-btn violations-bar__btn"
              disabled={busy}
              onClick={() => onUndo(questionEntryId, view.question.teamLabel)}
            >
              {t("violations.workspace.bar.undo")}
            </button>
          ) : null}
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
