import { useCallback, useEffect, useState } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { useEventInfo } from "../display/api";
import { useLiveEvents } from "../display/events";
import { useScorerApi, type FieldPurpose, type ListedField } from "./scorerApi";

export type ScorerFieldState = "loading" | "no-session" | "ask" | "field" | "roaming";

export interface ScorerField {
  id: number;
  name: string;
  purpose: FieldPurpose;
}

export interface ScorerFieldInfo {
  state: ScorerFieldState;
  /** The active session (null when there is none or it is still loading). */
  sessionId: number | null;
  /** The bound field while `state` is "field". */
  field: ScorerField | null;
  /** The active session's fields, once loaded. */
  fields: ListedField[] | undefined;
  /** Binds a field, or marks this tablet as moving around for the session.
   * Resolves false when the server refused or could not be reached. */
  choose(choice: number | "roaming"): Promise<boolean>;
  /** Asks the field question again. */
  change(): void;
}

const roamingKey = (sessionId: number) => `scorer.roaming.${sessionId}`;

function readRoaming(sessionId: number): boolean {
  try {
    return localStorage.getItem(roamingKey(sessionId)) !== null;
  } catch {
    return false;
  }
}

function writeRoaming(sessionId: number, on: boolean): void {
  try {
    if (on) localStorage.setItem(roamingKey(sessionId), "1");
    else localStorage.removeItem(roamingKey(sessionId));
  } catch {
    // Kept in memory for this page's life instead.
  }
}

/** This tablet's field in the active session (scorer app spec §2 decision 1,
 * §3.1): the server binding, or a per-session "I move around" flag kept in
 * this browser. */
export function useScorerField(): ScorerFieldInfo {
  const api = useScorerApi();
  const queryClient = useQueryClient();
  const event = useEventInfo();
  const sessionId = event.data?.active_session_id ?? null;
  const binding = useQuery({
    queryKey: ["scorerBinding", sessionId],
    queryFn: () => api.getBinding(),
    enabled: sessionId !== null,
  });
  const fields = useQuery({
    queryKey: ["scorerFields", sessionId],
    queryFn: () => api.listFields(sessionId!),
    enabled: sessionId !== null,
  });
  // The flag as last set on this page, per session; storage is only read for
  // a session this page has not set (and may refuse writes).
  const [roaming, setRoaming] = useState<Record<number, boolean>>({});
  // The session whose field question was asked for again with change().
  const [changing, setChanging] = useState<number | null>(null);

  useLiveEvents(["scorer_binding_changed", "active_session_changed"], () => {
    void queryClient.invalidateQueries({ queryKey: ["scorerBinding"] });
  });
  useLiveEvents(["field_set_changed", "active_session_changed"], () => {
    void queryClient.invalidateQueries({ queryKey: ["scorerFields"] });
  });

  const bound = binding.data ?? null;
  const boundField = bound && fields.data ? fields.data.find((f) => f.id === bound.field_id) : undefined;
  // A binding to a field the cached list doesn't have yet: read the list again.
  const missingField = bound !== null && fields.data !== undefined && boundField === undefined;
  useEffect(() => {
    if (missingField) void queryClient.invalidateQueries({ queryKey: ["scorerFields", sessionId] });
  }, [missingField, queryClient, sessionId]);

  const choose = useCallback(
    async (choice: number | "roaming"): Promise<boolean> => {
      if (sessionId === null) return false;
      try {
        if (choice === "roaming") {
          if (queryClient.getQueryData(["scorerBinding", sessionId])) await api.clearBinding();
          // Only once the binding is gone, so a failed clear leaves no flag.
          writeRoaming(sessionId, true);
          setRoaming((r) => ({ ...r, [sessionId]: true }));
          queryClient.setQueryData(["scorerBinding", sessionId], null);
        } else {
          const result = await api.setBinding(choice);
          writeRoaming(sessionId, false);
          setRoaming((r) => ({ ...r, [sessionId]: false }));
          queryClient.setQueryData(["scorerBinding", sessionId], result);
        }
        setChanging(null);
        return true;
      } catch {
        // The field may have gone, or the server is out of reach: read both again.
        void queryClient.invalidateQueries({ queryKey: ["scorerBinding"] });
        void queryClient.invalidateQueries({ queryKey: ["scorerFields"] });
        return false;
      }
    },
    [api, queryClient, sessionId]
  );
  const change = useCallback(() => setChanging(sessionId), [sessionId]);

  const info = (state: ScorerFieldState, field: ScorerField | null = null): ScorerFieldInfo => ({
    state,
    sessionId,
    field,
    fields: fields.data,
    choose,
    change,
  });
  if (!event.data) return info("loading");
  if (sessionId === null) return info("no-session");
  if (binding.data === undefined || fields.data === undefined) return info("loading");
  if (changing === sessionId) return info("ask");
  if (bound) {
    if (!boundField) return info("loading");
    return info("field", { id: boundField.id, name: boundField.name, purpose: boundField.purpose });
  }
  if (roaming[sessionId] ?? readRoaming(sessionId)) return info("roaming");
  return info("ask");
}
