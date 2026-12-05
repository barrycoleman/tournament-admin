import type { AutonomousFormat, ScoresheetValues } from "@tournament-admin/shared";

export interface EventRead {
  id: number;
  name: string;
  active_session_id: number | null;
  game_plugin_name: string | null;
  game_plugin_locked: boolean;
  created_at: string;
}

export interface PluginSummary {
  name: string;
  version: string;
  display_name: string;
}

export interface ServerInfo {
  port: number;
  addresses: string[];
}

export interface Division {
  id: number;
  event_id: number;
  name: string;
  target_team_count: number | null;
}

export interface SessionRead {
  id: number;
  event_id: number;
  label: string;
  session_date: string | null;
  timezone: string | null;
  /** A session with a scored match can't be deleted. */
  has_scored_matches: boolean;
  /** When qualification was finalized; null while it is open. */
  qualification_finalized_at: string | null;
  /** Played count -> drops chosen at finalize; {} for head-to-head; null while open. */
  qualification_drops: Record<string, number> | null;
  /** Live totals on displays for practice and qualification (and skills); the server's default is on. */
  live_scores_qualification?: boolean;
  /** Live totals on displays for finals; the server's default is off. */
  live_scores_finals?: boolean;
}

export type FieldSetPurpose = "teamwork" | "skills";

export interface FieldSetRead {
  id: number;
  session_id: number;
  name: string;
  division_id: number | null;
  /** Teamwork sets run matches; skills sets run skills runs. */
  purpose: FieldSetPurpose;
}

export interface FieldRead {
  id: number;
  field_set_id: number;
  name: string;
}

export interface AllianceRead {
  id: number;
  station: string;
  team_ids: number[];
}

export interface MatchRead {
  id: number;
  session_id: number;
  division_id: number | null;
  round_type: string;
  match_number: number;
  label: string;
  field_id: number | null;
  time_slot: number | null;
  scheduled_time: string | null;
  status: string;
  is_finals: boolean;
  alliances: AllianceRead[];
  /** Whole seconds left when the match ended early; null otherwise. */
  seconds_left_at_finish?: number | null;
}

export interface MatchFormat {
  round_types: string[];
  teams_per_alliance: number;
  alliance_count: number;
  match_duration_seconds: number;
  default_cycle_time_seconds: number | null;
  /** Fixed by the game plugin. */
  finals_format?: FinalsFormat;
  /** The plugin's default; a head-to-head game's admin may switch it. */
  alliance_selection?: AllianceSelection;
  /** The game's autonomous winner and win point fields; null when it has none. */
  autonomous?: AutonomousFormat | null;
}

export interface PlayingWindowRead {
  date: string;
  start_time: string;
  end_time: string;
  start_utc: string | null;
  end_utc: string | null;
}

export interface ScheduledRound {
  round_type: string;
  target_matches_per_team: number | null;
  cycle_time_seconds: number | null;
  match_count: number;
  scored_count: number;
  first_start: string | null;
  last_end: string | null;
  locked: boolean;
  outside_playing_windows: boolean;
}

export interface ScheduleRounds {
  rounds: ScheduledRound[];
  session_last_cycle_time_seconds: number | null;
}

export interface PlanRoundResult {
  round_type: string;
  schedule_generation_id: number | null;
  match_count: number;
  slot_count: number;
  first_start: string | null;
  /** Null when the round doesn't fully fit. */
  last_end: string | null;
}

export interface PlanOverflow {
  unplaced_slot_count: number;
  unplaced_match_count: number;
  over_by_seconds: number;
  suggested_cycle_time_seconds: number | null;
  suggested_last_window_end: string | null;
}

export interface PlanResponse {
  fits: boolean;
  rounds: PlanRoundResult[];
  overflow: PlanOverflow | null;
}

export interface TeamSummary {
  id: number;
  number: string;
  name: string;
  division_id: number | null;
}

export interface ParticipationRead {
  id: number;
  session_id: number;
  team_id: number;
  checked_in: boolean;
}

export type GameModel = "head_to_head" | "cooperative_score";
export type SessionDropMode = "tiered" | "none" | "lowest";

export interface RankingRead {
  session_id: number | null;
  division_id: number | null;
  team_id: number;
  win_points: number;
  strength_of_schedule: number;
  average_score: number;
  matches_played: number;
  rank: number;
}

export interface RankingSettingsValues {
  session_drop_mode: SessionDropMode;
  session_drop_count: number;
  session_drop_no_show: boolean;
  session_drop_dq: boolean;
  season_keep_best: number | null;
  season_only_session_counted: boolean;
  season_minimum: number;
  season_drop_no_show: boolean;
  season_drop_dq: boolean;
}

export interface RankingSettingsRead extends RankingSettingsValues {
  game_model: GameModel | null;
}

export type QualificationBlockerCode = "no_matches" | "in_progress" | "ended_unscored" | "partially_scored";

export interface QualificationPreview {
  finalized: boolean;
  game_model: GameModel;
  rows: { played: number; teams: number; suggested: number }[];
  unplayed_matches: number;
  blockers: { code: QualificationBlockerCode; count: number }[];
}

export interface SkillsType {
  key: string;
  label: string;
  /** How long one run of this type lasts; null or missing when the game gives no length. */
  run_seconds?: number | null;
}

export interface SkillsSettingsRead {
  enabled: boolean;
  /** Every plugin type's allowed attempts per session, 3 where unset. */
  attempts: Record<string, number>;
  /** In tie-break priority order; [] before a game plugin is chosen or for a game with no skills. */
  types: SkillsType[];
}

