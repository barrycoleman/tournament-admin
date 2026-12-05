import { useCallback, useMemo, useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { useTranslation } from "react-i18next";
import { Link, useOutletContext, useSearchParams } from "react-router-dom";
import {
  apiRequest,
  InspectionBadge,
  InspectionChecklist,
  type InspectionAction,
  type InspectionStatus,
} from "@tournament-admin/shared";
import { apiErrorMessage } from "../apiErrorMessage";
import { useInspection, useInspectionMutation, useInspections } from "../inspection/useInspections";
import { useInspectionSettings } from "../inspection/useInspectionSettings";
import { formatMatchTime } from "../matchTime";
import { useScoresheetT } from "../skills/useScoresheetT";
import type { SessionRead, TeamSummary } from "../types";

interface TeamRow {
  id: number;
  number: string;
  name: string;
  status: InspectionStatus;
}

const STILL_TO_DO: ReadonlySet<InspectionStatus> = new Set(["not_started", "partial"]);

/** The session's inspection screen: the same team list and checklist as the
 * inspector tablet. `?team=<id>` opens a team's checklist directly. */
export function SessionInspectionRoute() {
  const { t } = useTranslation();
  const { session } = useOutletContext<{ session: SessionRead }>();
  const [searchParams, setSearchParams] = useSearchParams();
  const settings = useInspectionSettings();
  const list = useInspections(session.id);
  const teams = useQuery({ queryKey: ["teams"], queryFn: () => apiRequest<TeamSummary[]>("/api/teams") });

  if (settings.isError || list.isError || teams.isError) {
    return (
      <p className="alert alert-danger" role="alert">
        {t("errors.generic")}
      </p>
    );
  }
  if (!settings.data || !list.data || !teams.data) return <p>{t("sessions.loading")}</p>;
  if (settings.data.mode === "off" || !list.data.enabled) {
    return (
      <p className="field__hint">
        {t("inspection.off")} <Link to="/events/setup">{t("inspection.eventSetupLink")}</Link>
      </p>
    );
  }

  const byId = new Map(teams.data.map((team) => [team.id, team]));
  const rows: TeamRow[] = list.data.teams.flatMap((row) => {
    const team = byId.get(row.team_id);
    return team ? [{ id: team.id, number: team.number, name: team.name, status: row.status }] : [];
  });
  const teamId = Number(searchParams.get("team"));
  const picked = rows.find((row) => row.id === teamId);
  const closeTeam = () => setSearchParams({});

  if (picked) {
    return (
      <TeamChecklist
        key={picked.id}
        session={session}
        team={picked}
        items={settings.data.items}
        onDone={closeTeam}
      />
    );
  }
  return <TeamList teams={rows} onPick={(id) => setSearchParams({ team: String(id) })} />;
}

function TeamList({ teams, onPick }: { teams: TeamRow[]; onPick: (teamId: number) => void }) {
  const { t } = useTranslation();
  const sharedT = useScoresheetT();
  const [search, setSearch] = useState("");
  const shown = useMemo(() => {
    const needle = search.trim().toLowerCase();
    return teams
      .filter((team) => team.number.toLowerCase().includes(needle))
      .sort(
        (a, b) =>
          Number(STILL_TO_DO.has(b.status)) - Number(STILL_TO_DO.has(a.status)) ||
          a.number.localeCompare(b.number, undefined, { numeric: true })
      );
  }, [teams, search]);

  return (
    <div className="inspection-teams">
      <div className="toolbar">
        <input
          type="search"
          className="input"
          aria-label={t("inspection.search")}
          placeholder={t("inspection.search")}
          value={search}
          onChange={(event) => setSearch(event.target.value)}
        />
      </div>
      {teams.length === 0 && <p className="field__hint">{t("inspection.noTeams")}</p>}
      <ul className="inspection-teams__rows" aria-label={t("inspection.teams")}>
        {shown.map((team) => (
          <li key={team.id}>
            <button type="button" className="inspection-team" onClick={() => onPick(team.id)}>
              <span className="inspection-team__number">{team.number}</span>
              <span className="inspection-team__name">{team.name}</span>
              <InspectionBadge status={team.status} t={sharedT} />
            </button>
          </li>
        ))}
      </ul>
    </div>
  );
}

function TeamChecklist({
  session,
  team,
  items,
  onDone,
}: {
  session: SessionRead;
  team: TeamRow;
  items: { key: string; text: string }[];
  onDone: () => void;
}) {
  const { t, i18n } = useTranslation();
  const sharedT = useScoresheetT();
  const detail = useInspection(session.id, team.id);
  const save = useInspectionMutation(session.id);
  const [error, setError] = useState<string | null>(null);
  const formatTime = useCallback(
    (iso: string) => formatMatchTime(iso, session.timezone, false, i18n.language),
    [session.timezone, i18n.language]
  );

  function onSave(action: InspectionAction, checkedKeys: string[], notes: string) {
    setError(null);
    save.mutate(
      { kind: "save", teamId: team.id, action, checkedKeys, notes },
      {
        onSuccess: onDone,
        // The screen stays as it was, so the admin can try again.
        onError: (failure) => setError(apiErrorMessage(failure, t("inspection.saveFailed"))),
      }
    );
  }

  if (detail.isError) {
    return (
      <p className="alert alert-danger" role="alert">
        {t("errors.generic")}
      </p>
    );
  }
  if (!detail.data) return <p>{t("sessions.loading")}</p>;
  return (
    <InspectionChecklist
      team={team}
      items={items}
      detail={detail.data}
      saving={save.isPending}
      error={error}
      onSave={onSave}
      onBack={onDone}
      t={sharedT}
      formatTime={formatTime}
    />
  );
}
