import { useCallback, useRef, useState } from "react";
import { QueryClient, QueryClientProvider, useQueryClient } from "@tanstack/react-query";
import type { DeviceSelf } from "../deviceApi";
import { TokenContext } from "../display/api";
import { EventBusContext, useLiveEvents, type EventBus } from "../display/events";
import { useLiveRefresh } from "../display/useLiveRefresh";
import { PickingScreen } from "./PickingScreen";
import { ScorerHome } from "./ScorerHome";
import { useSelectingFinals } from "./useActiveFinals";
import { useViolationsLive } from "./useViolations";

const RETRY_MS = 5_000;
const SAFETY_REFETCH_MS = 60_000;

/** A paired scorer or referee tablet: partner picking while a finals bracket
 * is selecting, otherwise the scorer home (field question and scoring flows). */
export function ScorerApp({
  accessToken,
  device,
  bus,
  unreachable,
}: {
  accessToken: string;
  device: DeviceSelf;
  bus: EventBus;
  unreachable: boolean;
}) {
  const tokenRef = useRef(accessToken);
  tokenRef.current = accessToken;
  const getToken = useCallback(() => tokenRef.current, []);
  const [queryClient] = useState(
    () =>
      new QueryClient({
        defaultOptions: {
          queries: {
            retry: true,
            retryDelay: RETRY_MS,
            staleTime: Infinity,
            refetchInterval: SAFETY_REFETCH_MS,
            refetchOnWindowFocus: false,
          },
        },
      })
  );
  return (
    <QueryClientProvider client={queryClient}>
      <TokenContext.Provider value={getToken}>
        <EventBusContext.Provider value={bus}>
          <ScorerScreens device={device} unreachable={unreachable} />
        </EventBusContext.Provider>
      </TokenContext.Provider>
    </QueryClientProvider>
  );
}

function ScorerScreens({ device, unreachable }: { device: DeviceSelf; unreachable: boolean }) {
  const queryClient = useQueryClient();
  useLiveRefresh();
  useViolationsLive();
  // The event read carries the active session, which the display refresh map
  // leaves alone.
  useLiveEvents(["active_session_changed"], () => void queryClient.invalidateQueries({ queryKey: ["event"] }));
  const selecting = useSelectingFinals();
  return (
    <main className="device-screen scorer">
      <ScorerHome device={device} unreachable={unreachable} override={selecting ? <PickingScreen bracket={selecting} /> : null} />
    </main>
  );
}
