import { createContext, useCallback, useContext } from "react";
import { useQuery } from "@tanstack/react-query";
import {
  inDivision,
  type AutonomousFormat,
  type AllianceScore,
  type DisplayGroupState,
  type FieldSetLive,
  type InspectionDetail,
  type InspectionList,
  type InspectionSettings,
  type LiveMatch,
  type TeamTotals,
  type Moment,
  type SkillsSet,
  type SoundSlot,
} from "@tournament-admin/shared";
import { getAudio, getJson } from "../deviceApi";

// Sound is switched per TV (`device.play_sounds`), never per group.
export interface DisplayMeGroup extends DisplayGroupState {
  field_set: FieldSetLive | null;
}
export interface DisplayMe {
  device: { id: number; name: string; play_sounds: boolean };
  session_id: number | null;
  group: DisplayMeGroup | null;
}
export interface EventInfo {
  id: number;
  name: string;
  active_session_id: number | null;
  game_plugin_name: string | null;
}
export type GameModel = "head_to_head" | "cooperative_score";
export interface MatchFormat {
  game_model: GameModel;
  autonomous_seconds: number;
  driver_seconds: number;
  alliance_count: number;
  teams_per_alliance: number;
  moments: Moment[];
  /** The game's autonomous winner and win point fields; null when it has none. */
  autonomous?: AutonomousFormat | null;
}
export interface Team {
  id: number;
  number: string;
  name: string;
  division_id: number | null;
  city: string | null;
  state: string | null;
  country: string | null;
}
export interface Division {
  id: number;
  name: string;
}
export interface Field {
  id: number;
  field_set_id: number;
  name: string;
}
export interface FieldSet {
  id: number;
  session_id: number;
  name: string;
  division_id: number | null;
  purpose: "teamwork" | "skills";
}
export interface SessionInfo {
  id: number;
  label: string;
  timezone: string | null;
}
export interface Ranking {
  team_id: number;
  division_id: number | null;
  rank: number;
  win_points: number;
  strength_of_schedule: number;
  average_score: number;
  matches_played: number;
}
export interface Participant {
  id: number;
  session_id: number;
  team_id: number;
  checked_in: boolean;
}
export interface SkillsSettings {
  enabled: boolean;
  attempts: Record<string, number>;
  types: { key: string; label: string; run_seconds?: number | null }[];
}
/** GET /api/sessions/{id}/skills: each skills type with the runs a team may take in this session. */
export interface SessionSkills {
  types: { key: string; label: string; run_seconds: number | null; allowed: number }[];
}
export interface SkillsRankingRow {
  rank: number;
  team_id: number;
  score: number;
  attempts: number[];
}
export interface SkillsAttempt {
  id: number;
  team_id: number;
  skills_type: string;
  score: number;
  recorded_at: string;
  field_id: number | null;
}
export interface FinalsBracket {
  id: number;
  session_id: number;
  division_id: number | null;
  field_set_id: number;
  format: "single_elimination" | "score_chase";
  bracket_size: number;
  status: string;
  alliance_selection: "captain_pick" | "seed_pairing";
  /** Partner-picking state; present only while alliances are being selected. */
  selection: {
    captain_team_id: number | null;
    invitable_team_ids: number[];
    declined_team_ids: number[];
    pending_team_id: number | null;
    alliances_formed: number;
    alliances_target: number;
    last_step: { kind: "accept" | "decline"; captain_team_id: number; team_id: number } | null;
  } | null;
  alliances: { id: number; seed: number; team_ids: number[]; unavailable: boolean }[];
  runs: { match_id: number; bracket_alliance_id: number | null; status: string; score: number | null }[];
  results: { bracket_alliance_id: number; score: number; rank: number }[];
  matchups: {
    id: number;
    round_number: number;
    position: number;
    matchup_number: number | null;
    alliance_a_id: number | null;
    alliance_b_id: number | null;
    winner_alliance_id: number | null;
  }[];
}
/** One row of GET /api/sounds: whether the event replaced a slot's default. */
export interface EventSound {
  slot: SoundSlot;
  replaced: boolean;
  filename: string | null;
  uploaded_at: string | null;
}
export interface ScoresheetFieldInfo {
  name: string;
  label: string;
  data_type: string;
  options: (string | number)[] | null;
}

