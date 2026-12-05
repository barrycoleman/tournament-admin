import { useCallback, useContext, useRef, useState, type ReactNode } from "react";
import { QueryClient, QueryClientProvider, useQueryClient } from "@tanstack/react-query";
import { useTranslation } from "react-i18next";
import { InspectionChecklist, type InspectionAction } from "@tournament-admin/shared";
import { Unreachable, type DeviceSelf } from "../deviceApi";
import {
  TokenContext,
  useEventInfo,
  useInspection,
  useInspections,
  useInspectionSettings,
  useSessionTimeZone,
  useTeams,
} from "../display/api";
import { EventBusContext, useLiveEvents, type EventBus } from "../display/events";
import { useLiveRefresh } from "../display/useLiveRefresh";
import { TopBar } from "../scorer/TopBar";
import { useScorerT } from "../scorer/useTeamworkData";
import { saveInspection } from "./inspectorApi";
import { InspectorTeamList, type InspectorTeamRow } from "./InspectorTeamList";

const RETRY_MS = 5_000;
const SAFETY_REFETCH_MS = 60_000;

/** A paired inspector tablet: the active session's team list and, for the
 * team picked, the inspection checklist (robot inspections spec). */
export function InspectorApp({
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
          <InspectorScreens device={device} unreachable={unreachable} />
        </EventBusContext.Provider>
      </TokenContext.Provider>
    </QueryClientProvider>
  );
}

function InspectorScreens({ device, unreachable }: { device: DeviceSelf; unreachable: boolean }) {
  const { t } = useTranslation();
  const queryClient = useQueryClient();
  useLiveRefresh();
  // The event read carries the active session, which the refresh map leaves alone.
  useLiveEvents(["active_session_changed"], () => void queryClient.invalidateQueries({ queryKey: ["event"] }));
  const event = useEventInfo();
  const settings = useInspectionSettings();
  const sessionId = event.data ? event.data.active_session_id : undefined;

  let body: ReactNode;
  if (sessionId === undefined) body = <p className="device-connecting">{t("connecting")}</p>;
  else if (sessionId === null) body = <p className="scorer-waiting">{t("inspector.waitingSession")}</p>;
  else if (!settings.data) body = <p className="device-connecting">{t("connecting")}</p>;
  else if (settings.data.mode === "off") body = <p className="scorer-waiting">{t("inspector.off")}</p>;
  // Keyed so a new session starts on its team list.
  else body = <InspectorSession key={sessionId} sessionId={sessionId} />;

  return (
    <main className="device-screen scorer inspector">
      <TopBar device={device} fieldLabel={null} onChangeField={null} unreachable={unreachable} />
      <div className="scorer-body">{body}</div>
    </main>
  );
}

function InspectorSession({ sessionId }: { sessionId: number }) {
  const { t } = useTranslation();
  const list = useInspections(sessionId);
  const teams = useTeams();
  const [teamId, setTeamId] = useState<number | null>(null);

  if (!list.data || !teams.data) return <p className="device-connecting">{t("connecting")}</p>;
  if (!list.data.enabled) return <p className="scorer-waiting">{t("inspector.off")}</p>;
  const byId = new Map(teams.data.map((team) => [team.id, team]));
  const rows: InspectorTeamRow[] = list.data.teams.flatMap((row) => {
    const team = byId.get(row.team_id);
    return team ? [{ id: team.id, number: team.number, name: team.name, status: row.status }] : [];
  });
  const picked = teamId === null ? undefined : rows.find((row) => row.id === teamId);
  if (picked) return <InspectorTeam sessionId={sessionId} team={picked} onDone={() => setTeamId(null)} />;
  return <InspectorTeamList teams={rows} onPick={setTeamId} />;
}

function InspectorTeam({ sessionId, team, onDone }: { sessionId: number; team: InspectorTeamRow; onDone: () => void }) {
  const { t, i18n } = useTranslation();
  const sharedT = useScorerT();
  const getToken = useContext(TokenContext);
  const queryClient = useQueryClient();
  const settings = useInspectionSettings();
  const detail = useInspection(sessionId, team.id);
  const timeZone = useSessionTimeZone(sessionId);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const formatTime = useCallback(
    (iso: string) =>
      new Date(iso).toLocaleTimeString(i18n.language, { hour: "2-digit", minute: "2-digit", timeZone: timeZone ?? "UTC" }),
    [i18n.language, timeZone]
  );

  async function onSave(action: InspectionAction, checkedKeys: string[], notes: string) {
    setSaving(true);
    setError(null);
    try {
      const saved = await saveInspection(getToken, sessionId, team.id, { action, checked_keys: checkedKeys, notes });
      queryClient.setQueryData(["inspections", sessionId, team.id], saved);
      void queryClient.invalidateQueries({ queryKey: ["inspections", sessionId], exact: true });
      onDone();
    } catch (failure) {
      // Not queued: the screen stays as it was so the inspector can try again.
      setError(failure instanceof Unreachable ? t("scoring.offline") : t("inspector.saveFailed"));
      setSaving(false);
    }
  }

  if (!detail.data || !settings.data) return <p className="device-connecting">{t("connecting")}</p>;
  return (
    <InspectionChecklist
      // Keyed by team only: a background refetch (another device saving this
      // team) must not remount it and drop the inspector's unsaved ticks.
      key={team.id}
      team={team}
      items={settings.data.items}
      detail={detail.data}
      saving={saving}
      error={error}
      onSave={(action, keys, notes) => void onSave(action, keys, notes)}
      onBack={onDone}
      t={sharedT}
      formatTime={formatTime}
    />
  );
}
