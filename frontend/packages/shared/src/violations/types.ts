import type { InspectionStatus } from "../inspection/types";

export type ViolationLevel = "minor" | "major" | "yellow_card";

export interface ViolationType {
  id: number;
  label: string;
  threshold: number;
  source: "game" | "custom";
  archived: boolean;
  /** Minor and major entries of this type across all teams; yellow cards never count. */
  use_count: number;
}

export interface ViolationEntry {
  id: number;
  team_id: number;
  level: ViolationLevel;
  type_id: number | null;
  type_label: string | null;
  match_id: number | null;
  session_id: number | null;
  note: string | null;
  recorded_by: string;
  recorded_at: string;
  can_edit: boolean;
}

export interface Escalation {
  type_id: number;
  type_label: string;
  count: number;
  threshold: number;
}

export interface ViolationRecorded {
  violation: ViolationEntry;
  escalation: Escalation | null;
}

export interface ViolationCreate {
  team_id: number;
  level: ViolationLevel;
  type_id?: number | null;
  match_id?: number | null;
  note?: string | null;
  escalated_from_count?: number | null;
}

export interface ViolationUpdate {
  level?: ViolationLevel;
  type_id?: number | null;
  note?: string | null;
}

export interface ViolationFilters {
  team_id?: number;
  match_id?: number;
  session_id?: number;
  type_id?: number;
  level?: ViolationLevel;
}

export interface TeamNote {
  id: number;
  team_id: number;
  match_id: number | null;
  text: string;
  recorded_by: string;
  recorded_at: string;
  updated_at: string;
  can_edit: boolean;
}

export interface MinorSummary {
  type_id: number;
  label: string;
  /** Minors since the team's latest major of this type. */
  count: number;
  /** All minors of this type. */
  total: number;
  threshold: number;
}

export interface MajorSummary {
  type_id: number;
  label: string;
  count: number;
}

export interface TeamSummary {
  team_id: number;
  minors: MinorSummary[];
  majors: MajorSummary[];
  yellow_cards: number;
  latest_note: TeamNote | null;
  note_count: number;
}

export interface MatchSummaryTeam {
  alliance_id: number;
  team_id: number;
  summary: TeamSummary;
}

export interface MatchViolationsSummary {
  match_id: number;
  teams: MatchSummaryTeam[];
}

export interface TeamTotals {
  team_id: number;
  yellow_cards: number;
  majors: number;
  minors: number;
  /** Minors since the team's latest major of each type, summed over types. */
  current_minors: number;
  /** Some active type's current minors are at or above its threshold. */
  at_limit: boolean;
}

export interface ViolationTypeCreate {
  label: string;
  threshold?: number;
}

/** The marker's input: a TeamTotals row, or a TeamSummary reduced to its counts. */
export interface MarkerSummary {
  yellow_cards: number;
  majors: number;
  current_minors: number;
  at_limit: boolean;
}

/** What the inspection view needs of the per-team inspection detail. */
export interface InspectionReadOnlyDetail {
  status: InspectionStatus;
  checked_keys: string[];
  notes: string;
  updated_at: string | null;
  updated_by: string | null;
}

/** A team as the violation components need it. */
export interface ViolationTeam {
  id: number;
  number: string;
  name: string;
}

/** Each app passes its own request function; it must throw an error carrying
 * `status` and the parsed `body` (the shared ApiError does) on a non-2xx answer. */
export type ViolationRequest = (method: string, path: string, body?: unknown) => Promise<unknown>;
