/** Whole seconds left on a clock stopped early, as "m:ss" (7 -> "0:07", 65 -> "1:05"). */
export function formatTimeLeft(seconds: number): string {
  const whole = Math.max(0, Math.floor(seconds));
  return `${Math.floor(whole / 60)}:${String(whole % 60).padStart(2, "0")}`;
}
