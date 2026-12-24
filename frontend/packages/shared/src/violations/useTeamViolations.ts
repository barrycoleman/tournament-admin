import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import type { ViolationsApi } from "./api";
import type { TeamNote, ViolationEntry } from "./types";

export interface TeamViolations {
  /** The team's entries, saved and optimistic; undefined until the first read. */
  entries: ViolationEntry[] | undefined;
  notes: TeamNote[] | undefined;
  /** The team the entries and notes were read for; null until the current team's first read answers. */
  loadedFor: number | null;
  /** The last read failed and nothing has loaded since. */
  loadFailed: boolean;
  /** Shows an entry before the server has it; give it a negative id. */
  addOptimistic(entry: ViolationEntry): void;
  /** Swaps an optimistic entry for the saved one. */
  replace(tempId: number, saved: ViolationEntry): void;
  /** Removes an entry, optimistic or saved. */
  drop(id: number): void;
  reload(): Promise<void>;
}

/** One team's entries and notes, read for that team only. A read that answers
 * while an optimistic entry is in flight is set aside and read again once it
 * settles, so the saved entry is never counted twice and a count never flickers. */
export function useTeamViolations(api: ViolationsApi, teamId: number): TeamViolations {
  const [saved, setSaved] = useState<ViolationEntry[] | undefined>(undefined);
  const [pending, setPendingState] = useState<ViolationEntry[]>([]);
  const [notes, setNotes] = useState<TeamNote[] | undefined>(undefined);
  const [loadFailed, setLoadFailed] = useState(false);
  const [loadedFor, setLoadedFor] = useState<number | null>(null);
  const pendingRef = useRef<ViolationEntry[]>([]);
  const staleRef = useRef(false);
  const seqRef = useRef(0);
  const teamRef = useRef(teamId);

  const setPending = useCallback((next: ViolationEntry[]) => {
    pendingRef.current = next;
    setPendingState(next);
  }, []);

  // Always reads the team shown now: a write that began for an earlier team
  // calls this after the switch and must not load that team's data here.
  const reload = useCallback(async () => {
    const id = teamRef.current;
    const seq = ++seqRef.current;
    try {
      const [entries, teamNotes] = await Promise.all([api.listViolations({ team_id: id }), api.listNotes(id)]);
      if (seq !== seqRef.current || id !== teamRef.current) return;
      setNotes(teamNotes);
      setLoadedFor(id);
      setLoadFailed(false);
      if (pendingRef.current.length > 0) {
        staleRef.current = true;
        return;
      }
      setSaved(entries);
    } catch {
      if (seq === seqRef.current && id === teamRef.current) setLoadFailed(true);
    }
  }, [api]);

  useEffect(() => {
    teamRef.current = teamId;
    staleRef.current = false;
    pendingRef.current = [];
    setPendingState([]);
    setSaved(undefined);
    setNotes(undefined);
    setLoadedFor(null);
    setLoadFailed(false);
    void reload();
  }, [reload, teamId]);

  const settle = useCallback(() => {
    if (pendingRef.current.length === 0 && staleRef.current) {
      staleRef.current = false;
      void reload();
    }
  }, [reload]);

  const addOptimistic = useCallback(
    (entry: ViolationEntry) => {
      if (entry.team_id !== teamRef.current) return;
      setPending([...pendingRef.current, entry]);
    },
    [setPending],
  );

  const replace = useCallback(
    (tempId: number, entry: ViolationEntry) => {
      const wasPending = pendingRef.current.some((p) => p.id === tempId);
      setPending(pendingRef.current.filter((p) => p.id !== tempId));
      if (wasPending && entry.team_id === teamRef.current) {
        setSaved((current) => {
          const list = current ?? [];
          return list.some((e) => e.id === entry.id) ? list : [...list, entry];
        });
      }
      settle();
    },
    [setPending, settle],
  );

  const drop = useCallback(
    (id: number) => {
      setPending(pendingRef.current.filter((p) => p.id !== id));
      setSaved((current) => current?.filter((e) => e.id !== id));
      settle();
    },
    [setPending, settle],
  );

  const entries = useMemo(() => {
    if (saved === undefined) return undefined;
    const ids = new Set(saved.map((e) => e.id));
    return [...saved, ...pending.filter((p) => !ids.has(p.id))].filter((e) => e.team_id === teamId);
  }, [saved, pending, teamId]);

  return { entries, notes, loadedFor, loadFailed, addOptimistic, replace, drop, reload };
}
