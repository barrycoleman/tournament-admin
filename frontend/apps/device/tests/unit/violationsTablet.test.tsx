import { act, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { useState, type ReactNode } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import "../../src/i18nSetup";
import { TokenContext } from "../../src/display/api";
import { EventBusContext, createEventBus } from "../../src/display/events";
import { SavedNext } from "../../src/scorer/SavedNext";
import { TeamworkFlow } from "../../src/scorer/TeamworkFlow";
import { TeamsViolations } from "../../src/scorer/TeamsViolations";
import { TopBar } from "../../src/scorer/TopBar";
import { useViolationsLive } from "../../src/scorer/useViolations";

const team = (id: number, number: string) => ({ id, number, name: `Team ${number}`, division_id: null, city: null, state: null, country: null });
const TEAMS = [team(1, "1001"), team(2, "1002"), team(3, "1003"), team(4, "1004")];
const match = (id: number, label: string, status = "scheduled") => ({
  id, session_id: 1, division_id: null, round_type: "qualification", match_number: id, label, field_id: 11, time_slot: id,
  scheduled_time: null, status, phase: "not_started", phase_deadline: null, paused: false, remaining_seconds_at_pause: null,
  ended_early: false, remaining_seconds_at_end: null, seconds_left_at_finish: null, is_finals: false,
  alliances: [
    { id: id * 10 + 1, station: "red", team_ids: [1, 2] },
    { id: id * 10 + 2, station: "blue", team_ids: [3, 4] },
  ],
});
const emptySummary = (team_id: number) => ({
  team_id, minors: [], majors: [], yellow_cards: 0, latest_note: null, note_count: 0,
});
const MATCH_SUMMARY = {
  match_id: 2,
  teams: [
    { alliance_id: 21, team_id: 1, summary: { ...emptySummary(1), minors: [{ type_id: 5, label: "Crossing the line", count: 2, total: 2, threshold: 3 }] } },
    { alliance_id: 21, team_id: 2, summary: emptySummary(2) },
    { alliance_id: 22, team_id: 3, summary: emptySummary(3) },
    { alliance_id: 22, team_id: 4, summary: emptySummary(4) },
  ],
};

const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status });
const calls: string[] = [];

function serve() {
  calls.length = 0;
  vi.spyOn(globalThis, "fetch").mockImplementation(async (input) => {
    const url = String(input);
    calls.push(url);
    if (url === "/api/matches?session_id=1") return json([match(2, "Q2"), match(3, "Q3")]);
    if (url === "/api/sessions/1/scoring-status") return json([]);
    if (url === "/api/teams") return json(TEAMS);
    if (url === "/api/fields?session_id=1") return json([{ id: 11, field_set_id: 1, name: "Field 1" }]);
    if (url === "/api/event/scoresheet-schema") return json([]);
    if (url === "/api/event/match-format") return json({ game_model: "head_to_head", autonomous_seconds: 15, driver_seconds: 105 });
    if (url === "/api/scores?session_id=1") return json([]);
    if (url === "/api/violations/summary")
      return json([{ team_id: 1, yellow_cards: 0, majors: 0, minors: 2, current_minors: 2, at_limit: false }, { team_id: 2, yellow_cards: 1, majors: 0, minors: 0, current_minors: 0 }]);
    if (url === "/api/matches/2/violations-summary") return json(MATCH_SUMMARY);
    if (url === "/api/violation-types") return json([{ id: 5, label: "Crossing the line", threshold: 3, source: "game", archived: false, use_count: 0 }]);
    if (url.startsWith("/api/violations")) return json([]);
    if (/^\/api\/teams\/\d+\/notes$/.test(url)) return json([]);
    return json({ detail: "Not found" }, 404);
  });
}

const getTok = () => "tok";
function Providers({ children, bus = createEventBus() }: { children: ReactNode; bus?: ReturnType<typeof createEventBus> }) {
  const [client] = useState(() => new QueryClient({ defaultOptions: { queries: { retry: false, staleTime: Infinity } } }));
  return (
    <QueryClientProvider client={client}>
      <TokenContext.Provider value={getTok}>
        <EventBusContext.Provider value={bus}>{children}</EventBusContext.Provider>
      </TokenContext.Provider>
    </QueryClientProvider>
  );
}

function renderFlow(canRecord: boolean) {
  return render(
    <Providers>
      <TeamworkFlow
        sessionId={1}
        field={{ id: 11, name: "Field 1", purpose: "teamwork" }}
        onIdleChange={() => {}}
        deviceId={7}
        deviceName="Tablet 1"
        connected
        canRecord={canRecord}
      />
    </Providers>
  );
}

beforeEach(() => localStorage.clear());
afterEach(() => {
  vi.useRealTimers();
  vi.restoreAllMocks();
});

describe("Saved screen", () => {
  it("a Violations button cancels the automatic jump", () => {
    vi.useFakeTimers();
    const onNext = vi.fn();
    const onViolations = vi.fn();
    render(
      <SavedNext matchLabel="Q2" fieldName="Field 1" next={{ id: 3, label: "Q3" }} onNext={onNext} onList={vi.fn()} result={null} onViolations={onViolations} />
    );
    fireEvent.click(screen.getByRole("button", { name: "Violations for Q2" }));
    expect(onViolations).toHaveBeenCalledTimes(1);
    act(() => vi.advanceTimersByTime(5000));
    expect(onNext).not.toHaveBeenCalled();
  });
});

