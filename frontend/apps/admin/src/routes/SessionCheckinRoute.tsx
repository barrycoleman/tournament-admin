import { useMemo, useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useTranslation } from "react-i18next";
import { useOutletContext } from "react-router-dom";
import { DataGrid, type Column } from "react-data-grid";
import "react-data-grid/lib/styles.css";
import { apiRequest, ApiError, InspectionBadge, statusByTeam, type InspectionStatus } from "@tournament-admin/shared";
import { apiErrorMessage } from "../apiErrorMessage";
import { FieldFailDialog } from "../inspection/FieldFailDialog";
import { InspectionHistoryDialog } from "../inspection/InspectionHistoryDialog";
import { InspectionRowMenu } from "../inspection/InspectionRowMenu";
import { inspectionsKey, useInspectionMutation, useInspections } from "../inspection/useInspections";
import { NextStep } from "../orientation/NextStep";
import { useEvent } from "../orientation/useOrientationData";
import { countCheckedInTeams } from "../schedule/readiness";
import { useScoresheetT } from "../skills/useScoresheetT";
import type { Division, MatchFormat, SessionRead } from "../types";

interface TeamApiRow {
  id: number;
  number: string;
  name: string;
  division_id: number | null;
}

interface ParticipationApiRow {
  id: number;
  session_id: number;
  team_id: number;
  checked_in: boolean;
}

interface CheckinGridRow {
  id: number;
  number: string;
  name: string;
  division: string;
  checkedIn: boolean;
  /** Null while inspection is off, or for a team that isn't checked in. */
  inspection: InspectionStatus | null;
}

type InspectionDialog = { kind: "fieldFail" | "history"; row: CheckinGridRow } | null;

