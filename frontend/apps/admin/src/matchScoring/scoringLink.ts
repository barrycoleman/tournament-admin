/** Where the admin scoring page was opened from, so its Back link can return there. */
export type ScoringOrigin = {
  pathname: string;
  search?: string;
  kind: "matchControl" | "other";
  label?: string;
};

/** The router `state` to pass when linking to the scoring page. */
export function scoringLinkState(origin: ScoringOrigin): { from: ScoringOrigin } {
  return { from: origin };
}

/** Reads an origin back out of router state; null when absent or malformed. */
export function readScoringOrigin(state: unknown): ScoringOrigin | null {
  if (typeof state !== "object" || state === null) return null;
  const from = (state as { from?: unknown }).from;
  if (typeof from !== "object" || from === null) return null;
  const { pathname, search, kind, label } = from as Record<string, unknown>;
  if (typeof pathname !== "string" || !pathname.startsWith("/")) return null;
  if (kind !== "matchControl" && kind !== "other") return null;
  if (search !== undefined && typeof search !== "string") return null;
  if (label !== undefined && typeof label !== "string") return null;
  return { pathname, search, kind, label };
}
