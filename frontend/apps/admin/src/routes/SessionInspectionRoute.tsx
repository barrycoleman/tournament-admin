import { useCallback, useMemo, useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { useTranslation } from "react-i18next";
import { Link, useOutletContext, useSearchParams } from "react-router-dom";
import {
  apiRequest,
  InspectionBadge,
  InspectionChecklist,
  orderInspectionTeams,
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

/** The session's inspection screen: the same team list and checklist as the
 * inspector tablet. `?team=<id>` opens a team's checklist directly. */
export function SessionInspectionRoute() {
  const { t } = useTranslation();
  const { session } = useOutletContext<{ session: SessionRead }>();
  const [searchParams, setSearchParams] = useSearchParams();
  const settings = useInspectionSettings();
  const list = useInspections(session.id);
  const teams = useQuery({ queryKey: ["teams"], queryFn: () => apiRequest<TeamSummary[]>("/api/teams") });

  // Only a query with nothing cached is an error page. A failed refetch (the
  // admin app doesn't retry) keeps the last data, so an open checklist and its
  // unsaved ticks stay on screen.
  if ((!settings.data && settings.isError) || (!list.data && list.isError) || (!teams.data && teams.isError)) {
    return (
      <p className="alert alert-danger" role="alert">
        {t("errors.generic")}
      </p>
    );
  }
  if (!settings.data || !list.data || !teams.data) return <p>{t("sessions.loading")}</p>;
  const refreshFailed = settings.isError || list.isError || teams.isError;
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
        refreshFailed={refreshFailed}
        onDone={closeTeam}
      />
    );
  }
  return (
    <>
      {refreshFailed && <StaleNotice />}
      <TeamList teams={rows} onPick={(id) => setSearchParams({ team: String(id) })} />
    </>
  );
}

/** A refetch failed: what's on screen is the last data that loaded. */
function StaleNotice() {
  const { t } = useTranslation();
  return (
    <p className="alert alert-warning" role="status">
      {t("inspection.refreshFailed")}
    </p>
  );
}

function TeamList({ teams, onPick }: { teams: TeamRow[]; onPick: (teamId: number) => void }) {
  const { t } = useTranslation();
  const sharedT = useScoresheetT();
  const [search, setSearch] = useState("");
  const shown = useMemo(() => orderInspectionTeams(teams, search), [teams, search]);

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
  refreshFailed,
  onDone,
}: {
  session: SessionRead;
  team: TeamRow;
  items: { key: string; text: string }[];
  /** A refetch of the list, checklist or teams failed; the last data stays. */
  refreshFailed: boolean;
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

  if (!detail.data && detail.isError) {
    return (
      <p className="alert alert-danger" role="alert">
        {t("errors.generic")}
      </p>
    );
  }
  if (!detail.data) return <p>{t("sessions.loading")}</p>;
  return (
    <>
      {(refreshFailed || detail.isError) && <StaleNotice />}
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
    </>
  );
}
