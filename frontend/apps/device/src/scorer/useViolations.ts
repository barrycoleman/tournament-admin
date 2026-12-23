import { useCallback, useMemo } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { createViolationsApi, type MatchViolationsSummary, type TeamTotals, type ViolationsApi } from "@tournament-admin/shared";
import { useLiveEvents } from "../display/events";
import { useScoringRequest } from "./scorerApi";

/** The shared violations API over the device's token. The scoring request
 * throws the shared ApiError (status and parsed body), which the sheet's
 * duplicate-type and "Already made a major." flows read. Stable per token. */
export function useViolationsApi(): ViolationsApi {
  const request = useScoringRequest();
  return useMemo(
    () => createViolationsApi((method, path, body) => request(path, { method, body })),
    [request]
  );
}

export const matchViolationsKey = (matchId: number) => ["violations", "match", matchId] as const;
export const violationSummariesKey = (sessionId: number) => ["violations", "summaries", sessionId] as const;

/** One match's violations by team, for the match view. */
export function useMatchViolations(matchId: number): MatchViolationsSummary | undefined {
  const api = useViolationsApi();
  return useQuery({ queryKey: matchViolationsKey(matchId), queryFn: () => api.matchSummary(matchId) }).data;
}

/** Team id to its totals, for the markers on the match list and check teams. */
export function useViolationSummaries(sessionId: number): Map<number, TeamTotals> | undefined {
  const api = useViolationsApi();
  const { data } = useQuery({ queryKey: violationSummariesKey(sessionId), queryFn: () => api.teamSummaries() });
  return useMemo(() => (data ? new Map(data.map((row) => [row.team_id, row])) : undefined), [data]);
}

/** Refetches what the violation screens show whenever the server says it changed. */
export function useViolationsLive(): void {
  const queryClient = useQueryClient();
  useLiveEvents(["violations_changed"], () => void queryClient.invalidateQueries({ queryKey: ["violations"] }));
  // A renamed or archived type changes the labels the match view and markers show.
  useLiveEvents(["violation_types_changed"], () => void queryClient.invalidateQueries({ queryKey: ["violations"] }));
}

/** Called after a write: the match view and markers read again. */
export function useViolationsChanged(): () => void {
  const queryClient = useQueryClient();
  return useCallback(() => void queryClient.invalidateQueries({ queryKey: ["violations"] }), [queryClient]);
}
