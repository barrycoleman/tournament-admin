import { useContext, useEffect } from "react";
import { TokenContext } from "../display/api";
import { useScorerApi } from "./scorerApi";

/** How often the tablet repeats that it has a match open; the server forgets it after 75 s. */
export const VIEWING_REPEAT_MS = 30_000;

// Presence requests per match, sent one after another: a quick leave and
// return (React's development double mount, a fast back-and-forth) must reach
// the server in the order they were made, or a late DELETE would undo a POST.
const queues = new Map<number, Promise<void>>();

function inOrder(matchId: number, task: () => Promise<void>): void {
  const next = (queues.get(matchId) ?? Promise.resolve()).then(task).catch(() => {});
  queues.set(matchId, next);
  void next.then(() => {
    if (queues.get(matchId) === next) queues.delete(matchId);
  });
}

/**
 * Tells the server this tablet has `matchId` open (scorer app spec §5.1), so
 * other tablets show it as "being scored": on mount, every 30 s and when the
 * page comes back from the back-forward cache, and lets go on unmount and when
 * the page is hidden. Nothing when null.
 */
export function useViewing(matchId: number | null): void {
  const api = useScorerApi();
  const getToken = useContext(TokenContext);
  useEffect(() => {
    if (matchId === null) return undefined;
    const view = () => inOrder(matchId, () => api.viewMatch(matchId));
    view();
    const timer = setInterval(view, VIEWING_REPEAT_MS);
    // A page being closed or reloaded can't wait for an answer: keepalive lets the request finish.
    const onPageHide = () => {
      void fetch(`/api/matches/${matchId}/viewing`, {
        method: "DELETE",
        headers: { Authorization: `Bearer ${getToken()}` },
        keepalive: true,
      }).catch(() => {});
    };
    // A page restored from the back-forward cache said goodbye on pagehide: say hello again.
    const onPageShow = (event: PageTransitionEvent) => {
      if (event.persisted) view();
    };
    window.addEventListener("pagehide", onPageHide);
    window.addEventListener("pageshow", onPageShow);
    return () => {
      clearInterval(timer);
      window.removeEventListener("pagehide", onPageHide);
      window.removeEventListener("pageshow", onPageShow);
      inOrder(matchId, () => api.leaveMatch(matchId));
    };
  }, [api, getToken, matchId]);
}