describe("Match list markers and match view", () => {
  it("a scorer sees markers on the list and a read-only match view", async () => {
    serve();
    renderFlow(false);
    await waitFor(() => expect(screen.getByTestId("match-row-Q2")).toBeInTheDocument());
    await waitFor(() => expect(screen.getAllByRole("img", { name: /violation|yellow card/i, hidden: true }).length).toBeGreaterThan(0));
    fireEvent.click(screen.getAllByRole("button", { name: /^Violations/ })[0]);
    await screen.findByRole("heading", { name: "Q2 · Field 1" });
    expect(await screen.findByText("Crossing the line 2/3")).toBeInTheDocument();
    expect(screen.getByRole("heading", { name: "Red" })).toBeInTheDocument();
    expect(screen.getByRole("heading", { name: "Blue" })).toBeInTheDocument();
    // A scorer's view only reads: no feedback bar.
    expect(document.querySelector(".violations-bar")).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: /^1001 Team 1001/ }));
    await screen.findByRole("heading", { name: "History" });
    expect(screen.queryByTestId("violation-type-button")).not.toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "← Matches" }));
    await screen.findByTestId("match-row-Q2");
  });

  it("a referee taps a team row to get its type pad; the types are read once", async () => {
    serve();
    renderFlow(true);
    await waitFor(() => expect(screen.getByTestId("match-row-Q2")).toBeInTheDocument());
    fireEvent.click(screen.getAllByRole("button", { name: /^Violations/ })[0]);
    expect(await screen.findByText("Tap a team to record.")).toBeInTheDocument();
    fireEvent.click(await screen.findByRole("button", { name: /^1001 Team 1001/ }));
    await screen.findByRole("button", { name: "Crossing the line 0 of 3" });
    fireEvent.click(screen.getByRole("button", { name: /^1002 Team 1002/ }));
    await screen.findByRole("heading", { name: "1002 Team 1002" });
    await new Promise((resolve) => setTimeout(resolve, 100));
    expect(calls.filter((url) => url === "/api/violation-types").length).toBe(1);
  });
});

describe("Teams menu", () => {
  it("TopBar offers Teams… in the menu", () => {
    const onTeams = vi.fn();
    render(
      <TopBar device={{ id: 1, name: "T", role: "referee", status: "active" as const }} fieldLabel="Field 1" onChangeField={() => {}} onTeams={onTeams} unreachable={false} />
    );
    fireEvent.click(screen.getByRole("button", { name: "Settings" }));
    fireEvent.click(screen.getByRole("button", { name: "Teams…" }));
    expect(onTeams).toHaveBeenCalled();
  });

  it("lists teams by search and opens the sheet", async () => {
    serve();
    render(
      <Providers>
        <TeamsViolations sessionId={1} canRecord onClose={() => {}} />
      </Providers>
    );
    await screen.findByRole("button", { name: /1003/ });
    fireEvent.change(screen.getByRole("searchbox"), { target: { value: "1002" } });
    expect(screen.queryByRole("button", { name: /1003/ })).not.toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: /1002/ }));
    await screen.findByRole("heading", { name: "1002 Team 1002" });
    // The yellow card from the summary shows on its row.
    expect(screen.getByRole("img", { name: "Yellow card" })).toBeInTheDocument();
  });
});

describe("Live refresh", () => {
  it("invalidates violation queries on violations_changed", async () => {
    serve();
    const bus = createEventBus();
    function Probe() {
      useViolationsLive();
      return null;
    }
    function Reader() {
      return <TeamworkFlow sessionId={1} field={{ id: 11, name: "Field 1", purpose: "teamwork" }} onIdleChange={() => {}} deviceId={7} deviceName="T" connected canRecord={false} />;
    }
    render(
      <Providers bus={bus}>
        <Probe />
        <Reader />
      </Providers>
    );
    await waitFor(() => expect(calls.filter((u) => u === "/api/violations/summary").length).toBe(1));
    act(() => bus.emit({ event: "violations_changed", data: { team_ids: [1] } }));
    await waitFor(() => expect(calls.filter((u) => u === "/api/violations/summary").length).toBe(2));
  });
});

describe("Final review fixes", () => {
  it("invalidates violation queries on violation_types_changed", async () => {
    serve();
    const bus = createEventBus();
    function Probe() {
      useViolationsLive();
      return null;
    }
    render(
      <Providers bus={bus}>
        <Probe />
        <TeamworkFlow sessionId={1} field={{ id: 11, name: "Field 1", purpose: "teamwork" }} onIdleChange={() => {}} deviceId={7} deviceName="T" connected canRecord={false} />
      </Providers>
    );
    await waitFor(() => expect(calls.filter((u) => u === "/api/violations/summary").length).toBe(1));
    act(() => bus.emit({ event: "violation_types_changed", data: {} }));
    await waitFor(() => expect(calls.filter((u) => u === "/api/violations/summary").length).toBe(2));
  });

  it("the match list shows the count beside the dot and in the button's label", async () => {
    serve();
    renderFlow(false);
    const [button] = await screen.findAllByRole("button", { name: "Violations (yellow card, 2)" });
    expect(button).toHaveTextContent(/^Violations$/);
    expect(screen.getAllByText("1001")[0].closest(".match-row__team")).toHaveTextContent("10012");
  });

});
