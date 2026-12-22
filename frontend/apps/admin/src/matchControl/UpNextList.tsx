import { useTranslation } from "react-i18next";
import type { LiveMatch } from "@tournament-admin/shared";
import type { TeamSummary } from "../types";

export function UpNextList({
  matches,
  teams,
  fieldName,
  onQueue,
}: {
  matches: LiveMatch[];
  teams: Map<number, TeamSummary>;
  fieldName: (id: number | null) => string;
  onQueue: (matchId: number) => void;
}) {
  const { t } = useTranslation();
  if (matches.length === 0) return null;
  const versus = t("matchControl.versus");
  return (
    <div className="up-next">
      <h3>{t("matchControl.upNextHeading")}</h3>
      <ul className="list-plain">
        {matches.map((m) => (
          <li key={m.id}>
            <button className="btn btn-small" type="button" onClick={() => onQueue(m.id)}>
              {[
                m.label,
                fieldName(m.field_id),
                m.alliances.map((a) => a.team_ids.map((id) => teams.get(id)?.number ?? "?").join(" ")).join(` ${versus} `),
              ].join(" · ")}
            </button>
          </li>
        ))}
      </ul>
    </div>
  );
}
