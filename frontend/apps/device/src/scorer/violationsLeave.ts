import { createContext, useCallback, useContext, useRef } from "react";
import type { ViolationsWorkspaceHandle } from "@tournament-admin/shared";

/** The open violations workspaces, so leaving the flow from outside them (the
 * top bar's field change) first asks about an unanswered escalation question. */
export interface ViolationsLeaveGuard {
  register(handle: ViolationsWorkspaceHandle): () => void;
  /** Asks each open workspace in turn, then leaves. */
  requestLeave(leave: () => void): void;
}

export const ViolationsLeaveContext = createContext<ViolationsLeaveGuard | null>(null);

/** One guard per scorer home. */
export function useViolationsLeaveGuard(): ViolationsLeaveGuard {
  const handles = useRef(new Set<ViolationsWorkspaceHandle>());
  const guard = useRef<ViolationsLeaveGuard | null>(null);
  if (guard.current === null) {
    guard.current = {
      register(handle) {
        handles.current.add(handle);
        return () => void handles.current.delete(handle);
      },
      requestLeave(leave) {
        const open = [...handles.current];
        const next = (index: number) => (index >= open.length ? leave() : open[index].requestLeave(() => next(index + 1)));
        next(0);
      },
    };
  }
  return guard.current;
}

/** A ref for a workspace that registers its handle with the scorer home's guard. */
export function useWorkspaceLeaveRef(): (handle: ViolationsWorkspaceHandle | null) => void | (() => void) {
  const guard = useContext(ViolationsLeaveContext);
  return useCallback(
    (handle: ViolationsWorkspaceHandle | null) => {
      if (!handle || !guard) return;
      return guard.register(handle);
    },
    [guard]
  );
}
