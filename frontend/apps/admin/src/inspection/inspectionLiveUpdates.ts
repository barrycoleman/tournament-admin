import { useQueryClient, type QueryClient } from "@tanstack/react-query";
import { useRealtimeChannel, type RealtimeEvent } from "@tournament-admin/shared";
import { inspectionsKey } from "./useInspections";
import { INSPECTION_SETTINGS_KEY } from "./useInspectionSettings";

/** `inspection_changed` refetches that session's list and its teams' details;
 * `inspection_checklist_changed` refetches the checklist and every list. */
export function handleInspectionEvent(queryClient: QueryClient, realtimeEvent: RealtimeEvent): void {
  if (realtimeEvent.event === "inspection_changed") {
    const sessionId = (realtimeEvent.data as { session_id?: unknown } | null)?.session_id;
    void queryClient.invalidateQueries({
      queryKey: typeof sessionId === "number" ? inspectionsKey(sessionId) : ["inspections"],
    });
  } else if (realtimeEvent.event === "inspection_checklist_changed") {
    void queryClient.invalidateQueries({ queryKey: INSPECTION_SETTINGS_KEY });
    void queryClient.invalidateQueries({ queryKey: ["inspections"] });
  }
}

/** Keeps a session's inspection views live off `/ws/session/{id}`; mounted once in `SessionDetailLayout`. */
export function useInspectionLiveUpdates(sessionId: number): void {
  const queryClient = useQueryClient();
  useRealtimeChannel({
    path: `/ws/session/${sessionId}`,
    onEvent: (realtimeEvent: RealtimeEvent) => handleInspectionEvent(queryClient, realtimeEvent),
  });
}