/** Returns the device's current access token (it is renewed every half hour). */
export const TokenContext = createContext<() => string>(() => "");

export const paths = {
  me: "/api/displays/me",
  sounds: "/api/sounds",
  soundAudio: (slot: SoundSlot, useDefault: boolean) => `/api/sounds/${slot}/audio${useDefault ? "?default=1" : ""}`,
  event: "/api/event",
  matchFormat: "/api/event/match-format",
  scoresheet: "/api/event/scoresheet-schema",
  divisions: "/api/divisions",
  teams: "/api/teams",
  sessions: "/api/sessions",
  skillsSettings: "/api/skills/settings",
  matches: (sessionId: number) => `/api/matches?session_id=${sessionId}`,
  scores: (sessionId: number) => `/api/scores?session_id=${sessionId}`,
  fields: (sessionId: number) => `/api/fields?session_id=${sessionId}`,
  fieldSets: (sessionId: number) => `/api/field-sets?session_id=${sessionId}`,
  rankings: (sessionId: number, divisionId: number | null) =>
    divisionId === null
      ? `/api/rankings?session_id=${sessionId}`
      : `/api/rankings?session_id=${sessionId}&division_id=${divisionId}`,
  skillsRankings: (sessionId: number, tab: string) =>
    `/api/skills/rankings?tab=${encodeURIComponent(tab)}&session_id=${sessionId}`,
  skillsSet: (fieldSetId: number) => `/api/field-sets/${fieldSetId}/skills`,
  liveScores: (fieldSetId: number) => `/api/displays/live-scores?field_set_id=${fieldSetId}`,
  participants: (sessionId: number) => `/api/sessions/${sessionId}/participants`,
  skillsAttempts: (sessionId: number) => `/api/sessions/${sessionId}/skills/attempts`,
  sessionSkills: (sessionId: number) => `/api/sessions/${sessionId}/skills`,
  skillsSchema: (skillsType: string) => `/api/skills/types/${encodeURIComponent(skillsType)}/schema`,
  finals: (sessionId: number, divisionId: number | null) =>
    divisionId === null
      ? `/api/finals?session_id=${sessionId}`
      : `/api/finals?session_id=${sessionId}&division_id=${divisionId}`,
  allFinals: (sessionId: number) => `/api/finals?session_id=${sessionId}&all_divisions=true`,
  inspectionSettings: "/api/event/inspection",
  inspections: (sessionId: number) => `/api/sessions/${sessionId}/inspections`,
  inspection: (sessionId: number, teamId: number) => `/api/sessions/${sessionId}/inspections/${teamId}`,
};

export function useFetchJson() {
  const getToken = useContext(TokenContext);
  return useCallback(<T,>(path: string) => getJson<T>(path, getToken()), [getToken]);
}

export function useFetchAudio() {
  const getToken = useContext(TokenContext);
  return useCallback((path: string) => getAudio(path, getToken()), [getToken]);
}

function useJson<T>(queryKey: readonly unknown[], path: string) {
  const fetchJson = useFetchJson();
  return useQuery({ queryKey, queryFn: () => fetchJson<T>(path) });
}