export interface SessionSkillsType extends SkillsType {
  /** The effective allowed attempts in this session. */
  allowed: number;
}

export interface SessionSkillsRead {
  types: SessionSkillsType[];
  /** The session's own attempts, or null when it uses the event setting. */
  override: Record<string, number> | null;
}

export interface SkillsAttemptRead {
  id: number;
  team_id: number;
  skills_type: string;
  /** 1, 2, 3, ... per team and type in the session. */
  number: number;
  score: number;
  data: ScoresheetValues;
  recorded_at: string;
  updated_at: string;
  /** The skills field it was scored on; null when entered on the Skills page. */
  field_id: number | null;
  /** Whole seconds left when the run ended early; null otherwise. */
  seconds_left?: number | null;
}

export interface SkillsRankingRead {
  rank: number;
  team_id: number;
  score: number;
  /** Best first; for Overall, each type's list in plugin order. */
  attempts: number[];
  session_id: number;
}

export type AwardKind = "judged" | "performance";
export type AwardScope = "event" | "division";
export type AwardSource = "teamwork_ranking" | "finals" | "skills_overall" | "skills_type";
export type AwardBasis = "session" | "season";
export type SlotStatus =
  | "judged_pending"
  | "judged"
  | "resolved"
  | "provisional"
  | "no_result"
  | "overridden"
  | "finalized";

export interface AwardWinnerTeam {
  team_id: number;
  number: string;
  name: string;
  organization: string | null;
}

export interface AwardSlotRead {
  division_id: number | null;
  division_name: string | null;
  status: SlotStatus;
  winners: AwardWinnerTeam[];
  override_reason: string | null;
  note: "unknown_skills_type" | "skills_disabled" | null;
  moved_team_ids: number[];
}

export interface AwardDefinition {
  name: string;
  description: string | null;
  kind: AwardKind;
  scope: AwardScope;
  division_ids: number[];
  source: AwardSource | null;
  skills_type: string | null;
  basis: AwardBasis | null;
  placement: number | null;
}

export interface AwardRead extends AwardDefinition {
  id: number;
  session_id: number;
  position: number;
  slots: AwardSlotRead[];
}

export interface SessionAwardsRead {
  awards_finalized_at: string | null;
  awards: AwardRead[];
}

export interface FinalizeWarning {
  award_id: number;
  award_name: string;
  division_id: number | null;
  division_name: string | null;
  status: SlotStatus;
}

export interface FinalizeRead {
  awards_finalized_at: string | null;
  warnings: FinalizeWarning[];
}

export interface TeamAwardEntry {
  award_id: number;
  award_name: string;
  kind: AwardKind;
  session_id: number;
  session_label: string;
}

export interface TeamAwardHistory {
  team_id: number;
  awards: TeamAwardEntry[];
}

export interface AwardNeedingAttention {
  award_id: number;
  session_id: number;
  session_label: string;
  name: string;
  reason: "unavailable" | "unknown_skills_type";
}

export interface GamePluginChangePreview {
  would_reset: {
    skills_enabled: boolean;
    session_attempt_overrides: number;
    ranking_settings: boolean;
    /** A customised inspection checklist, which the change throws away. */
    inspection_checklist: boolean;
  };
  awards_needing_attention: AwardNeedingAttention[];
}

export type FinalsFormat = "single_elimination" | "score_chase";
/** Partner picking ("captain_pick") or automatic pairs ("seed_pairing"). */
export type AllianceSelection = "captain_pick" | "seed_pairing";
export type FinalsExclusionReason = "disqualified" | "left_early";

export interface FinalsExclusion {
  id: number;
  session_id: number;
  division_id: number | null;
  team_id: number;
  reason: FinalsExclusionReason;
}

export interface FinalsSelectionStep {
  kind: "accept" | "decline";
  captain_team_id: number;
  team_id: number;
}

/** Partner picking state, present while a bracket is selecting alliances. */
export interface FinalsSelection {
  captain_team_id: number | null;
  invitable_team_ids: number[];
  declined_team_ids: number[];
  pending_team_id: number | null;
  alliances_formed: number;
  alliances_target: number;
  last_step: FinalsSelectionStep | null;
}

export interface FinalsAlliance {
  id: number;
  seed: number;
  team_ids: number[];
  unavailable: boolean;
}

export interface FinalsMatchup {
  id: number;
  round_number: number;
  position: number;
  matchup_number: number | null;
  alliance_a_id: number | null;
  alliance_b_id: number | null;
  winner_alliance_id: number | null;
}

export interface FinalsRun {
  match_id: number;
  bracket_alliance_id: number | null;
  status: string;
  score: number | null;
}

export interface FinalsResult {
  bracket_alliance_id: number;
  score: number;
  rank: number;
}

export type FinalsStatus = "selecting_alliances" | "in_progress" | "complete";

export interface FinalsBracket {
  id: number;
  session_id: number;
  division_id: number | null;
  field_set_id: number;
  format: FinalsFormat;
  bracket_size: number;
  alliance_selection: AllianceSelection;
  field_ids: number[] | null;
  wins_to_advance: number[];
  status: FinalsStatus;
  alliances: FinalsAlliance[];
  runs: FinalsRun[];
  results: FinalsResult[];
  matchups: FinalsMatchup[];
  selection: FinalsSelection | null;
}
