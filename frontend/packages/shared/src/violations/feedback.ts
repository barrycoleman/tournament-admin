import type { Escalation } from "./types";

export type BarMessage =
  | { kind: "hint" }
  | { kind: "recorded"; entryId: number; teamId: number; teamLabel: string; typeLabel: string }
  | { kind: "major"; entryId: number; teamId: number; teamLabel: string; typeLabel: string }
  | { kind: "already" }
  | { kind: "error"; what: string; reason: string; retry: () => void };

export interface Question {
  teamId: number;
  teamLabel: string;
  escalation: Escalation;
}

export interface BarState {
  question: Question | null;
  transient: BarMessage | null;
}

export type BarAction =
  | { type: "show"; message: BarMessage }
  | { type: "expire"; entryId: number }
  /** Clears this exact message if it is still the one showing (its own timer ran out). */
  | { type: "dismiss"; message: BarMessage }
  | { type: "ask"; question: Question }
  | { type: "answer" }
  | { type: "clearError" };

export const initialBarState: BarState = { question: null, transient: null };

export function barReducer(state: BarState, action: BarAction): BarState {
  switch (action.type) {
    case "show":
      return { ...state, transient: action.message };
    case "expire": {
      const t = state.transient;
      if (t && (t.kind === "recorded" || t.kind === "major") && t.entryId === action.entryId) {
        return { ...state, transient: null };
      }
      return state;
    }
    case "dismiss":
      return state.transient === action.message ? { ...state, transient: null } : state;
    case "ask":
      return { ...state, question: action.question };
    case "answer":
      return { ...state, question: null };
    case "clearError":
      return state.transient?.kind === "error" ? { ...state, transient: null } : state;
  }
}

export type BarView = { kind: "question"; question: Question } | BarMessage;

/** What the bar shows: the transient message (an error is always a transient,
 * so it shows over a question), else the open question, else the hint. */
export function barView(state: BarState): BarView {
  if (state.transient) return state.transient;
  if (state.question) return { kind: "question", question: state.question };
  return { kind: "hint" };
}

const keptMinors = new Set<string>();
const keptKey = (teamId: number, typeId: number, count: number) => `${teamId}:${typeId}:${count}`;

/** Remember that the referee chose to keep a team's minor as a minor at this count. */
export function rememberKeptMinor(teamId: number, typeId: number, count: number): void {
  keptMinors.add(keptKey(teamId, typeId, count));
}

export function isKeptMinor(teamId: number, typeId: number, count: number): boolean {
  return keptMinors.has(keptKey(teamId, typeId, count));
}

/** For tests. */
export function resetKeptMinors(): void {
  keptMinors.clear();
}