export const useMe = () => useJson<DisplayMe>(["me"], paths.me);
export const useEventInfo = () => useJson<EventInfo>(["event"], paths.event);
export const useMatchFormat = () => useJson<MatchFormat>(["matchFormat"], paths.matchFormat);
export const useScoresheetSchema = () => useJson<ScoresheetFieldInfo[]>(["scoresheetSchema"], paths.scoresheet);
export const useDivisions = () => useJson<Division[]>(["divisions"], paths.divisions);
export const useTeams = () => useJson<Team[]>(["teams"], paths.teams);
export const useSessions = () => useJson<SessionInfo[]>(["sessions"], paths.sessions);
export const useSkillsSettings = () => useJson<SkillsSettings>(["skillsSettings"], paths.skillsSettings);
export const useMatches = (sessionId: number) => useJson<LiveMatch[]>(["matches", sessionId], paths.matches(sessionId));
export const useScores = (sessionId: number) => useJson<AllianceScore[]>(["scores", sessionId], paths.scores(sessionId));
export const useFields = (sessionId: number) => useJson<Field[]>(["fields", sessionId], paths.fields(sessionId));
export const useFieldSets = (sessionId: number) => useJson<FieldSet[]>(["fieldSets", sessionId], paths.fieldSets(sessionId));
export const useRankings = (sessionId: number, divisionId: number | null) =>
  useJson<Ranking[]>(["rankings", sessionId, divisionId], paths.rankings(sessionId, divisionId));
export const useSkillsRankings = (sessionId: number, tab: string) =>
  useJson<SkillsRankingRow[]>(["skillsRankings", sessionId, tab], paths.skillsRankings(sessionId, tab));
export const useSkillsSet = (fieldSetId: number) =>
  useJson<SkillsSet>(["skillsSet", fieldSetId], paths.skillsSet(fieldSetId));
/** A skills set's state, or nothing (no request) when there is no set to read. */
export function useOptionalSkillsSet(fieldSetId: number | null) {
  const fetchJson = useFetchJson();
  return useQuery({
    queryKey: ["skillsSet", fieldSetId],
    queryFn: () => fetchJson<SkillsSet>(paths.skillsSet(fieldSetId!)),
    enabled: fieldSetId !== null,
  });
}
export const useEventSounds = () => useJson<EventSound[]>(["sounds"], paths.sounds);
export const useSkillsAttempts = (sessionId: number) =>
  useJson<SkillsAttempt[]>(["skillsAttempts", sessionId], paths.skillsAttempts(sessionId));
export const useSessionSkills = (sessionId: number) =>
  useJson<SessionSkills>(["sessionSkills", sessionId], paths.sessionSkills(sessionId));
/** A skills type's scoresheet, or nothing (no request) before a type is known. */
export function useSkillsSchema(skillsType: string | null) {
  const fetchJson = useFetchJson();
  return useQuery({
    queryKey: ["skillsSchema", skillsType],
    queryFn: () => fetchJson<ScoresheetFieldInfo[]>(paths.skillsSchema(skillsType!)),
    enabled: skillsType !== null,
  });
}
export const useParticipants = (sessionId: number) =>
  useJson<Participant[]>(["participants", sessionId], paths.participants(sessionId));
export const useFinals = (sessionId: number, divisionId: number | null) =>
  useJson<FinalsBracket[]>(["finals", sessionId, divisionId], paths.finals(sessionId, divisionId));
/** Every division's finals brackets for a session, or nothing (no request)
 * when there is no session to read. */
export function useAllDivisionsFinals(sessionId: number | null) {
  const fetchJson = useFetchJson();
  return useQuery({
    queryKey: ["finals", sessionId, "allDivisions"],
    queryFn: () => fetchJson<FinalsBracket[]>(paths.allFinals(sessionId!)),
    enabled: sessionId !== null,
  });
}

export const useInspectionSettings = () => useJson<InspectionSettings>(["inspectionSettings"], paths.inspectionSettings);
/** The session's inspection statuses, or nothing (no request) without a session. */
export function useInspections(sessionId: number | null) {
  const fetchJson = useFetchJson();
  return useQuery({
    queryKey: ["inspections", sessionId],
    queryFn: () => fetchJson<InspectionList>(paths.inspections(sessionId!)),
    enabled: sessionId !== null,
  });
}
/** One team's inspection, with its ticks, notes and history. */
export const useInspection = (sessionId: number, teamId: number) =>
  useJson<InspectionDetail>(["inspections", sessionId, teamId], paths.inspection(sessionId, teamId));

