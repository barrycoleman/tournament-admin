import { useCallback, useEffect, useState, type ReactNode } from "react";
import { useTranslation } from "react-i18next";
import type { DeviceSelf } from "../deviceApi";
import { FieldQuestion } from "./FieldQuestion";
import { SkillsFlow } from "./SkillsFlow";
import { TeamworkFlow } from "./TeamworkFlow";
import { TopBar } from "./TopBar";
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
  const live: View = { state: scorer.state, sessionId: scorer.sessionId, field: scorer.field };
  const [view, setView] = useState<View>(live);
  if (idle && !sameView(view, live)) setView(live);

  // A flow swapped out (by partner picking) starts again idle.
  const overridden = Boolean(override);
  useEffect(() => {
    if (overridden) setIdle(true);
  }, [overridden]);

  const { change } = scorer;
  // The field question offers only skills fields after "Skills…" (spec §3.7).
  const [skillsOnly, setSkillsOnly] = useState(false);
  // The tablet's own choice to change field leaves the flow at once.
  const changeField = useCallback(() => {
    setIdle(true);
    setSkillsOnly(false);
    change();
  }, [change]);
  const askSkills = useCallback(() => {
    setIdle(true);
    setSkillsOnly(true);
    change();
  }, [change]);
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
        deviceId={device.id}
        deviceName={device.name}
        connected={!unreachable}
      />
    );
  }

  return (
    <>
      <TopBar
        device={device}
        fieldLabel={inFlow ? fieldLabel : null}
        onChangeField={view.sessionId !== null && view.state !== "loading" ? changeField : null}
        onSkills={canAskSkills ? askSkills : null}
        unreachable={unreachable}
      />
      <div className="scorer-body">{body}</div>
    </>
  );
}
