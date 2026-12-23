import type { ScoresheetTranslate } from "../scoresheet";
import { InspectionBadge } from "../inspection/InspectionBadge";
import type { InspectionItem } from "../inspection/types";
import type { InspectionReadOnlyDetail, ViolationTeam } from "./types";

interface Props {
  team: Pick<ViolationTeam, "number" | "name">;
  items: InspectionItem[];
  detail: InspectionReadOnlyDetail;
  t: ScoresheetTranslate;
  formatTime: (iso: string) => string;
}

/** A team's inspection as the referee sees it: nothing to change. */
export function InspectionReadOnly({ team, items, detail, t, formatTime }: Props) {
  const checked = new Set(detail.checked_keys);
  return (
    <section className="violations-inspection">
      <h3 className="violations-inspection__team">
        <span className="violations-inspection__number">{team.number}</span> {team.name}{" "}
        <InspectionBadge status={detail.status} t={t} />
      </h3>
      {detail.updated_by && detail.updated_at ? (
        <p className="violations-inspection__saved">
          {t("inspection.lastSaved", { by: detail.updated_by, time: formatTime(detail.updated_at) })}
        </p>
      ) : null}
      <ul className="violations-inspection__items">
        {items.map((item) => {
          const ticked = checked.has(item.key);
          return (
            <li key={item.key} className={ticked ? "is-ticked" : "is-unticked"}>
              <span className="violations-inspection__mark" aria-hidden="true">
                {ticked ? "\u2713" : "\u25CB"}
              </span>
              <span className="violations-inspection__text">{item.text}</span>{" "}
              <span className="violations-inspection__state">
                {ticked ? t("violations.inspection.ticked") : t("violations.inspection.unticked")}
              </span>
            </li>
          );
        })}
      </ul>
      <h4 className="violations-inspection__notes-title">{t("inspection.notes")}</h4>
      <p className="violations-inspection__notes">{detail.notes || t("violations.inspection.noNotes")}</p>
    </section>
  );
}
