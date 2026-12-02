import type { ScoresheetTranslate } from "../scoresheet";

export interface SaveStatusProps {
  pending: number;
  offline: boolean;
  t: ScoresheetTranslate;
}

/** One line telling a scorer whether their changes have reached the server. */
export function SaveStatusChip({ pending, offline, t }: SaveStatusProps) {
  const state = offline ? "offline" : pending > 0 ? "sending" : "saved";
  let text: string;
  if (offline) {
    text = pending > 0 ? t("scoring.saveStatus.offlineWaiting", { count: pending }) : t("scoring.saveStatus.offline");
  } else if (pending > 0) {
    text = t("scoring.saveStatus.sending", { count: pending });
  } else {
    text = t("scoring.saveStatus.saved");
  }
  return (
    <p className="save-status" role="status" aria-live="polite" data-state={state}>
      {text}
    </p>
  );
}

/** Why Submit is disabled right now, or null when nothing is holding it back. */
export function submitWaitReason(
  state: { pending: number; offline: boolean; submitting: boolean },
  t: ScoresheetTranslate
): string | null {
  if (state.offline) return t("scoring.submitWait.offline");
  if (state.pending > 0) return t("scoring.submitWait.sending");
  if (state.submitting) return t("scoring.submitting");
  return null;
}
