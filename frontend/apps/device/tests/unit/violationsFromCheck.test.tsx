import { act, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { useState, type ReactNode } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import "../../src/i18nSetup";
import { TokenContext } from "../../src/display/api";
import { EventBusContext, createEventBus } from "../../src/display/events";
import { TeamworkFlow } from "../../src/scorer/TeamworkFlow";

// The scoring screen stands in as buttons: open the violations view (for the
// match, or with a team chosen), the two transitions another tablet's submit
// or a deleted match cause, and the "Violations for Q2" link when it is offered.
vi.mock("../../src/scorer/TeamworkScoring", () => ({
  TeamworkScoring: (props: {
    matchId: number;
    onViolations: (teamId?: number) => void;
    onSubmitted: () => void;
    onGone: () => void;
    recentViolations?: { matchLabel: string; onOpen: () => void } | null;
  }) => (
    <div data-testid={`scoring-${props.matchId}`}>
      <button type="button" data-testid="open-violations" onClick={() => props.onViolations()}>open</button>
      <button type="button" data-testid="open-violations-team" onClick={() => props.onViolations(3)}>open 1003</button>
      <button type="button" data-testid="fire-submitted" onClick={props.onSubmitted}>submitted</button>
      <button type="button" data-testid="fire-gone" onClick={props.onGone}>gone</button>
      {props.recentViolations && (
        <button type="button" onClick={props.recentViolations.onOpen}>{`Violations for ${props.recentViolations.matchLabel}`}</button>
      )}
    </div>
  ),
}));

const team = (id: number, number: string) => ({ id, number, name: `Team ${number}`, division_id: null, city: null, state: null, country: null });
const TEAMS = [team(1, "1001"), team(2, "1002"), team(3, "1003"), team(4, "1004")];
const match = (id: number, label: string) => ({
  id, session_id: 1, division_id: null, round_type: "qualification", match_number: id, label, field_id: 11, time_slot: id,
  scheduled_time: null, status: "scheduled", phase: "not_started", phase_deadline: null, paused: false, remaining_seconds_at_pause: null,
  ended_early: false, remaining_seconds_at_end: null, seconds_left_at_finish: null, is_finals: false,
  alliances: [
    { id: id * 10 + 1, station: "red", team_ids: [1, 2] },
    { id: id * 10 + 2, station: "blue", team_ids: [3, 4] },
  ],
});
const emptySummary = (team_id: number) => ({ team_id, minors: [], majors: [], yellow_cards: 0, latest_note: null, note_count: 0 });
const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status });

function serve() {
  vi.spyOn(globalThis, "fetch").mockImplementation(async (input) => {
    const url = String(input);
    if (url === "/api/matches?session_id=1") return json([match(2, "Q2"), match(3, "Q3")]);
    if (url === "/api/sessions/1/scoring-status") return json([]);
    if (url === "/api/teams") return json(TEAMS);
    if (url === "/api/fields?session_id=1") return json([{ id: 11, field_set_id: 1, name: "Field 1" }]);
    if (url === "/api/event/match-format") return json({ game_model: "head_to_head", autonomous_seconds: 15, driver_seconds: 105 });
    if (url === "/api/scores?session_id=1") return json([]);
    if (url === "/api/violations/summary") return json([]);
    if (url === "/api/matches/2/violations-summary")
      return json({ match_id: 2, teams: [1, 2, 3, 4].map((id) => ({ alliance_id: id < 3 ? 21 : 22, team_id: id, summary: emptySummary(id) })) });
    if (url === "/api/violation-types") return json([{ id: 5, label: "Crossing the line", threshold: 3, source: "game", archived: false, use_count: 0 }]);
    if (url.startsWith("/api/violations")) return json([]);
    if (/^\/api\/teams\/\d+\/notes$/.test(url)) return json([]);
    return json({ detail: "Not found" }, 404);
  });
}

function Providers({ children }: { children: ReactNode }) {
  const [client] = useState(() => new QueryClient({ defaultOptions: { queries: { retry: false, staleTime: Infinity } } }));
  return (
    <QueryClientProvider client={client}>
      <TokenContext.Provider value={() => "tok"}>
        <EventBusContext.Provider value={createEventBus()}>{children}</EventBusContext.Provider>
      </TokenContext.Provider>
    </QueryClientProvider>
  );
}

