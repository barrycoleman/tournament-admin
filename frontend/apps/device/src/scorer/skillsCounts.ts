/** One recorded skills attempt, as far as counting runs needs it. */
export interface CountedAttempt {
  team_id: number;
  skills_type: string;
  score: number;
}

/** One team's runs of one skills type in the session. */
export interface TypeCount {
  used: number;
  left: number;
  /** The best score so far; null before the first attempt. */
  best: number | null;
}

/**
 * Per skills type (in `allowedPerType`'s order): how many runs `teamId` has
 * used, how many are left and its best score. Attempts of a type the session
 * doesn't list are ignored.
 */
export function skillsCounts(
  attempts: readonly CountedAttempt[],
  allowedPerType: Record<string, number>,
  teamId: number
): Record<string, TypeCount> {
  const counts: Record<string, TypeCount> = {};
  for (const type of Object.keys(allowedPerType)) counts[type] = { used: 0, left: 0, best: null };
  for (const attempt of attempts) {
    const count = counts[attempt.skills_type];
    if (attempt.team_id !== teamId || !count) continue;
    count.used += 1;
    count.best = count.best === null ? attempt.score : Math.max(count.best, attempt.score);
  }
  for (const [type, allowed] of Object.entries(allowedPerType)) counts[type].left = Math.max(0, allowed - counts[type].used);
  return counts;
}

/** The team's skills total for the session: the sum of its per-type bests, as rankings define it. */
export function skillsTotal(counts: Record<string, TypeCount>): number {
  return Object.values(counts).reduce((sum, count) => sum + (count.best ?? 0), 0);
}

/** The team can still take a run of some type. */
export function hasRunsLeft(counts: Record<string, TypeCount>): boolean {
  return Object.values(counts).some((count) => count.left > 0);
}
