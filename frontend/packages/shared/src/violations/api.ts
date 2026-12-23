import type { InspectionSettings } from "../inspection/types";
import type {
  InspectionReadOnlyDetail,
  MatchViolationsSummary,
  TeamNote,
  TeamTotals,
  ViolationCreate,
  ViolationEntry,
  ViolationFilters,
  ViolationRecorded,
  ViolationRequest,
  ViolationType,
  ViolationTypeCreate,
  ViolationUpdate,
} from "./types";

function query(params: Record<string, string | number | undefined>): string {
  const parts = Object.entries(params)
    .filter(([, value]) => value !== undefined)
    .map(([key, value]) => `${key}=${encodeURIComponent(String(value))}`);
  return parts.length ? `?${parts.join("&")}` : "";
}

export function createViolationsApi(request: ViolationRequest) {
  return {
    listTypes: () => request("GET", "/api/violation-types") as Promise<ViolationType[]>,
    createType: (body: ViolationTypeCreate) => request("POST", "/api/violation-types", body) as Promise<ViolationType>,
    matchSummary: (matchId: number) =>
      request("GET", `/api/matches/${matchId}/violations-summary`) as Promise<MatchViolationsSummary>,
    teamSummaries: (teamIds?: number[]) =>
      request("GET", `/api/violations/summary${query({ team_ids: teamIds?.join(",") })}`) as Promise<TeamTotals[]>,
    listViolations: (filters: ViolationFilters = {}) =>
      request("GET", `/api/violations${query({ ...filters })}`) as Promise<ViolationEntry[]>,
    record: (body: ViolationCreate) => request("POST", "/api/violations", body) as Promise<ViolationRecorded>,
    update: (id: number, body: ViolationUpdate) =>
      request("PATCH", `/api/violations/${id}`, body) as Promise<ViolationEntry>,
    remove: (id: number) => request("DELETE", `/api/violations/${id}`) as Promise<unknown>,
    listNotes: (teamId: number) => request("GET", `/api/teams/${teamId}/notes`) as Promise<TeamNote[]>,
    addNote: (teamId: number, body: { text: string; match_id?: number | null }) =>
      request("POST", `/api/teams/${teamId}/notes`, body) as Promise<TeamNote>,
    updateNote: (id: number, body: { text: string }) =>
      request("PATCH", `/api/team-notes/${id}`, body) as Promise<TeamNote>,
    removeNote: (id: number) => request("DELETE", `/api/team-notes/${id}`) as Promise<unknown>,
    /** The read-only inspection view's two reads. */
    teamInspection: (sessionId: number, teamId: number) =>
      request("GET", `/api/sessions/${sessionId}/inspections/${teamId}`) as Promise<InspectionReadOnlyDetail>,
    inspectionSettings: () => request("GET", "/api/event/inspection") as Promise<InspectionSettings>,
  };
}

export type ViolationsApi = ReturnType<typeof createViolationsApi>;