/** Violation totals for the given teams (the field TV's markers); no request
 * until there are teams. Kept live by `violations_changed`. */
export function useViolationSummaries(teamIds: number[]) {
  const fetchJson = useFetchJson();
  const ids = [...teamIds].sort((a, b) => a - b);
  return useQuery({
    queryKey: ["violations", "summary", ids],
    queryFn: () => fetchJson<TeamTotals[]>(`/api/violations/summary?team_ids=${ids.join(",")}`),
    enabled: ids.length > 0,
  });
}

export function useTeamsById(): Map<number, Team> | undefined {
  const teams = useTeams();
  return teams.data ? new Map(teams.data.map((team) => [team.id, team])) : undefined;
}

/** The session's zone; null once the sessions have loaded and it has none
 * (times then show in UTC); undefined while the sessions are still loading. */
export function useSessionTimeZone(sessionId: number): string | null | undefined {
  const sessions = useSessions();
  if (!sessions.data) return undefined;
  return sessions.data.find((s) => s.id === sessionId)?.timezone ?? null;
}

/** The event's only division, or null when it has several. */
export function useSoleDivisionId(): number | null {
  const divisions = useDivisions();
  return divisions.data?.length === 1 ? divisions.data[0].id : null;
}

/** Rankings for a division, plus the rows that carry no division when the
 * screen has no division or the division is the event's only one (a
 * single-division event's); each team once, in rank order. */
export function useMergedRankings(sessionId: number, divisionId: number | null): Ranking[] | undefined {
  const divisions = useDivisions();
  const sole = useSoleDivisionId();
  const own = useRankings(sessionId, divisionId);
  const unscoped = useRankings(sessionId, null);
  const withUnscoped = divisionId === null || divisionId === sole;
  if (!divisions.data || !own.data || (withUnscoped && !unscoped.data)) return undefined;
  const seen = new Set<number>();
  const rows: Ranking[] = [];
  for (const row of [...own.data, ...(withUnscoped ? unscoped.data! : [])]) {
    if (!seen.has(row.team_id)) {
      seen.add(row.team_id);
      rows.push(row);
    }
  }
  return rows.sort((a, b) => a.rank - b.rank);
}

/** Team id -> current session rank in the division. */
export function useRanks(sessionId: number, divisionId: number | null): Map<number, number> | undefined {
  const rows = useMergedRankings(sessionId, divisionId);
  return rows ? new Map(rows.map((row) => [row.team_id, row.rank])) : undefined;
}

/** The match filter for a screen's division (see the shared inDivision rule). */
export function useDivisionFilter(divisionId: number | null): (row: { division_id: number | null }) => boolean {
  const sole = useSoleDivisionId();
  return inDivision(divisionId, sole);
}

/** The division's newest finals bracket (no-division brackets count only for
 * a screen with no division or the event's only division); null when none
 * exists yet, undefined while loading. */
export function useNewestFinals(sessionId: number, divisionId: number | null): FinalsBracket | null | undefined {
  const divisions = useDivisions();
  const sole = useSoleDivisionId();
  const own = useFinals(sessionId, divisionId ?? sole);
  const unscoped = useFinals(sessionId, null);
  const withUnscoped = divisionId === null || divisionId === sole;
  if (!divisions.data || !own.data || (withUnscoped && !unscoped.data)) return undefined;
  const byId = new Map([...own.data, ...(withUnscoped ? unscoped.data! : [])].map((bracket) => [bracket.id, bracket]));
  return [...byId.values()].sort((a, b) => b.id - a.id)[0] ?? null;
}
