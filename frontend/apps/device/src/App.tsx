import { useCallback, useState } from "react";
import { useTranslation } from "react-i18next";
import { useDeviceSession } from "./useDeviceSession";
import { useDeviceSocket } from "./useDeviceSocket";
import { PairingScreen } from "./screens/PairingScreen";
import { HomeScreen } from "./screens/HomeScreen";
import { BlockedScreen } from "./screens/BlockedScreen";
import { ScorerApp } from "./scorer/ScorerApp";
import { DisplayApp } from "./display/DisplayApp";
import { InspectorApp } from "./inspector/InspectorApp";
import { RECONNECTED, createEventBus } from "./display/events";

export function App() {
  const { t } = useTranslation();
  const session = useDeviceSession();
  const [bus] = useState(createEventBus);
  const [pairingReachable, setPairingReachable] = useState(true);
  const onReachability = useCallback((reachable: boolean) => setPairingReachable(reachable), []);
  const [socketReachable, setSocketReachable] = useState(true);
  const onSocketReachability = useCallback((reachable: boolean) => setSocketReachable(reachable), []);
  const onSocketOpen = useCallback(() => bus.emit({ event: RECONNECTED, data: null }), [bus]);
  const onHome = session.screen.kind === "home";
  useDeviceSocket(onHome ? session.accessToken : null, session.recheck, onSocketReachability, bus.emit, onSocketOpen);

  const unreachable =
    session.screen.kind === "pairing"
      ? !pairingReachable
      : session.unreachable || (onHome && !socketReachable);
  const { screen } = session;

  // A paired Display runs the kiosk screens (display groups design).
  if (screen.kind === "home" && screen.device.role === "display_device" && session.accessToken) {
    return <DisplayApp accessToken={session.accessToken} device={screen.device} bus={bus} unreachable={unreachable} />;
  }

  // A paired scorer or referee tablet runs the scorer shell.
  if (screen.kind === "home" && (screen.device.role === "scorer" || screen.device.role === "referee") && session.accessToken) {
    return <ScorerApp accessToken={session.accessToken} device={screen.device} bus={bus} unreachable={unreachable} />;
  }

  // A paired inspector tablet runs the inspection team list and checklist.
  if (screen.kind === "home" && screen.device.role === "inspector" && session.accessToken) {
    return <InspectorApp accessToken={session.accessToken} device={screen.device} bus={bus} unreachable={unreachable} />;
  }

  return (
    <main className="device-screen">
      {unreachable && (
        <p className="device-banner" role="status">
          {t("unreachable")}
        </p>
      )}
      {screen.kind === "loading" && <p className="device-connecting">{t("connecting")}</p>}
      {screen.kind === "pairing" && <PairingScreen onPaired={session.paired} onReachability={onReachability} />}
      {screen.kind === "home" && <HomeScreen device={screen.device} />}
      {screen.kind === "blocked" && <BlockedScreen name={screen.name} />}
    </main>
  );
}