function renderFlow(field: { id: number; name: string } | null = { id: 11, name: "Field 1" }) {
  render(
    <Providers>
      <TeamworkFlow
        sessionId={1}
        field={field ? { ...field, purpose: "teamwork" } : null}
        onIdleChange={() => {}}
        deviceId={7}
        deviceName="Tablet 1"
        connected
        canRecord
      />
    </Providers>
  );
}

async function openViolationsFromCheck() {
  renderFlow();
  fireEvent.click(await screen.findByTestId("match-row-Q2"));
  fireEvent.click(await screen.findByTestId("open-violations"));
  fireEvent.click(await screen.findByRole("button", { name: /^1001 Team 1001/ }));
  fireEvent.click(await screen.findByRole("button", { name: "Note" }));
  fireEvent.change(screen.getByLabelText("Note"), { target: { value: "Pushed the wall" } });
}

beforeEach(() => {
  localStorage.clear();
  serve();
});
afterEach(() => {
  vi.useRealTimers();
  vi.restoreAllMocks();
});

describe("Violations opened from check teams", () => {
  it("survives another tablet's submit and goes back to the saved screen", async () => {
    await openViolationsFromCheck();
    act(() => fireEvent.click(screen.getByTestId("fire-submitted")));
    expect(screen.getByLabelText("Note")).toHaveValue("Pushed the wall");
    expect(screen.getByTestId("violations-match")).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "← Check teams" }));
    await screen.findByTestId("saved-next");
    expect(screen.getByRole("button", { name: "Violations for Q2" })).toBeInTheDocument();
    expect(screen.queryByTestId("open-violations")).toBeNull();
    expect(screen.queryByTestId("match-row-Q2")).toBeNull();
  });

  it("survives the match going away and goes back to the list with the notice", async () => {
    await openViolationsFromCheck();
    act(() => fireEvent.click(screen.getByTestId("fire-gone")));
    expect(screen.getByLabelText("Note")).toHaveValue("Pushed the wall");
    fireEvent.click(screen.getByRole("button", { name: "← Check teams" }));
    await screen.findByTestId("match-row-Q2");
    expect(screen.getByRole("status")).toBeInTheDocument();
  });

  it("a team's marker opens the view with that team chosen, and back returns to check teams", async () => {
    renderFlow();
    fireEvent.click(await screen.findByTestId("match-row-Q2"));
    fireEvent.click(await screen.findByTestId("open-violations-team"));
    expect(await screen.findByRole("heading", { name: "1003 Team 1003" })).toBeInTheDocument();
    expect(screen.getByRole("button", { name: /^1003 Team 1003/ })).toHaveAttribute("aria-pressed", "true");
    fireEvent.click(screen.getByRole("button", { name: "← Check teams" }));
    expect(await screen.findByTestId("scoring-2")).toBeVisible();
  });
});

describe("Violations for the match just submitted", () => {
  it("follows the submit to the next screen and goes away after two minutes", async () => {
    renderFlow();
    fireEvent.click(await screen.findByTestId("match-row-Q2"));
    vi.useFakeTimers({ shouldAdvanceTime: true });
    act(() => fireEvent.click(screen.getByTestId("fire-submitted")));
    expect(await screen.findByRole("button", { name: "Violations for Q2" })).toBeInTheDocument();
    // The saved screen jumps to the field's next match after 3 s; the link comes along.
    act(() => vi.advanceTimersByTime(3000));
    expect(await screen.findByTestId("scoring-3")).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "Violations for Q2" }));
    expect(await screen.findByRole("heading", { name: "Q2 · Field 1" })).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "← Check teams" }));
    expect(await screen.findByTestId("scoring-3")).toBeVisible();
    act(() => vi.advanceTimersByTime(116_000));
    expect(screen.getByRole("button", { name: "Violations for Q2" })).toBeInTheDocument();
    act(() => vi.advanceTimersByTime(1_000));
    expect(screen.queryByRole("button", { name: "Violations for Q2" })).toBeNull();
  });

  it("shows on the match list when there is no next match", async () => {
    renderFlow(null);
    fireEvent.click(await screen.findByTestId("match-row-Q2"));
    vi.useFakeTimers({ shouldAdvanceTime: true });
    act(() => fireEvent.click(screen.getByTestId("fire-submitted")));
    await screen.findByTestId("saved-next");
    act(() => vi.advanceTimersByTime(3000));
    await screen.findByTestId("match-row-Q3");
    fireEvent.click(screen.getByRole("button", { name: "Violations for Q2" }));
    expect(await screen.findByRole("button", { name: "← Matches" })).toBeInTheDocument();
  });
});
