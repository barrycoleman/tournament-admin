import { useCallback, useEffect, useState } from "react";
import type { ViolationsApi } from "./api";
import { keepNewOrder, orderTypesByUseCount } from "./rules";
import type { ViolationType } from "./types";

export interface ViolationTypesState {
  /** Every type, archived ones included; undefined until the first read. */
  types: ViolationType[] | undefined;
  /** Active type ids in pad order: set on the first read, kept on later ones. */
  order: number[] | null;
  /** The last read failed. */
  failed: boolean;
  reload(): Promise<void>;
}

/** The event's violation types and the pad order held while the holder is mounted,
 * so a button never moves under a finger. `enabled: false` reads nothing. */
export function useViolationTypes(api: ViolationsApi, enabled = true): ViolationTypesState {
  const [types, setTypes] = useState<ViolationType[] | undefined>(undefined);
  const [failed, setFailed] = useState(false);
  const [order, setOrder] = useState<number[] | null>(null);

  const reload = useCallback(async () => {
    try {
      const next = await api.listTypes();
      setTypes(next);
      setFailed(false);
      setOrder((previous) =>
        (previous === null ? orderTypesByUseCount(next) : keepNewOrder(previous, next)).map((type) => type.id),
      );
    } catch {
      setFailed(true);
    }
  }, [api]);

  useEffect(() => {
    if (enabled) void reload();
  }, [enabled, reload]);

  return { types, order, failed, reload };
}
