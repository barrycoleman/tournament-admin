import { act, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { useState, type ReactNode } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import "../../src/i18nSetup";
import { TokenContext } from "../../src/display/api";
import { EventBusContext, createEventBus } from "../../src/display/events";
import { TeamworkFlow } from "../../src/scorer/TeamworkFlow";

// The scoring screen stands in as three buttons: open the violations view, and
// the two transitions another tablet's submit or a deleted match cause.
vi.mock("../../src/scorer/TeamworkScoring", () => ({
  TeamworkScoring: (props: { onViolations: () => void; onSubmitted: () => void; onGone: () => void }) => (
    <div>
      <button type="button" data-testid="open-violations" onClick={props.onViolations}>open</button>
      <button type="button" data-testid="fire-submitted" onClick={props.onSubmitted}>submitted</button>
      <button type="button" data-testid="fire-gone" onClick={props.onGone}>gone</button>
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

async function openViolationsFromCheck() {
  render(
    <Providers>
      <TeamworkFlow sessionId={1} field={{ id: 11, name: "Field 1", purpose: "teamwork" }} onIdleChange={() => {}} deviceId={7} deviceName="Tablet 1" connected canRecord />
    </Providers>
  );
  fireEvent.click(await screen.findByTestId("match-row-Q2"));
  fireEvent.click(await screen.findByTestId("open-violations"));
  fireEvent.click(await screen.findByRole("button", { name: "Record for 1001" }));
  fireEvent.click(await screen.findByRole("button", { name: "Add note" }));
  fireEvent.change(screen.getByLabelText("Note"), { target: { value: "Pushed the wall" } });
}

beforeEach(() => {
  localStorage.clear();
  serve();
});
afterEach(() => vi.restoreAllMocks());

describe("Violations opened from check teams", () => {
  it("survives another tablet's submit and closes to the saved screen", async () => {
    await openViolationsFromCheck();
    act(() => fireEvent.click(screen.getByTestId("fire-submitted")));
    expect(screen.getByLabelText("Note")).toHaveValue("Pushed the wall");
    expect(screen.getByTestId("violations-sheet")).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "Cancel" }));
    fireEvent.click(screen.getByRole("button", { name: "Close" }));
    fireEvent.click(await screen.findByRole("button", { name: "Close" }));
    await waitFor(() => expect(screen.getByRole("button", { name: "Violations" })).toBeInTheDocument());
    expect(screen.queryByTestId("open-violations")).toBeNull();
    expect(screen.queryByTestId("match-row-Q2")).toBeNull();
  });

  it("survives the match going away and closes to the list with the notice", async () => {
    await openViolationsFromCheck();
    act(() => fireEvent.click(screen.getByTestId("fire-gone")));
    expect(screen.getByLabelText("Note")).toHaveValue("Pushed the wall");
    fireEvent.click(screen.getByRole("button", { name: "Cancel" }));
    fireEvent.click(screen.getByRole("button", { name: "Close" }));
    fireEvent.click(await screen.findByRole("button", { name: "Close" }));
    await screen.findByTestId("match-row-Q2");
    expect(screen.getByRole("status")).toBeInTheDocument();
  });
});
