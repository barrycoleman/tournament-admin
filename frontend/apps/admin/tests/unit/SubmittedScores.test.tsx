import { beforeEach, describe, expect, it, vi } from "vitest";
import { fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { I18nextProvider } from "react-i18next";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { initI18n, type AllianceScore, type LiveMatch, type ScoresheetField, type ScoringMatchFormat } from "@tournament-admin/shared";
import enAdmin from "../../src/i18n/en/admin.json";
import { SubmittedScores } from "../../src/matchScoring/SubmittedScores";
import type { TeamSummary } from "../../src/types";

vi.mock("@tournament-admin/shared", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@tournament-admin/shared")>();
  return { ...actual, apiRequest: vi.fn() };
});

import { apiRequest } from "@tournament-admin/shared";

const AT = "2026-12-01T10:00:00Z";
const BALLS: ScoresheetField = {
  name: "balls", label: "Balls", data_type: "integer", widget: "counter", min: 0, max: 10, step: 1,
  options: null, icon: null, scope: "alliance", default: 0,
};
const WINNER: ScoresheetField = {
  name: "auto_winner", label: "Autonomous Winner", data_type: "enum", widget: "radio", min: null, max: null, step: null,
  options: ["red", "blue", "tie"], icon: null, scope: "match", default: "tie",
};
const AWP: ScoresheetField = {
  name: "awp", label: "Autonomous Win Point", data_type: "boolean", widget: "toggle", min: null, max: null, step: null,
  options: null, icon: null, scope: "alliance", default: false,
};
const FORMAT: ScoringMatchFormat = {
  game_model: "head_to_head", autonomous_seconds: 15, driver_seconds: 105,
  autonomous: { winner_field: "auto_winner", win_point_field: "awp" },
};
const TEAMS = new Map<number, TeamSummary>([
  [1, { id: 1, number: "101A", name: "Rockets", division_id: null }],
  [2, { id: 2, number: "102B", name: "Gears", division_id: null }],
]);
const SCORES: AllianceScore[] = [
  { match_id: 7, alliance_id: 71, score: 16, data: { balls: 6, auto_winner: "red", awp: true }, teams: [], saved_at: AT },
  { match_id: 7, alliance_id: 72, score: 1, data: { balls: 1, auto_winner: "red", awp: false }, teams: [], saved_at: AT },
];

function liveMatch(overrides: Partial<LiveMatch> = {}): LiveMatch {
  return {
    id: 7, session_id: 1, division_id: null, round_type: "qualification", match_number: 7, label: "Q7",
    field_id: 3, scheduled_time: null, status: "completed", phase: "ended",
    phase_deadline: null, paused: false, remaining_seconds_at_pause: null, ended_early: false,
    is_finals: false,
    alliances: [
      { id: 71, station: "red", team_ids: [1] },
      { id: 72, station: "blue", team_ids: [2] },
    ],
    ...overrides,
  };
}

function renderScores(match: LiveMatch = liveMatch(), scores: AllianceScore[] = SCORES) {
  const i18n = initI18n({ en: { translation: enAdmin } });
  const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  render(
    <QueryClientProvider client={queryClient}>
      <I18nextProvider i18n={i18n}>
        <SubmittedScores match={match} scores={scores} schema={[BALLS, WINNER, AWP]} matchFormat={FORMAT} teams={TEAMS} />
      </I18nextProvider>
    </QueryClientProvider>
  );
}

beforeEach(() => {
  vi.mocked(apiRequest).mockReset();
  vi.mocked(apiRequest).mockResolvedValue({} as never);
});

describe("SubmittedScores match strip", () => {
  it("shows the match items once, in a Match strip, read-only", () => {
    renderScores();
    const strip = screen.getByRole("region", { name: "Match" });
    expect(within(strip).getByText("Autonomous Winner").nextSibling).toHaveTextContent("Red");
    expect(screen.getAllByText("Autonomous Winner")).toHaveLength(1);
    expect(within(screen.getByRole("region", { name: "Red" })).getByText("Autonomous Win Point")).toBeInTheDocument();
  });

  it("shows booleans as Yes/No and a station winner by its translated name", () => {
    renderScores();
    const red = screen.getByRole("region", { name: "Red" });
    expect(within(red).getByText("Autonomous Win Point").nextSibling).toHaveTextContent("Yes");
    expect(within(screen.getByRole("region", { name: "Blue" })).getByText("Autonomous Win Point").nextSibling).toHaveTextContent("No");
    expect(screen.queryByText("true")).not.toBeInTheDocument();
    expect(screen.queryByText("red")).not.toBeInTheDocument();
  });

  it("shows a tied autonomous winner by its translated label, not the raw value", () => {
    const tied = SCORES.map((row) => ({ ...row, data: { ...row.data, auto_winner: "tie" } }));
    renderScores(liveMatch(), tied);
    const strip = screen.getByRole("region", { name: "Match" });
    expect(within(strip).getByText("Autonomous Winner").nextSibling).toHaveTextContent("Tie");
    expect(screen.queryByText("tie")).not.toBeInTheDocument();
  });

  it("corrects the strip once and sends the same value in every alliance's POST", async () => {
    renderScores();
    fireEvent.click(screen.getByRole("button", { name: "Correct score" }));
    const strip = screen.getByRole("region", { name: "Match" });
    expect(screen.getAllByRole("group", { name: "Autonomous Winner" })).toHaveLength(1);
    fireEvent.click(within(strip).getByLabelText("blue"));
    fireEvent.click(screen.getByRole("button", { name: "Save correction" }));
    await waitFor(() =>
      expect(apiRequest).toHaveBeenCalledWith("/api/matches/7/alliances/72/score", {
        method: "POST",
        body: { data: { balls: 1, auto_winner: "blue", awp: false }, teams: [], force: false },
      })
    );
    expect(apiRequest).toHaveBeenCalledWith("/api/matches/7/alliances/71/score", {
      method: "POST",
      body: { data: { balls: 6, auto_winner: "blue", awp: true }, teams: [], force: false },
    });
  });

  it("hides the Autonomous Win Point in a finals match, read-only and when correcting", () => {
    renderScores(liveMatch({ is_finals: true }));
    expect(screen.getByRole("region", { name: "Match" })).toBeInTheDocument();
    expect(screen.queryByText("Autonomous Win Point")).not.toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "Correct score" }));
    expect(screen.getByRole("group", { name: "Autonomous Winner" })).toBeInTheDocument();
    expect(screen.queryByRole("switch", { name: "Autonomous Win Point" })).not.toBeInTheDocument();
  });
});
