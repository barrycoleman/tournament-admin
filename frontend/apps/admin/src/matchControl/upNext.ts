import { onFields, sortMatches, type LiveMatch } from "@tournament-admin/shared";

export const UP_NEXT_COUNT = 5;

/** The matches after the next one on a field set: unstarted, unsubmitted, in schedule order. */
export function upNextMatches(
  matches: LiveMatch[],
  fieldIds: number[],
  next: LiveMatch | null,
  count = UP_NEXT_COUNT
): LiveMatch[] {
  return sortMatches(
    matches.filter(
      (m) =>
        onFields(fieldIds)(m) &&
        m.phase === "not_started" &&
        m.status !== "completed" &&
        m.status !== "not_played" &&
        m.id !== next?.id
    )
  ).slice(0, count);
}