export function SessionCheckinRoute() {
  const { t } = useTranslation();
  const { session } = useOutletContext<{ session: SessionRead }>();
  const queryClient = useQueryClient();
  const [filterText, setFilterText] = useState("");
  const sharedT = useScoresheetT();
  const inspections = useInspections(session.id);
  const inspectionStatus = useMemo(() => statusByTeam(inspections.data), [inspections.data]);
  const inspectionChange = useInspectionMutation(session.id);
  const [menu, setMenu] = useState<{ teamId: number; anchor: HTMLElement } | null>(null);
  const openMenuTeamId = menu?.teamId ?? null;
  const [dialog, setDialog] = useState<InspectionDialog>(null);

  const { data: teams } = useQuery({
    queryKey: ["teams"],
    queryFn: () => apiRequest<TeamApiRow[]>("/api/teams"),
  });
  const { data: divisions } = useQuery({
    queryKey: ["divisions"],
    queryFn: () => apiRequest<Division[]>("/api/divisions"),
  });
  const { data: participants } = useQuery({
    queryKey: ["participants", session.id],
    queryFn: () =>
      apiRequest<ParticipationApiRow[]>(`/api/sessions/${session.id}/participants`),
  });

  const event = useEvent();
  const { data: matchFormat } = useQuery({
    queryKey: ["matchFormat"],
    queryFn: () => apiRequest<MatchFormat>("/api/event/match-format"),
    enabled: Boolean(event.data?.game_plugin_name),
  });

  const divisionNameById = useMemo(() => {
    const map = new Map<number, string>();
    for (const division of divisions ?? []) map.set(division.id, division.name);
    return map;
  }, [divisions]);

  const checkedInByTeamId = useMemo(() => {
    const map = new Map<number, boolean>();
    for (const participation of participants ?? []) {
      map.set(participation.team_id, participation.checked_in);
    }
    return map;
  }, [participants]);

  const allRows: CheckinGridRow[] = useMemo(
    () =>
      (teams ?? []).map((team) => ({
        id: team.id,
        number: team.number,
        name: team.name,
        division: team.division_id !== null ? (divisionNameById.get(team.division_id) ?? "") : "",
        checkedIn: checkedInByTeamId.get(team.id) ?? false,
        inspection: inspectionStatus?.get(team.id) ?? null,
      })),
    [teams, divisionNameById, checkedInByTeamId, inspectionStatus]
  );

  // The menu follows the row's current status, which a live update can change while it's open.
  const menuRow = menu ? allRows.find((row) => row.id === menu.teamId) : undefined;

  const filteredRows = useMemo(() => {
    const query = filterText.trim().toLowerCase();
    if (!query) return allRows;
    return allRows.filter(
      (row) => row.number.toLowerCase().includes(query) || row.name.toLowerCase().includes(query)
    );
  }, [allRows, filterText]);

  const sortedRows = useMemo(
    () =>
      [...filteredRows].sort((a, b) =>
        a.division !== b.division
          ? a.division.localeCompare(b.division)
          : a.number.localeCompare(b.number, undefined, { numeric: true })
      ),
    [filteredRows]
  );

  const toggleMutation = useMutation({
    mutationFn: ({ teamId, checkedIn }: { teamId: number; checkedIn: boolean }) =>
      apiRequest(`/api/sessions/${session.id}/participants`, {
        method: "POST",
        body: { team_id: teamId, checked_in: checkedIn },
      }),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ["participants", session.id] });
      queryClient.invalidateQueries({ queryKey: inspectionsKey(session.id), exact: true });
    },
  });

  const bulkMutation = useMutation({
    mutationFn: async (checkedIn: boolean) => {
      // Promise.allSettled, not Promise.all: Promise.all rejects (and
      // stops waiting) on the FIRST failure, abandoning whatever writes
      // already succeeded with no cache refresh for them. Settling every
      // request first, then invalidating in onSettled below (not
      // onSuccess), means rows that did succeed are still reflected even
      // if one of the others failed.
      const results = await Promise.allSettled(
        sortedRows.map((row) =>
          apiRequest(`/api/sessions/${session.id}/participants`, {
            method: "POST",
            body: { team_id: row.id, checked_in: checkedIn },
          })
        )
      );
      const firstFailure = results.find(
        (result): result is PromiseRejectedResult => result.status === "rejected"
      );
      if (firstFailure) {
        throw firstFailure.reason;
      }
    },
    onSettled: () => {
      queryClient.invalidateQueries({ queryKey: ["participants", session.id] });
      queryClient.invalidateQueries({ queryKey: inspectionsKey(session.id), exact: true });
    },
  });

  const showDivisionColumn = (divisions?.length ?? 0) > 1;

  const checkedCount = allRows.filter((row) => row.checkedIn).length;
  // The readiness rule (every division can fill one match), except that a
  // division with no teams at all can never fill one, so it doesn't count.
  const teamsNeeded = matchFormat ? matchFormat.teams_per_alliance * matchFormat.alliance_count : 0;
  const divisionIds: (number | null)[] =
    divisions && divisions.length > 1
      ? divisions
          .map((division) => division.id)
          .filter((id) => (teams ?? []).some((team) => team.division_id === id))
      : [null];
  const enoughCheckedIn =
    teams !== undefined &&
    participants !== undefined &&
    divisions !== undefined &&
    teamsNeeded > 0 &&
    divisionIds.length > 0 &&
    divisionIds.every(
      (id) => countCheckedInTeams(teams, participants, id) >= teamsNeeded
    );

  const columns: Column<CheckinGridRow>[] = useMemo(() => {
    const base: Column<CheckinGridRow>[] = [
      { key: "number", name: t("sessions.checkin.columnNumber") },
      { key: "name", name: t("sessions.checkin.columnName") },
    ];
    if (showDivisionColumn) {
      base.push({ key: "division", name: t("sessions.checkin.columnDivision") });
    }
    base.push({
      key: "checkedIn",
      name: t("sessions.checkin.columnCheckedIn"),
      // `tabIndex` comes from the grid's roving focus: 0 only while this
      // cell is active, so arrowing onto the cell focuses the checkbox and
      // Space toggles it.
      renderCell: ({ row, tabIndex }) => (
        <input
          type="checkbox"
          tabIndex={tabIndex}
          aria-label={t("sessions.checkin.toggleAction", { name: row.name })}
          checked={row.checkedIn}
          onChange={(event) =>
            toggleMutation.mutate({ teamId: row.id, checkedIn: event.target.checked })
          }
        />
      ),
    });
    if (inspectionStatus !== null) {
      base.push({
        key: "inspection",
        name: t("inspection.column"),
        renderCell: ({ row, tabIndex }) =>
          row.inspection === null ? null : (
            <span className="checkin-inspection">
              <InspectionBadge status={row.inspection} t={sharedT} />
              <button
                type="button"
                className="btn btn-small btn-grid"
                tabIndex={tabIndex}
                aria-haspopup="menu"
                aria-expanded={openMenuTeamId === row.id}
                aria-label={t("inspection.menu.label", { name: row.name })}
                onClick={(event) => {
                  const anchor = event.currentTarget;
                  setMenu((open) => (open?.teamId === row.id ? null : { teamId: row.id, anchor }));
                }}
              >
                ⋯
              </button>
            </span>
          ),
      });
    }
    return base;
  }, [t, showDivisionColumn, toggleMutation, inspectionStatus, sharedT, openMenuTeamId]);

  return (
    <div>
      <div className="toolbar">
        <input
          className="input"
          placeholder={t("sessions.checkin.filterPlaceholder")}
          aria-label={t("sessions.checkin.filterPlaceholder")}
          value={filterText}
          onChange={(event) => setFilterText(event.target.value)}
        />
        <button className="btn btn-small" onClick={() => bulkMutation.mutate(true)}>
          {t("sessions.checkin.checkInAllVisible")}
        </button>
        <button className="btn btn-small" onClick={() => bulkMutation.mutate(false)}>
          {t("sessions.checkin.checkOutAllVisible")}
        </button>
      </div>
      {bulkMutation.isError && (
        <p className="alert alert-danger" role="alert">
          {bulkMutation.error instanceof ApiError ? bulkMutation.error.detail : t("errors.generic")}
        </p>
      )}
      {toggleMutation.isError && (
        <p className="alert alert-danger" role="alert">
          {toggleMutation.error instanceof ApiError ? toggleMutation.error.detail : t("errors.generic")}
        </p>
      )}
      {teams && participants && (
        <p>
          {t("sessions.checkin.progress", { checked: checkedCount, total: allRows.length })}
        </p>
      )}
      {enoughCheckedIn && (
        <NextStep to={`/sessions/${session.id}/schedule`}>{t("sessions.checkin.nextPlanMatches")}</NextStep>
      )}
      {inspectionChange.isError && dialog === null && (
        <p className="alert alert-danger" role="alert">
          {apiErrorMessage(inspectionChange.error, t("errors.generic"))}
        </p>
      )}
      <DataGrid columns={columns} rows={sortedRows} rowKeyGetter={(row) => row.id} />
      {menu && menuRow && menuRow.inspection !== null && (
        <InspectionRowMenu
          anchor={menu.anchor}
          status={menuRow.inspection}
          inspectTo={`/sessions/${session.id}/inspection?team=${menuRow.id}`}
          onFieldFail={() => {
            inspectionChange.reset();
            setDialog({ kind: "fieldFail", row: menuRow });
          }}
          onClearFieldFail={() => inspectionChange.mutate({ kind: "clearFieldFail", teamId: menuRow.id })}
          onHistory={() => setDialog({ kind: "history", row: menuRow })}
          onClose={() => setMenu(null)}
        />
      )}
      {dialog?.kind === "fieldFail" && (
        <FieldFailDialog
          teamNumber={dialog.row.number}
          busy={inspectionChange.isPending}
          error={inspectionChange.isError ? apiErrorMessage(inspectionChange.error, t("errors.generic")) : null}
          onConfirm={(reason) =>
            inspectionChange.mutate(
              { kind: "fieldFail", teamId: dialog.row.id, reason },
              { onSuccess: () => setDialog(null) }
            )
          }
          onClose={() => {
            inspectionChange.reset();
            setDialog(null);
          }}
        />
      )}
      {dialog?.kind === "history" && (
        <InspectionHistoryDialog
          sessionId={session.id}
          teamId={dialog.row.id}
          teamLabel={`${dialog.row.number} ${dialog.row.name}`}
          timeZone={session.timezone}
          onClose={() => setDialog(null)}
        />
      )}
    </div>
  );
}
