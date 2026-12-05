export type InspectionStatus = "not_started" | "partial" | "passed" | "field_fail";

export interface InspectionItem {
  key: string;
  text: string;
}

export interface InspectionSettings {
  mode: "game" | "custom" | "off";
  /** The game's own list, or null when the game has none. */
  game_items: InspectionItem[] | null;
  /** The list in force: empty when off. */
  items: InspectionItem[];
}

export interface InspectionSummary {
  team_id: number;
  status: InspectionStatus;
  checked_count: number;
  updated_at: string | null;
  updated_by: string | null;
}

export interface InspectionTotals {
  checked_in: number;
  passed: number;
  partial: number;
  not_started: number;
  field_fail: number;
}

export interface InspectionList {
  enabled: boolean;
  item_count: number;
  teams: InspectionSummary[];
  totals: InspectionTotals;
}

export interface InspectionChange {
  action: string;
  status_after: InspectionStatus;
  actor: string;
  reason: string | null;
  at: string;
}

export interface InspectionDetail {
  team_id: number;
  status: InspectionStatus;
  checked_keys: string[];
  notes: string;
  updated_at: string | null;
  updated_by: string | null;
  /** Newest first. */
  history: InspectionChange[];
}

export type InspectionAction = "partial" | "complete" | "cancel";
