import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import {
  apiRequest,
  type InspectionAction,
  type InspectionDetail,
  type InspectionList,
} from "@tournament-admin/shared";

export const inspectionsKey = (sessionId: number | null) => ["inspections", sessionId];
export const inspectionKey = (sessionId: number, teamId: number) => ["inspections", sessionId, teamId];

/** The session's checked-in teams with their inspection status, and the totals. */
export function useInspections(sessionId: number | null) {
  return useQuery({
    queryKey: inspectionsKey(sessionId),
    queryFn: () => apiRequest<InspectionList>(`/api/sessions/${sessionId}/inspections`),
    enabled: sessionId !== null,
  });
}

/** One team's inspection: ticks, notes and history (newest first). */
export function useInspection(sessionId: number, teamId: number) {
  return useQuery({
    queryKey: inspectionKey(sessionId, teamId),
    queryFn: () => apiRequest<InspectionDetail>(`/api/sessions/${sessionId}/inspections/${teamId}`),
  });
}

type InspectionMutation =
  | { kind: "save"; teamId: number; action: InspectionAction; checkedKeys: string[]; notes: string }
  | { kind: "fieldFail"; teamId: number; reason: string }
  | { kind: "clearFieldFail"; teamId: number };

/** Every admin inspection change. The server records the admin as "Admin". */
export function useInspectionMutation(sessionId: number) {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (change: InspectionMutation) => {
      const base = `/api/sessions/${sessionId}/inspections/${change.teamId}`;
      if (change.kind === "save") {
        return apiRequest<InspectionDetail>(base, {
          method: "PUT",
          body: { action: change.action, checked_keys: change.checkedKeys, notes: change.notes },
        });
      }
      if (change.kind === "fieldFail") {
        return apiRequest<InspectionDetail>(`${base}/field-fail`, { method: "POST", body: { reason: change.reason } });
      }
      return apiRequest<InspectionDetail>(`${base}/clear-field-fail`, { method: "POST" });
    },
    onSuccess: (saved, change) => {
      queryClient.setQueryData(inspectionKey(sessionId, change.teamId), saved);
      void queryClient.invalidateQueries({ queryKey: inspectionsKey(sessionId), exact: true });
    },
  });
}
