import { useTranslation } from "react-i18next";
import type { AutonomousTags as Tags } from "@tournament-admin/shared";

/** A side's autonomous result ("Won Autonomous" or "Autonomous Tie") and its "AWP" tag; nothing when it has neither. */
export function AutonomousTags({ tags, className }: { tags: Tags; className: string }) {
  const { t } = useTranslation();
  if (tags.result === null && !tags.awp) return null;
  return (
    <span className={`auto-tags ${className}`}>
      {tags.result === "won" && <span className="auto-tag" data-testid="auto-won">{t("display.wonAutonomous")}</span>}
      {tags.result === "tie" && <span className="auto-tag" data-testid="auto-tie">{t("display.autonomousTie")}</span>}
      {tags.awp && <span className="auto-tag" data-testid="auto-awp">{t("display.awp")}</span>}
    </span>
  );
}
