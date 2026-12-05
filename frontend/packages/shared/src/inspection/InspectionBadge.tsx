import type { ScoresheetTranslate } from "../scoresheet";
import type { InspectionStatus } from "./types";

interface Props {
  status: InspectionStatus;
  t: ScoresheetTranslate;
  variant?: "default" | "tv";
}

export function InspectionBadge({ status, t, variant = "default" }: Props) {
  const key = variant === "tv" && status === "not_started" ? "inspection.status.notInspected" : `inspection.status.${status}`;
  return (
    <span className={`inspection-badge inspection-badge--${status}`} data-status={status}>
      {t(key)}
    </span>
  );
}
