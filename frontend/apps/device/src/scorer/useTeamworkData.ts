import { useCallback, useContext, useMemo, useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { useTranslation } from "react-i18next";
import type { LiveMatch, ScoresheetField, ScoresheetTranslate, ScoringMatchFormat, ScoringSocket } from "@tournament-admin/shared";
import { useMatches, useMatchFormat, useScoresheetSchema } from "../display/api";
import { EventBusContext } from "../display/events";
import { useScorerApi, type MatchScoringStatus } from "./scorerApi";
import type { MatchStatus } from "./nextMatch";

/** A session's match as GET /api/matches lists it, with its schedule slot. */
export interface ScorerMatch extends LiveMatch {
  time_slot: number | null;
}

/** How often the match list reads who is scoring what, since presence expires on the server without an event. */
export const STATUS_REFETCH_MS = 30_000;

export function useScorerMatches(sessionId: number): ScorerMatch[] | undefined {
  return useMatches(sessionId).data as ScorerMatch[] | undefined;
}

export const scoringStatusKey = (sessionId: number) => ["scoringStatus", sessionId] as const;

/** Match id -> who has it open and whether it has a draft. */
export function useScoringStatus(sessionId: number): Map<number, MatchStatus> | undefined {
  const api = useScorerApi();
  const query = useQuery({
    queryKey: scoringStatusKey(sessionId),
    queryFn: () => api.getScoringStatus(sessionId),
    refetchInterval: STATUS_REFETCH_MS,
  });
  return useMemo(
    () => (query.data ? new Map(query.data.map((row: MatchScoringStatus) => [row.match_id, row])) : undefined),
    [query.data]
  );
}

export function useScoresheet(): ScoresheetField[] | undefined {
  return useScoresheetSchema().data as ScoresheetField[] | undefined;
}

export function useScoringFormat(): ScoringMatchFormat | undefined {
  return useMatchFormat().data;
}

/** The device app's translations, in the shape the shared scoresheet wants. */
export function useScorerT(): ScoresheetTranslate {
  const { t } = useTranslation();
  return useCallback((key: string, options?: Record<string, unknown>) => String(t(key, options)), [t]);
}

/** The device socket's events for the shared scoring hooks. */
export function useScoringSocket(connected: boolean): ScoringSocket {
  const bus = useContext(EventBusContext);
  const subscribe = useMemo(() => bus?.subscribe ?? (() => () => {}), [bus]);
  return useMemo(() => ({ connected, subscribe }), [connected, subscribe]);
}

export type ScorerView = "both" | "red" | "blue";
const VIEW_KEY = "scorer.view";

function readView(): ScorerView {
  try {
    const stored = localStorage.getItem(VIEW_KEY);
    return stored === "red" || stored === "blue" ? stored : "both";
  } catch {
    return "both";
  }
}

/** Which alliance(s) this tablet scores, remembered per tablet (spec §3.3); a local view only. */
export function useScorerView(): [ScorerView, (view: ScorerView) => void] {
  const [view, setView] = useState<ScorerView>(readView);
  const choose = useCallback((next: ScorerView) => {
    setView(next);
    try {
      localStorage.setItem(VIEW_KEY, next);
    } catch {
      // Kept for this page's life only.
    }
  }, []);
  return [view, choose];
}
