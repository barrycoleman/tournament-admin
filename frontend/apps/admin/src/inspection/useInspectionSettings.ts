import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { apiRequest, type InspectionSettings } from "@tournament-admin/shared";

export const INSPECTION_SETTINGS_KEY = ["inspectionSettings"];

export interface InspectionSettingsBody {
  mode: InspectionSettings["mode"];
  items?: { key?: string; text: string }[];
  reset?: boolean;
}

/** The event's inspection mode, the game's own checklist (if any) and the list in force. */
export function useInspectionSettings() {
  return useQuery({
    queryKey: INSPECTION_SETTINGS_KEY,
    queryFn: () => apiRequest<InspectionSettings>("/api/event/inspection"),
  });
}

export function useSaveInspectionSettings() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (body: InspectionSettingsBody) =>
      apiRequest<InspectionSettings>("/api/event/inspection", { method: "PUT", body }),
    onSuccess: (saved) => {
      queryClient.setQueryData(INSPECTION_SETTINGS_KEY, saved);
      queryClient.invalidateQueries({ queryKey: ["inspections"] });
    },
  });
}
