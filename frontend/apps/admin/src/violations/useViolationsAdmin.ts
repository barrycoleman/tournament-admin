import { useCallback, useMemo } from "react";
import { useMutation, useQueries, useQuery, useQueryClient } from "@tanstack/react-query";
import {
  apiRequest,
  createViolationsApi,
  useRealtimeChannel,
  type RealtimeEvent,
  type TeamNote,
  type TeamTotals,
  type ViolationEntry,
  type ViolationType,
  type ViolationUpdate,
  type ViolationsApi,
} from "@tournament-admin/shared";
import type { SessionRead, TeamSummary } from "../types";

/** Every violations query key starts with "violations", so the shared sheet's
 * onChanged and a live event refresh them all at once. */
const ROOT = ["violations"] as const;

/** The shared violations API over the admin's request function (it throws ApiError). Stable. */
export function useViolationsApi(): ViolationsApi {
  return useMemo(
    () => createViolationsApi((method, path, body) => apiRequest(path, { method, body })),
    []
  );
}

/** Called after a write: everything the violation screens show reads again. */
export function useViolationsChanged(): () => void {
  const queryClient = useQueryClient();
  return useCallback(() => void queryClient.invalidateQueries({ queryKey: ROOT }), [queryClient]);
}

/** Refetches on the server's violation events from the active-session channel. */
export function useViolationsLive(): void {
  const changed = useViolationsChanged();
  useRealtimeChannel({
    path: "/ws/active-session",
    onEvent: (event: RealtimeEvent) => {
      if (event.event === "violations_changed" || event.event === "violation_types_changed") changed();
    },
  });
}

/** Everything the Violations page shows, plus its writes. */
export function useViolationsAdmin() {
  const api = useViolationsApi();
  const changed = useViolationsChanged();
  useViolationsLive();

  const entries = useQuery({ queryKey: [...ROOT, "entries"], queryFn: () => api.listViolations({}) });
  const types = useQuery({
    queryKey: [...ROOT, "types"],
    queryFn: () => apiRequest<ViolationType[]>("/api/violation-types?include_archived=true"),
  });
  const totals = useQuery({ queryKey: [...ROOT, "totals"], queryFn: () => api.teamSummaries() });
  const teams = useQuery({ queryKey: ["teams"], queryFn: () => apiRequest<TeamSummary[]>("/api/teams") });
  const sessions = useQuery({ queryKey: ["sessions"], queryFn: () => apiRequest<SessionRead[]>("/api/sessions") });
  const noteQueries = useQueries({
    queries: (teams.data ?? []).map((team) => ({
      queryKey: [...ROOT, "notes", team.id],
      queryFn: () => api.listNotes(team.id),
    })),
  });
  const notes: TeamNote[] = noteQueries.flatMap((query) => query.data ?? []);

  const updateEntry = useMutation({
    mutationFn: ({ id, body }: { id: number; body: ViolationUpdate }) => api.update(id, body),
    onSuccess: changed,
  });
  const deleteEntry = useMutation({ mutationFn: (id: number) => api.remove(id), onSuccess: changed });
  const updateNote = useMutation({
    mutationFn: ({ id, text }: { id: number; text: string }) => api.updateNote(id, { text }),
    onSuccess: changed,
  });
  const deleteNote = useMutation({ mutationFn: (id: number) => api.removeNote(id), onSuccess: changed });
  const patchType = useMutation({
    mutationFn: ({ id, body }: { id: number; body: { label?: string; threshold?: number; archived?: boolean } }) =>
      apiRequest<ViolationType>(`/api/violation-types/${id}`, { method: "PATCH", body }),
    onSuccess: changed,
  });

  return {
    entries: entries.data as ViolationEntry[] | undefined,
    types: types.data,
    totals: totals.data as TeamTotals[] | undefined,
    teams: teams.data,
    sessions: sessions.data,
    notes,
    failed: entries.isError || types.isError || teams.isError,
    updateEntry,
    deleteEntry,
    updateNote,
    deleteNote,
    patchType,
  };
}
