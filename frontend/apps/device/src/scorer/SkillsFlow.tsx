import { useTranslation } from "react-i18next";
import type { FlowProps } from "./TeamworkFlow";

/** Skills scoring on a skills field (scorer app plan Task 9); a placeholder until then. */
export function SkillsFlow(_props: FlowProps) {
  const { t } = useTranslation();
  return (
    <section className="scorer-flow" data-testid="skills-flow">
      <p className="home__label">{t("scorer.placeholder")}</p>
    </section>
  );
}
