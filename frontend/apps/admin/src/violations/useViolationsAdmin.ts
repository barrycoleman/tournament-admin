import { useCallback, useMemo } from "react";
import { useMutation, useQueries, useQuery, useQueryClient } from "@tanstack/react-query";
import { useTranslation } from "react-i18next";
import {
  apiRequest,
  createViolationsApi,
  formatViolationTime,
  statusByTeam,
  useRealtimeChannel,
  type RealtimeEvent,
  type TeamNote,
  type TeamTotals,
  type ViolationEntry,
  type ViolationType,
  type ViolationUpdate,
  type ViolationTeam,
  type ViolationsApi,
} from "@tournament-admin/shared";
import { useInspections } from "../inspection/useInspections";
import type { MatchRead, SessionRead, TeamSummary } from "../types";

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

/** Refetches on the server's violation events from the active-session channel;
 * returns whether that channel is connected. `enabled: false` opens nothing (a host
 * that already listens passes its own state down). */
export function useViolationsLive(enabled = true): { connected: boolean } {
  const changed = useViolationsChanged();
  return useRealtimeChannel({
    path: "/ws/active-session",
    enabled,
    onEvent: (event: RealtimeEvent) => {
      if (event.event === "violations_changed" || event.event === "violation_types_changed") changed();
    },
  });
}

/** A history row's time: the time alone for today, else the date too, in the UI's language. */
export function useViolationTimeFormat(): (iso: string) => string {
  const { i18n } = useTranslation();
  const locale = i18n.language;
  return useCallback((iso: string) => formatViolationTime(iso, new Date(), locale), [locale]);
}

/** The event's teams by id, as the shared workspace wants them. */
export function useTeamsById() {
  const teams = useQuery({ queryKey: ["teams"], queryFn: () => apiRequest<TeamSummary[]>("/api/teams") });
  const byId = useMemo(
    () =>
      teams.data
        ? new Map<number, ViolationTeam>(teams.data.map((team) => [team.id, { id: team.id, number: team.number, name: team.name }]))
        : undefined,
    [teams.data]
  );
  return { list: teams.data, byId };
}

/** One session's matches (the ["matches", sessionId] query the Schedule and Matches tabs share). */
export function sessionMatchesQuery(sessionId: number) {
  return {
    queryKey: ["matches", sessionId],
    queryFn: () => apiRequest<MatchRead[]>(`/api/matches?session_id=${sessionId}`),
  };
}

/** What the workspace shows besides the teams for one session: match labels for
 * history rows and each team's inspection status. */
export function useSessionContext(sessionId: number | null) {
  const matches = useQuery({ ...sessionMatchesQuery(sessionId ?? 0), enabled: sessionId !== null });
  const inspections = useInspections(sessionId);
  const matchLabels = useMemo(
    () => Object.fromEntries((matches.data ?? []).map((match) => [match.id, match.label])),
    [matches.data]
  );
  const inspection = useMemo(() => statusByTeam(inspections.data), [inspections.data]);
  return { matchLabels, inspection };
}

/** Everything the Violations page shows, plus its writes. `matchId` narrows the entries on the server. */
export function useViolationsAdmin(matchId: number | null = null) {
  const api = useViolationsApi();
  const changed = useViolationsChanged();
  const { connected } = useViolationsLive();

  const entries = useQuery({
    queryKey: [...ROOT, "entries", matchId],
    queryFn: () => api.listViolations(matchId === null ? {} : { match_id: matchId }),
    placeholderData: (previous) => previous,
  });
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
  // Every session's matches, for the Match column and filter (joined on the client).
  const matchQueries = useQueries({ queries: (sessions.data ?? []).map((session) => sessionMatchesQuery(session.id)) });
  const matches: MatchRead[] = matchQueries.flatMap((query) => query.data ?? []);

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
    matches,
    notes,
    failed: entries.isError || types.isError || teams.isError,
    /** The page's live connection, which a dialog over it shares. */
    connected,
    updateEntry,
    deleteEntry,
    updateNote,
    deleteNote,
    patchType,
  };
}
