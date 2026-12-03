import { COUNT_IN_SECONDS } from "../cues/cues";

/** A skills timer as the server sends it: a skills field set's timer or one run's own. */
export interface SkillsClockState {
  phase: string;
  deadline: string | null;
  paused: boolean;
  /** Seconds left while paused or ready, or where an early end stopped it. */
  remaining_seconds: number | null;
  /** True only when the operator ended the run early. */
  ended_early: boolean;
  /** While the count-in runs, when it ends; else null. */
  count_in_until?: string | null;
  /** Seconds of count-in left while paused in it; else null. */
  count_in_remaining?: number | null;
}

export type SkillsClockAction = "start" | "pause" | "resume" | "reset" | "end";

/** "ready", "countdown", "running" or "ended". A count-in whose end has
 * passed reads as running, and a running timer past its deadline as ended,
 * between reads, the way the server reads it. */
export function skillsClockPhase(timer: SkillsClockState, nowMs: number): "ready" | "countdown" | "running" | "ended" {
  const pastDeadline = !timer.paused && timer.deadline !== null && Date.parse(timer.deadline) <= nowMs;
  if (timer.phase === "countdown") {
    if (timer.paused) return "countdown";
    if (timer.count_in_until != null && Date.parse(timer.count_in_until) > nowMs) return "countdown";
    return pastDeadline ? "ended" : "running";
  }
  if (timer.phase === "running" && pastDeadline) return "ended";
  return timer.phase as "ready" | "running" | "ended";
}

/** Whole seconds of count-in left, 1 to the count-in's length; null outside a
 * count-in. */
export function skillsCountInSeconds(timer: SkillsClockState, nowMs: number): number | null {
  if (skillsClockPhase(timer, nowMs) !== "countdown") return null;
  const left = timer.paused
    ? timer.count_in_remaining
    : timer.count_in_until != null
      ? (Date.parse(timer.count_in_until) - nowMs) / 1000
      : null;
  if (left == null) return null;
  return Math.min(COUNT_IN_SECONDS, Math.max(1, Math.ceil(left - 1e-9)));
}

/** Seconds left: the run's full length through the count-in, to the deadline
 * while running, frozen while paused, frozen where it stopped for a timer
 * ended early, and the run's full length (`fullSeconds`) while ready unless
 * the server sent one. */
export function skillsClockSeconds(timer: SkillsClockState, nowMs: number, fullSeconds: number | null): number {
  const phase = skillsClockPhase(timer, nowMs);
  if (phase === "ended") return timer.phase === "ended" && timer.ended_early ? timer.remaining_seconds ?? 0 : 0;
  if (phase === "running" && !timer.paused && timer.deadline !== null) {
    return Math.max(0, (Date.parse(timer.deadline) - nowMs) / 1000);
  }
  return timer.remaining_seconds ?? fullSeconds ?? 0;
}

/** The controls a timer offers right now. */
export function skillsClockActions(timer: SkillsClockState, nowMs: number): SkillsClockAction[] {
  const phase = skillsClockPhase(timer, nowMs);
  if (phase === "ready") return ["start"];
  if (phase === "ended") return ["reset"];
  return [timer.paused ? "resume" : "pause", "end", "reset"];
}
