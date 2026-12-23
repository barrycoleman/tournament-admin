import { useCallback, useEffect, useRef, useState, type ReactNode } from "react";
import { useTranslation } from "react-i18next";
import type { ViolationsWorkspaceHandle } from "@tournament-admin/shared";
import type { DeviceSelf } from "../deviceApi";
import { FieldQuestion } from "./FieldQuestion";
import { LeaveConfirm } from "./LeaveConfirm";
import { SkillsFlow } from "./SkillsFlow";
import { TeamsViolations } from "./TeamsViolations";
import { TeamworkFlow } from "./TeamworkFlow";
import { TopBar } from "./TopBar";
import { ViolationsLeaveContext, useViolationsLeaveGuard } from "./violationsLeave";
import { useScorerField, type ScorerField, type ScorerFieldState } from "./useScorerField";

interface View {
  state: ScorerFieldState;
  sessionId: number | null;
  field: ScorerField | null;
}

const sameView = (a: View, b: View) =>
  a.state === b.state &&
  a.sessionId === b.sessionId &&
  a.field?.id === b.field?.id &&
  a.field?.name === b.field?.name &&
  a.field?.purpose === b.field?.purpose;

/** The scorer tablet under its top bar: the field question, the waiting
 * screen, or the teamwork or skills flow for the chosen field. `override`
 * (partner picking) takes the place of all of them while it is set.
 *
 * A binding or session change reaches the screen only while the flow says it
 * is idle, so it never interrupts scoring (spec §7). */
export function ScorerHome({
  device,
  unreachable,
  override,
}: {
  device: DeviceSelf;
  unreachable: boolean;
  override: ReactNode;
}) {
  const { t } = useTranslation();
  const scorer = useScorerField();
  const [idle, setIdle] = useState(true);
  // The open match has changes not sent yet: a field change asks first.
  const [unsaved, setUnsaved] = useState(false);
  const [askLeave, setAskLeave] = useState<(() => void) | null>(null);
  const [teamsOpen, setTeamsOpen] = useState(false);
  const teamsHandle = useRef<ViolationsWorkspaceHandle | null>(null);
  // A field change waiting for Teams… to close: it runs once Teams… has gone, so the flow
  // underneath is visible (not covered) when its leave question or LeaveConfirm is asked.
  const [afterTeams, setAfterTeams] = useState<(() => void) | null>(null);
  useEffect(() => {
    if (teamsOpen || !afterTeams) return;
    setAfterTeams(null);
    afterTeams();
  }, [teamsOpen, afterTeams]);
  /** Closes Teams… (asking about its own open question first), then runs `action`. */
  const closeTeamsThen = useCallback(
    (action: () => void) => {
      if (!teamsOpen) return action();
      const close = () => {
        setTeamsOpen(false);
        setAfterTeams(() => action);
      };
      if (teamsHandle.current) teamsHandle.current.requestLeave(close);
      else close();
    },
    [teamsOpen]
  );
  // An open violations view asks about an unanswered escalation before the field changes.
  const leaveGuard = useViolationsLeaveGuard();
  const canRecord = device.role === "referee";
  // Once everything is sent there is nothing left to ask about.
  if (askLeave && !unsaved) setAskLeave(null);
  const live: View = { state: scorer.state, sessionId: scorer.sessionId, field: scorer.field };
  const [view, setView] = useState<View>(live);
  if (idle && !sameView(view, live)) setView(live);

  // A flow swapped out (by partner picking) starts again idle.
  const overridden = Boolean(override);
  useEffect(() => {
    if (overridden) {
      setIdle(true);
      setUnsaved(false);
    }
  }, [overridden]);

  const { change } = scorer;
  // The field question offers only skills fields after "Skills…" (spec §3.7).
  const [skillsOnly, setSkillsOnly] = useState(false);
  // The tablet's own choice to change field leaves the flow at once, after
  // asking when the open match has changes not sent yet.
  const leaveFor = useCallback(
    (skills: boolean) => {
      setAskLeave(null);
      setIdle(true);
      setUnsaved(false);
      setSkillsOnly(skills);
      change();
    },
    [change]
  );
  const changeField = useCallback(
    () =>
      closeTeamsThen(() =>
        leaveGuard.requestLeave(() => (unsaved ? setAskLeave(() => () => leaveFor(false)) : leaveFor(false)))
      ),
    [unsaved, leaveFor, leaveGuard, closeTeamsThen]
  );
  const askSkills = useCallback(
    () =>
      closeTeamsThen(() =>
        leaveGuard.requestLeave(() => (unsaved ? setAskLeave(() => () => leaveFor(true)) : leaveFor(true)))
      ),
    [unsaved, leaveFor, leaveGuard, closeTeamsThen]
  );
  // Teams… needs a session: it closes if the session goes away.
  if (teamsOpen && view.sessionId === null) setTeamsOpen(false);
  const asking = view.state === "ask";
  useEffect(() => {
    if (!asking) setSkillsOnly(false);
  }, [asking]);

  const inFlow = view.state === "field" || view.state === "roaming";
  const fieldLabel = view.state === "field" ? view.field!.name : view.state === "roaming" ? t("scorer.allFields") : null;

  const canAskSkills =
    view.sessionId !== null &&
    view.state !== "loading" &&
    view.field?.purpose !== "skills" &&
    !(view.state === "ask" && skillsOnly) &&
    (scorer.fields ?? []).some((field) => field.purpose === "skills");

  let body: ReactNode;
  if (override) body = override;
  else if (view.state === "loading") body = <p className="device-connecting">{t("connecting")}</p>;
  else if (view.state === "no-session") body = <p className="scorer-waiting">{t("scorer.waitingSession")}</p>;
  else if (view.state === "ask")
    body = <FieldQuestion fields={scorer.fields ?? []} onChoose={scorer.choose} only={skillsOnly ? "skills" : undefined} />;
  else {
    const Flow = view.field?.purpose === "skills" ? SkillsFlow : TeamworkFlow;
    // Keyed so a new session or field starts the flow afresh.
    body = (
      <Flow
        key={`${view.sessionId}:${view.field?.id ?? "all"}`}
        sessionId={view.sessionId!}
        field={view.field}
        onIdleChange={setIdle}
        onUnsavedChange={setUnsaved}
        deviceId={device.id}
        deviceName={device.name}
        connected={!unreachable}
        canRecord={canRecord}
      />
    );
  }

  return (
    <ViolationsLeaveContext.Provider value={leaveGuard}>
      <TopBar
        device={device}
        fieldLabel={inFlow ? fieldLabel : null}
        onChangeField={view.sessionId !== null && view.state !== "loading" ? changeField : null}
        onSkills={canAskSkills ? askSkills : null}
        onTeams={view.sessionId !== null && view.state !== "loading" ? () => setTeamsOpen(true) : null}
        unreachable={unreachable}
      />
      {/* Teams… covers the flow: hidden (but laid out, so nothing re-measures), its
          feedback bar can't sit over the Teams bar. */}
      <div className={`scorer-body${teamsOpen ? " scorer-body--covered" : ""}`}>
        {askLeave && !override && <LeaveConfirm onStay={() => setAskLeave(null)} onLeave={askLeave} />}
        {body}
      </div>
      {teamsOpen && view.sessionId !== null && (
        <TeamsViolations
          sessionId={view.sessionId}
          canRecord={canRecord}
          connected={!unreachable}
          handleRef={teamsHandle}
          onClose={() => setTeamsOpen(false)}
        />
      )}
    </ViolationsLeaveContext.Provider>
  );
}
