import { useTranslation } from "react-i18next";
import type { ScorerField } from "./useScorerField";

export interface FlowProps {
  sessionId: number;
  /** The bound field, or null when the tablet moves around. */
  field: ScorerField | null;
  /** The flow reports false while a match or run is open, true when the
   * shell may swap it out (a binding or session change). */
  onIdleChange: (idle: boolean) => void;
}

/** Teamwork scoring (scorer app plan Task 8); a placeholder until then. */
export function TeamworkFlow(_props: FlowProps) {
  const { t } = useTranslation();
  return (
    <section className="scorer-flow" data-testid="teamwork-flow">
      <p className="home__label">{t("scorer.placeholder")}</p>
    </section>
  );
}
