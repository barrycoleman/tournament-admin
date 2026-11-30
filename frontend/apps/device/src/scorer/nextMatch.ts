/** The parts of a listed match the next-match rule reads. */
export interface ListedMatch {
  id: number;
  field_id: number | null;
  status: string;
  time_slot: number | null;
  match_number: number;
}

/** Who has a match open, and whether it has a draft (GET /api/sessions/{id}/scoring-status). */
export interface MatchStatus {
  has_draft: boolean;
  viewer_device_ids: number[];
}

/** Matches a scorer has nothing more to do on. */
export const isFinished = (match: Pick<ListedMatch, "status">) => match.status === "completed" || match.status === "not_played";

/** Schedule order: time slot (matches without one last), then match number, then id. */
export function scheduleOrder(a: ListedMatch, b: ListedMatch): number {
  const slotA = a.time_slot ?? Number.POSITIVE_INFINITY;
  const slotB = b.time_slot ?? Number.POSITIVE_INFINITY;
  if (slotA !== slotB) return slotA < slotB ? -1 : 1;
  return a.match_number - b.match_number || a.id - b.id;
}

/** True when a device other than this one has the match open (spec §3.2 "being scored"). */
export function viewedByOther(status: MatchStatus | undefined, myDeviceId: number): boolean {
  return (status?.viewer_device_ids ?? []).some((id) => id !== myDeviceId);
}

/**
 * The match a scorer should take next (scorer app spec §3.2): the first in
 * schedule order that isn't completed or not played, is on `fieldId` (any
 * field when null) and that no other device has open. A draft alone never
 * blocks a match, since drafts have no owner and never expire.
 */
export function nextMatch(
  matches: ListedMatch[],
  status: Map<number, MatchStatus>,
  fieldId: number | null,
  myDeviceId: number
): number | null {
  const candidates = matches
    .filter((match) => !isFinished(match))
    .filter((match) => fieldId === null || match.field_id === fieldId)
    .filter((match) => !viewedByOther(status.get(match.id), myDeviceId))
    .sort(scheduleOrder);
  return candidates[0]?.id ?? null;
}
