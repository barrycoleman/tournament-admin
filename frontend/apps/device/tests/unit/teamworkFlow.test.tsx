import { act, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { StrictMode, useState, type ReactNode } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import "../../src/i18nSetup";
import { TokenContext } from "../../src/display/api";
import { EventBusContext, createEventBus } from "../../src/display/events";
import { TeamworkFlow } from "../../src/scorer/TeamworkFlow";
import { TeamworkScoring } from "../../src/scorer/TeamworkScoring";
import { useViewing } from "../../src/scorer/useViewing";

const ME = 7;

const team = (id: number, number: string) => ({ id, number, name: `Team ${number}`, division_id: null, city: null, state: null, country: null });
const TEAMS = [team(1, "1001"), team(2, "1002"), team(3, "1003"), team(4, "1004")];

function liveMatch(id: number, label: string, fieldId: number, extra: Record<string, unknown> = {}) {
  return {
    id, session_id: 1, division_id: null, round_type: "qualification", match_number: id, label, field_id: fieldId,
    time_slot: id, scheduled_time: null, status: "scheduled", phase: "not_started", phase_deadline: null, paused: false,
    remaining_seconds_at_pause: null, ended_early: false, remaining_seconds_at_end: null, seconds_left_at_finish: null,
    is_finals: false,
    alliances: [
      { id: id * 10 + 1, station: "red", team_ids: [1, 2] },
      { id: id * 10 + 2, station: "blue", team_ids: [3, 4] },
    ],
    ...extra,
  };
}

const SCHEMA = [
  { name: "high_balls", label: "High Balls", data_type: "integer", widget: "counter", min: 0, max: 50, default: 0 },
  { name: "parked", label: "Robot Parked", data_type: "boolean", widget: "toggle", default: false },
];

const emptyDraft = (allianceId: number, extra: Record<string, unknown> = {}) => ({
  alliance_id: allianceId, data: {}, teams: [], item_meta: {}, version: 0, score: 0, done: false, done_by: null, ...extra,
});

/** Overrides a route for one test: return a Response to answer it, or undefined to fall through. */
type Route = (url: string, method: string, body: unknown) => Response | undefined;

interface Served {
  matches: ReturnType<typeof liveMatch>[];
  status: { match_id: number; has_draft: boolean; viewer_device_ids: number[] }[];
  drafts: Record<number, unknown>;
}

function serve(init: Partial<Served> = {}, route?: Route, schema: unknown[] = SCHEMA) {
  const state: Served = {
    matches: init.matches ?? [
      liveMatch(1, "Q1", 11, { status: "completed" }),
      liveMatch(2, "Q2", 11),
      liveMatch(3, "Q3", 11),
      liveMatch(4, "Q4", 12),
    ],
    status: init.status ?? [],
    drafts: init.drafts ?? {},
  };
  const writes: { method: string; url: string; body: unknown }[] = [];
  /** Matches whose draft read answers 404, as after a delete. */
  const gone = new Set<number>();
  const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status });
  const spy = vi.spyOn(globalThis, "fetch").mockImplementation(async (input, init) => {
    const url = String(input);
    const method = init?.method ?? "GET";
    if (method !== "GET") writes.push({ method, url, body: init?.body ? JSON.parse(String(init.body)) : undefined });
    const routed = route?.(url, method, init?.body ? JSON.parse(String(init.body)) : undefined);
    if (routed) return routed;
    if (url === "/api/matches?session_id=1") return json(state.matches);
    if (url === "/api/sessions/1/scoring-status") return json(state.status);
    if (url === "/api/teams") return json(TEAMS);
    if (url === "/api/fields?session_id=1") return json([{ id: 11, field_set_id: 1, name: "Field 1" }, { id: 12, field_set_id: 1, name: "Field 2" }]);
    if (url === "/api/event/scoresheet-schema") return json(schema);
    if (url === "/api/event/match-format") return json({ game_model: "head_to_head", autonomous_seconds: 15, driver_seconds: 105 });
    if (url === "/api/scores?session_id=1") return json([]);
    if (/^\/api\/matches\/\d+\/viewing$/.test(url)) return new Response(null, { status: 204 });
    const draftGet = /^\/api\/matches\/(\d+)\/draft$/.exec(url);
    if (draftGet) {
      const id = Number(draftGet[1]);
      if (gone.has(id)) return json({ detail: "Match not found" }, 404);
      return json(state.drafts[id] ?? { match_id: id, submitted: false, alliances: [emptyDraft(id * 10 + 1), emptyDraft(id * 10 + 2)] });
    }
    const patch = /^\/api\/matches\/(\d+)\/alliances\/(\d+)\/draft$/.exec(url);
    if (patch && method === "PATCH") {
      const body = JSON.parse(String(init!.body)) as { changes: Record<string, unknown>; teams?: unknown[] };
      return json(emptyDraft(Number(patch[2]), { data: body.changes, teams: body.teams ?? [], version: 1 }));
    }
    return json({ detail: "Not found" }, 404);
  });
  return { state, writes, spy, gone };
}

/** Stable like the app's own token getter, which outlives any one screen. */
const getTok = () => "tok";

function Providers({ children, bus }: { children: ReactNode; bus: ReturnType<typeof createEventBus> }) {
  const [client] = useState(() => new QueryClient({ defaultOptions: { queries: { retry: false, staleTime: Infinity } } }));
  return (
    <QueryClientProvider client={client}>
      <TokenContext.Provider value={getTok}>
        <EventBusContext.Provider value={bus}>{children}</EventBusContext.Provider>
      </TokenContext.Provider>
    </QueryClientProvider>
  );
}

function renderFlow(field: { id: number; name: string } | null = { id: 11, name: "Field 1" }) {
  const bus = createEventBus();
  const onIdleChange = vi.fn();
  const view = render(
    <Providers bus={bus}>
      <TeamworkFlow
        sessionId={1}
        field={field ? { ...field, purpose: "teamwork" } : null}
        onIdleChange={onIdleChange}
        deviceId={ME}
        deviceName="Tablet 1"
        connected
      />
    </Providers>
  );
  return { bus, onIdleChange, ...view };
}

const row = (label: string) => screen.getByTestId(`match-row-${label}`);

beforeEach(() => localStorage.clear());
afterEach(() => {
  vi.useRealTimers();
  vi.restoreAllMocks();
  localStorage.clear();
});

describe("Teamwork flow: match list", () => {
  it("lists the field's matches with their status and highlights the next one", async () => {
    serve();
    renderFlow();
    await waitFor(() => expect(row("Q2")).toBeInTheDocument());
    expect(screen.queryByTestId("match-row-Q4")).not.toBeInTheDocument();
    expect(row("Q1")).toHaveTextContent("Done");
    expect(row("Q2")).toHaveTextContent("Next");
    expect(row("Q2")).toHaveAttribute("aria-current", "true");
    expect(row("Q3")).toHaveTextContent("Not started");
    expect(row("Q3")).not.toHaveAttribute("aria-current");
    expect(row("Q2")).toHaveTextContent("1001");
    expect(row("Q2")).toHaveTextContent("1004");

    fireEvent.click(screen.getByRole("button", { name: "Other fields…" }));
    expect(row("Q4")).toHaveTextContent("Field 2");
  });

  it("shows being scored for another tablet's match and started for a draft, which can still be next", async () => {
    serve({
      status: [
        { match_id: 2, has_draft: false, viewer_device_ids: [99] },
        { match_id: 3, has_draft: true, viewer_device_ids: [] },
      ],
    });
    renderFlow();
    await waitFor(() => expect(row("Q2")).toHaveTextContent("Being scored"));
    expect(row("Q3")).toHaveTextContent("Started");
    expect(row("Q3")).toHaveAttribute("aria-current", "true");
    expect(row("Q2")).not.toHaveAttribute("aria-current");
  });

  it("without a field lists every match not done with its field, and Show done adds the rest", async () => {
    serve();
    renderFlow(null);
    await waitFor(() => expect(row("Q2")).toBeInTheDocument());
    expect(screen.queryByTestId("match-row-Q1")).not.toBeInTheDocument();
    expect(row("Q4")).toHaveTextContent("Field 2");
    expect(row("Q2")).toHaveAttribute("aria-current", "true");
    fireEvent.click(screen.getByRole("checkbox", { name: "Show done" }));
    expect(row("Q1")).toHaveTextContent("Done");
  });

  it("refetches who is scoring on match_viewers_changed", async () => {
    const { state } = serve();
    const { bus } = renderFlow();
    await waitFor(() => expect(row("Q2")).toHaveTextContent("Next"));
    state.status = [{ match_id: 2, has_draft: false, viewer_device_ids: [99] }];
    act(() => bus.emit({ event: "match_viewers_changed", data: { match_id: 2 } }));
    await waitFor(() => expect(row("Q2")).toHaveTextContent("Being scored"));
    expect(row("Q3")).toHaveAttribute("aria-current", "true");
  });
});

describe("Teamwork flow: check teams and scoring", () => {
  it("opening a match marks it viewed, No-show saves a team flag, and leaving releases it", async () => {
    const { writes } = serve();
    const { onIdleChange } = renderFlow();
    await waitFor(() => expect(row("Q2")).toBeInTheDocument());
    fireEvent.click(row("Q2"));
    expect(await screen.findByRole("heading", { name: /Q2/ })).toBeInTheDocument();
    await waitFor(() => expect(onIdleChange).toHaveBeenLastCalledWith(false));
    await waitFor(() => expect(writes).toContainEqual({ method: "POST", url: "/api/matches/2/viewing", body: undefined }));

    const red = await screen.findByRole("group", { name: "1001 Team 1001" });
    fireEvent.click(within(red).getByRole("button", { name: "No-show" }));
    await waitFor(() =>
      expect(writes).toContainEqual({
        method: "PATCH",
        url: "/api/matches/2/alliances/21/draft",
        body: { changes: {}, teams: [{ team_id: 1, no_show: true, dq: false }] },
      })
    );
    await waitFor(() => expect(within(red).getByRole("button", { name: "No-show" })).toHaveAttribute("aria-pressed", "true"));

    fireEvent.click(screen.getByRole("button", { name: "← Matches" }));
    // The No-show answer may still be on its way, so the tablet asks before leaving; that question
    // closes by itself once the answer lands, and leaving again then goes straight back.
    await waitFor(() => expect(screen.queryByRole("button", { name: "Leave anyway" })).not.toBeInTheDocument());
    if (screen.queryByRole("heading", { name: /Q2/ })) fireEvent.click(screen.getByRole("button", { name: "← Matches" }));
    await waitFor(() => expect(writes).toContainEqual({ method: "DELETE", url: "/api/matches/2/viewing", body: undefined }));
    await waitFor(() => expect(onIdleChange).toHaveBeenLastCalledWith(true));
  });

  it("Red only shows only the red sheet with its done button, and the choice is remembered", async () => {
    serve();
    renderFlow();
    await waitFor(() => expect(row("Q2")).toBeInTheDocument());
    fireEvent.click(row("Q2"));
    fireEvent.click(await screen.findByRole("button", { name: "Red only" }));
    expect(localStorage.getItem("scorer.view")).toBe("red");
    fireEvent.click(screen.getByRole("button", { name: "Teams are correct → Score" }));
    expect(await screen.findByRole("region", { name: "Red" })).toBeInTheDocument();
    expect(screen.queryByRole("region", { name: "Blue" })).not.toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Red done" })).toBeInTheDocument();
    expect(screen.getByText("Blue: scoring…")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Review with teams →" })).toBeInTheDocument();
  });

  it("Both view has no done button and no done tags until an alliance is done, then tags both columns", async () => {
    localStorage.setItem("scorer.view", "both");
    const { state } = serve();
    state.drafts[2] = { match_id: 2, submitted: false, alliances: [emptyDraft(21), emptyDraft(22)] };
    renderFlow();
    await waitFor(() => expect(row("Q2")).toBeInTheDocument());
    fireEvent.click(row("Q2"));
    fireEvent.click(await screen.findByRole("button", { name: "Teams are correct → Score" }));
    expect(await screen.findByRole("region", { name: "Blue" })).toBeInTheDocument();
    expect(screen.getByRole("region", { name: "Red" })).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Red done" })).not.toBeInTheDocument();
    expect(screen.queryByText("Red: scoring…")).not.toBeInTheDocument();
    expect(document.querySelector(".scoring__done-states")).toBeNull();
  });

  it("Both view tags each column once the other tablet marks an alliance done", async () => {
    localStorage.setItem("scorer.view", "both");
    const { state } = serve();
    state.drafts[2] = {
      match_id: 2,
      submitted: false,
      alliances: [emptyDraft(21, { version: 2 }), emptyDraft(22, { version: 2, done: true, done_by: "Tablet B" })],
    };
    renderFlow();
    await waitFor(() => expect(row("Q2")).toBeInTheDocument());
    fireEvent.click(row("Q2"));
    fireEvent.click(await screen.findByRole("button", { name: "Teams are correct → Score" }));
    const red = await screen.findByRole("region", { name: "Red" });
    expect(red.querySelector(".scoring__done-tag")).toHaveTextContent("Red: scoring…");
    expect(screen.getByRole("region", { name: "Blue" }).querySelector(".scoring__done-tag")).toHaveTextContent("Blue done ✓");
  });

  it("a submitted match opens read-only", async () => {
    serve();
    renderFlow();
    await waitFor(() => expect(row("Q1")).toBeInTheDocument());
    fireEvent.click(row("Q1"));
    expect(await screen.findByText("Only an admin can change this score.")).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Teams are correct → Score" })).not.toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Review with teams →" })).not.toBeInTheDocument();
  });
});

describe("Teamwork flow: the view switch", () => {
  const openScore = async () => {
    await waitFor(() => expect(row("Q2")).toBeInTheDocument());
    fireEvent.click(row("Q2"));
    fireEvent.click(await screen.findByRole("button", { name: "Teams are correct → Score" }));
    await screen.findByRole("region", { name: "Red" });
  };
  const sw = () => screen.getByRole("group", { name: "Score which side" });

  it("is hidden on check teams, shows on the score screen with Both pressed, and the bar and chip are on", async () => {
    serve();
    renderFlow();
    await waitFor(() => expect(row("Q2")).toBeInTheDocument());
    fireEvent.click(row("Q2"));
    await screen.findByRole("button", { name: "Teams are correct → Score" });
    expect(screen.queryByRole("group", { name: "Score which side" })).not.toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "Teams are correct → Score" }));
    await screen.findByRole("region", { name: "Red" });
    expect(within(sw()).getByRole("button", { name: "Both" })).toHaveAttribute("aria-pressed", "true");
    expect(document.querySelector("button.clock-bar__open")).not.toBeNull();
    expect(document.querySelector("p.save-status")).not.toBeNull();
  });

  it("Red keeps only the red column and stores the choice; Both restores both with every value", async () => {
    serve();
    renderFlow();
    await openScore();
    fireEvent.click(within(screen.getByRole("region", { name: "Blue" })).getByRole("button", { name: "Increase High Balls" }));
    fireEvent.click(within(sw()).getByRole("button", { name: "Red only" }));
    expect(localStorage.getItem("scorer.view")).toBe("red");
    expect(screen.queryByRole("region", { name: "Blue" })).not.toBeInTheDocument();
    expect(screen.getByRole("region", { name: "Red" })).toBeInTheDocument();
    expect(screen.getByTestId("teamwork-match")).toHaveClass("scorer-flow--red");
    fireEvent.click(within(sw()).getByRole("button", { name: "Both" }));
    expect(screen.getByTestId("teamwork-match")).not.toHaveClass("scorer-flow--red");
    const blue = screen.getByRole("region", { name: "Blue" });
    expect(within(blue).getByRole("textbox", { name: "High Balls" })).toHaveValue("1");
  });

  it("switching with a change pending sends each PATCH exactly once", async () => {
    const { writes } = serve();
    renderFlow();
    await openScore();
    fireEvent.click(within(screen.getByRole("region", { name: "Red" })).getByRole("button", { name: "Increase High Balls" }));
    fireEvent.click(within(sw()).getByRole("button", { name: "Blue only" }));
    fireEvent.click(within(sw()).getByRole("button", { name: "Both" }));
    await waitFor(() => expect(writes.filter((w) => w.method === "PATCH")).toHaveLength(1));
    await new Promise((r) => setTimeout(r, 50));
    expect(writes.filter((w) => w.method === "PATCH")).toHaveLength(1);
  });

  it("is hidden while reviewing and back after Back to edit", async () => {
    serve();
    renderFlow();
    await openScore();
    fireEvent.click(screen.getByRole("button", { name: "Review with teams →" }));
    await waitFor(() => expect(screen.queryByRole("group", { name: "Score which side" })).not.toBeInTheDocument());
    fireEvent.click(screen.getByRole("button", { name: "← Back to edit" }));
    expect(await screen.findByRole("group", { name: "Score which side" })).toBeInTheDocument();
  });

  it("is hidden, with no colour class, once another tablet submits the match", async () => {
    localStorage.setItem("scorer.view", "red");
    serve();
    const bus = createEventBus();
    render(
      <Providers bus={bus}>
        <TeamworkScoring
          sessionId={1}
          matchId={2}
          screen="score"
          onScreen={() => {}}
          onBack={() => {}}
          onSubmitted={() => {}}
          onGone={() => {}}
          fieldName="Field 1"
          deviceName="Tablet 1"
          connected
        />
      </Providers>
    );
    await screen.findByRole("region", { name: "Red" });
    expect(screen.getByRole("group", { name: "Score which side" })).toBeInTheDocument();
    expect(screen.getByTestId("teamwork-match")).toHaveClass("scorer-flow--red");
    act(() => bus.emit({ event: "match_submitted", data: { match_id: 2 } }));
    await screen.findByRole("region", { name: "Saved" });
    expect(screen.queryByRole("group", { name: "Score which side" })).not.toBeInTheDocument();
    expect(screen.getByTestId("teamwork-match")).not.toHaveClass("scorer-flow--red");
  });

  it("is hidden for a cooperative match", async () => {
    serve({}, (url) =>
      url === "/api/event/match-format" ? new Response(JSON.stringify({ game_model: "cooperative_score", driver_seconds: 105 })) : undefined
    );
    renderFlow();
    await waitFor(() => expect(row("Q2")).toBeInTheDocument());
    fireEvent.click(row("Q2"));
    fireEvent.click(await screen.findByRole("button", { name: "Teams are correct → Score" }));
    await screen.findByRole("button", { name: /Review with teams|Submit/ });
    expect(screen.queryByRole("group", { name: "Score which side" })).not.toBeInTheDocument();
  });
});

describe("Teamwork flow: stale list and unsaved changes", () => {
  it("a match the list still shows open but another tablet already submitted opens read-only, not saved", async () => {
    serve({
      drafts: { 2: { match_id: 2, submitted: true, alliances: [emptyDraft(21, { version: 2 }), emptyDraft(22, { version: 2 })] } },
    });
    const { onIdleChange } = renderFlow();
    await waitFor(() => expect(row("Q2")).toHaveTextContent("Next"));
    fireEvent.click(row("Q2"));
    expect(await screen.findByText("Only an admin can change this score.")).toBeInTheDocument();
    expect(screen.queryByText(/Submitted ✓/)).not.toBeInTheDocument();
    expect(screen.getByRole("button", { name: "← Matches" })).toBeInTheDocument();
    expect(onIdleChange).toHaveBeenLastCalledWith(false);
  });

  it("asks before leaving a match with changes not sent yet: Stay keeps the match, Leave anyway goes", async () => {
    const { spy } = serve();
    const base = spy.getMockImplementation()!;
    spy.mockImplementation(async (input, init) => {
      if ((init?.method ?? "GET") === "PATCH") throw new TypeError("Failed to fetch");
      return base(input, init);
    });
    const onUnsavedChange = vi.fn();
    const bus = createEventBus();
    render(
      <Providers bus={bus}>
        <TeamworkFlow
          sessionId={1}
          field={{ id: 11, name: "Field 1", purpose: "teamwork" }}
          onIdleChange={() => {}}
          onUnsavedChange={onUnsavedChange}
          deviceId={ME}
          deviceName="Tablet 1"
          connected
        />
      </Providers>
    );
    await waitFor(() => expect(row("Q2")).toBeInTheDocument());
    fireEvent.click(row("Q2"));
    const red = await screen.findByRole("group", { name: "1001 Team 1001" });
    fireEvent.click(within(red).getByRole("button", { name: "No-show" }));
    await waitFor(() => expect(onUnsavedChange).toHaveBeenLastCalledWith(true));

    fireEvent.click(screen.getByRole("button", { name: "← Matches" }));
    const ask = screen.getByRole("alertdialog", { name: "Changes not saved yet — leave anyway?" });
    fireEvent.click(within(ask).getByRole("button", { name: "Stay" }));
    expect(screen.queryByRole("alertdialog")).not.toBeInTheDocument();
    expect(screen.getByTestId("teamwork-match")).toBeInTheDocument();

    fireEvent.click(screen.getByRole("button", { name: "← Matches" }));
    fireEvent.click(within(screen.getByRole("alertdialog")).getByRole("button", { name: "Leave anyway" }));
    await waitFor(() => expect(row("Q3")).toBeInTheDocument());
    expect(screen.queryByTestId("teamwork-match")).not.toBeInTheDocument();
    expect(onUnsavedChange).toHaveBeenLastCalledWith(false);
  });
});

describe("Teamwork flow: a match that goes away", () => {
  it("returns to the list with a notice, and reports idle, when the open match is deleted or not played", async () => {
    const { gone } = serve();
    const { onIdleChange } = renderFlow();
    await waitFor(() => expect(row("Q2")).toBeInTheDocument());
    gone.add(2);
    fireEvent.click(row("Q2"));
    await waitFor(() => expect(onIdleChange).toHaveBeenLastCalledWith(false));
    await waitFor(() => expect(screen.getByText("This match is no longer available.")).toBeInTheDocument());
    await waitFor(() => expect(row("Q3")).toBeInTheDocument());
    await waitFor(() => expect(onIdleChange).toHaveBeenLastCalledWith(true));
    expect(screen.queryByTestId("teamwork-match")).not.toBeInTheDocument();

    // Opening another match clears the notice.
    fireEvent.click(row("Q3"));
    await screen.findByTestId("teamwork-match");
    fireEvent.click(screen.getByRole("button", { name: "← Matches" }));
    await waitFor(() => expect(row("Q3")).toBeInTheDocument());
    expect(screen.queryByText("This match is no longer available.")).not.toBeInTheDocument();
  });

  it("a match missing from the list reports gone", async () => {
    serve();
    const onGone = vi.fn();
    render(
      <Providers bus={createEventBus()}>
        <TeamworkScoring
          sessionId={1}
          matchId={99}
          screen="check"
          onScreen={() => {}}
          onBack={() => {}}
          onSubmitted={() => {}}
          onGone={onGone}
          fieldName={null}
          deviceName="Tablet 1"
          connected
        />
      </Providers>
    );
    await waitFor(() => expect(onGone).toHaveBeenCalledTimes(1));
  });
});

describe("Teamwork scoring: remount", () => {
  it("a remount on the same match (a reload) reads the draft from the server again", async () => {
    const { state, spy } = serve();
    const bus = createEventBus();
    const props = {
      sessionId: 1,
      matchId: 2,
      screen: "score" as const,
      onScreen: () => {},
      onBack: () => {},
      onSubmitted: () => {},
      onGone: () => {},
      fieldName: "Field 1",
      deviceName: "Tablet 1",
      connected: true,
    };
    const first = render(
      <Providers bus={bus}>
        <TeamworkScoring {...props} />
      </Providers>
    );
    await waitFor(() => expect(screen.getAllByText("Score so far: 0").length).toBeGreaterThan(0));
    first.unmount();

    state.drafts[2] = { match_id: 2, submitted: false, alliances: [emptyDraft(21, { data: { high_balls: 4 }, version: 3, score: 4 }), emptyDraft(22)] };
    render(
      <Providers bus={bus}>
        <TeamworkScoring {...props} />
      </Providers>
    );
    expect(await screen.findByText("Score so far: 4")).toBeInTheDocument();
    const draftReads = spy.mock.calls.filter(([u]) => String(u) === "/api/matches/2/draft").length;
    expect(draftReads).toBe(2);
  });
});

describe("Teamwork scoring: reopening a match while the old page's changes drain", () => {
  it("the reopened page reads and sends only after the old change lands, so the server sees 4 then 5", async () => {
    const { spy } = serve();
    const base = spy.getMockImplementation()!;
    let balls = 3;
    const log: string[] = [];
    let answerFirst: (() => void) | null = null;
    spy.mockImplementation(async (input, init) => {
      const url = String(input);
      const method = init?.method ?? "GET";
      const draftOf = () => ({
        match_id: 2,
        submitted: false,
        alliances: [emptyDraft(21, { data: { high_balls: balls }, version: balls, score: balls * 3 }), emptyDraft(22)],
      });
      if (url === "/api/matches/2/draft") {
        log.push(`GET ${balls}`);
        return new Response(JSON.stringify(draftOf()), { status: 200 });
      }
      if (url === "/api/matches/2/alliances/21/draft" && method === "PATCH") {
        const value = (JSON.parse(String(init!.body)) as { changes: { high_balls: number } }).changes.high_balls;
        log.push(`PATCH ${value}`);
        const answer = () => {
          balls = value;
          return new Response(JSON.stringify(draftOf().alliances[0]), { status: 200 });
        };
        if (answerFirst === null && log.filter((entry) => entry.startsWith("PATCH")).length === 1) {
          return new Promise<Response>((resolve) => {
            answerFirst = () => resolve(answer());
          });
        }
        return answer();
      }
      return base(input, init);
    });
    const bus = createEventBus();
    const page = (key: string) => (
      <Providers bus={bus}>
        <TeamworkScoring
          key={key}
          sessionId={1}
          matchId={2}
          screen="score"
          onScreen={() => {}}
          onBack={() => {}}
          onSubmitted={() => {}}
          onGone={() => {}}
          fieldName="Field 1"
          deviceName="Tablet 1"
          connected
        />
      </Providers>
    );
    const view = render(page("first"));
    const increase = async () =>
      within(await screen.findByRole("region", { name: "Red" })).getByRole("button", { name: "Increase High Balls" });
    await waitFor(() => expect(screen.getAllByText("Score so far: 9").length).toBeGreaterThan(0));
    fireEvent.click(await increase());
    await waitFor(() => expect(log).toEqual(["GET 3", "PATCH 4"]));

    // The scorer leaves and opens the match again: a whole new page.
    view.rerender(page("second"));
    await act(async () => {});
    expect(log).toEqual(["GET 3", "PATCH 4"]);
    await act(async () => answerFirst!());
    await waitFor(() => expect(log).toEqual(["GET 3", "PATCH 4", "GET 4"]));
    await waitFor(() => expect(screen.getAllByText("Score so far: 12").length).toBeGreaterThan(0));
    fireEvent.click(await increase());
    await waitFor(() => expect(log).toEqual(["GET 3", "PATCH 4", "GET 4", "PATCH 5"]));
  });
});

describe("useViewing", () => {
  it("sends a quick leave and return in order, so the server ends up with the match open", async () => {
    const sent: string[] = [];
    const answers: (() => void)[] = [];
    vi.spyOn(globalThis, "fetch").mockImplementation((_input, init) => {
      sent.push(init?.method ?? "GET");
      return new Promise((resolve) => answers.push(() => resolve(new Response(null, { status: 204 }))));
    });
    function Viewer() {
      useViewing(5);
      return null;
    }
    // Strict mode mounts, unmounts and mounts again at once.
    render(
      <StrictMode>
        <Providers bus={createEventBus()}>
          <Viewer />
        </Providers>
      </StrictMode>
    );
    await waitFor(() => expect(sent).toEqual(["POST"]));
    await act(async () => answers.shift()!());
    await waitFor(() => expect(sent).toEqual(["POST", "DELETE"]));
    await act(async () => answers.shift()!());
    await waitFor(() => expect(sent).toEqual(["POST", "DELETE", "POST"]));
    await act(async () => answers.shift()!());
  });

  it("posts again when the page comes back from the back-forward cache, and not on an ordinary pageshow", async () => {
    const sent: string[] = [];
    vi.spyOn(globalThis, "fetch").mockImplementation(async (_input, init) => {
      sent.push(init?.method ?? "GET");
      return new Response(null, { status: 204 });
    });
    function Viewer() {
      useViewing(6);
      return null;
    }
    render(
      <Providers bus={createEventBus()}>
        <Viewer />
      </Providers>
    );
    await waitFor(() => expect(sent).toEqual(["POST"]));
    act(() => {
      window.dispatchEvent(Object.assign(new Event("pagehide"), { persisted: true }));
    });
    await waitFor(() => expect(sent).toEqual(["POST", "DELETE"]));
    act(() => {
      window.dispatchEvent(Object.assign(new Event("pageshow"), { persisted: false }));
    });
    act(() => {
      window.dispatchEvent(Object.assign(new Event("pageshow"), { persisted: true }));
    });
    await waitFor(() => expect(sent).toEqual(["POST", "DELETE", "POST"]));
  });
});

describe("Teamwork scoring: a side holding only the copied match item", () => {
  it("saves it at zero without the match items and retries Submit once", async () => {
    const schema = [...SCHEMA, { name: "auto_winner", label: "Autonomous Winner", data_type: "enum", widget: "select", options: ["red", "blue", "tie"], default: "tie", scope: "match" }];
    let submits = 0;
    const route: Route = (url, method) => {
      if (url === "/api/matches/2/submit" && method === "POST") {
        submits += 1;
        return submits === 1
          ? new Response(JSON.stringify({ detail: "Alliance 22 has no draft score." }), { status: 409 })
          : new Response(JSON.stringify({ match_id: 2, submitted: true, alliances: [] }), { status: 200 });
      }
      return undefined;
    };
    const { writes } = serve(
      {
        drafts: {
          2: {
            match_id: 2,
            submitted: false,
            alliances: [
              emptyDraft(21, { data: { high_balls: 3, auto_winner: "red" }, version: 2, score: 3 }),
              emptyDraft(22, { data: { auto_winner: "red" }, version: 1 }),
            ],
          },
        },
      },
      route,
      schema
    );
    const bus = createEventBus();
    render(
      <Providers bus={bus}>
        <TeamworkScoring
          sessionId={1}
          matchId={2}
          screen="score"
          onScreen={() => {}}
          onBack={() => {}}
          onSubmitted={() => {}}
          onGone={() => {}}
          fieldName="Field 1"
          deviceName="Tablet 1"
          connected
        />
      </Providers>
    );
    fireEvent.click(await screen.findByRole("button", { name: "Review with teams →" }));
    fireEvent.click(await screen.findByRole("button", { name: "Teams agree: Submit" }));
    const question = await screen.findByRole("alertdialog");
    expect(question).toHaveTextContent("has no score");
    fireEvent.click(within(question).getByRole("button", { name: "Save with zero points and submit" }));
    await waitFor(() => expect(submits).toBe(2));
    const blueWrites = writes.filter((w) => w.method === "PATCH" && w.url === "/api/matches/2/alliances/22/draft");
    expect(blueWrites).toHaveLength(1);
    expect(blueWrites[0].body).toEqual({ changes: { high_balls: 0, parked: false } });
    expect(JSON.stringify(blueWrites[0].body)).not.toContain("auto_winner");
  });
});

describe("Teamwork flow: saved screen", () => {
  it("shows the final score and the winner once the match is submitted", async () => {
    let submitted = false;
    const scoreRow = (alliance: number, score: number) => ({ match_id: 2, alliance_id: alliance, score, data: {}, teams: [], saved_at: null });
    const route: Route = (url, method) => {
      if (url === "/api/matches/2/submit" && method === "POST") {
        submitted = true;
        return new Response(JSON.stringify({ match_id: 2, submitted: true, alliances: [] }), { status: 200 });
      }
      if (url === "/api/scores?session_id=1") {
        return new Response(JSON.stringify(submitted ? [scoreRow(21, 8), scoreRow(22, 12)] : []), { status: 200 });
      }
      return undefined;
    };
    serve({ drafts: { 2: { match_id: 2, submitted: false, alliances: [emptyDraft(21, { data: { high_balls: 8 }, version: 2, score: 8 }), emptyDraft(22, { data: { high_balls: 12 }, version: 2, score: 12 })] } } }, route);
    renderFlow();
    await waitFor(() => expect(row("Q2")).toBeInTheDocument());
    fireEvent.click(row("Q2"));
    fireEvent.click(await screen.findByRole("button", { name: "Teams are correct → Score" }));
    fireEvent.click(await screen.findByRole("button", { name: "Review with teams →" }));
    fireEvent.click(await screen.findByRole("button", { name: "Teams agree: Submit" }));
    await screen.findByTestId("saved-next");
    expect(await screen.findByText("Red 1001 1002: 8")).toBeInTheDocument();
    expect(screen.getByText("Blue 1003 1004: 12")).toBeInTheDocument();
    expect(screen.getByText("Blue wins")).toBeInTheDocument();
  });
});

describe("Teamwork flow: saved screen with partial scores", () => {
  it("keeps loading and names no winner while only one alliance has a score row", async () => {
    let submitted = false;
    const route: Route = (url, method) => {
      if (url === "/api/matches/2/submit" && method === "POST") {
        submitted = true;
        return new Response(JSON.stringify({ match_id: 2, submitted: true, alliances: [] }), { status: 200 });
      }
      if (url === "/api/scores?session_id=1") {
        return new Response(JSON.stringify(submitted ? [{ match_id: 2, alliance_id: 21, score: 8, data: {}, teams: [], saved_at: null }] : []), { status: 200 });
      }
      return undefined;
    };
    serve({ drafts: { 2: { match_id: 2, submitted: false, alliances: [emptyDraft(21, { data: { high_balls: 8 }, version: 2, score: 8 }), emptyDraft(22, { data: { high_balls: 12 }, version: 2, score: 12 })] } } }, route);
    renderFlow();
    await waitFor(() => expect(row("Q2")).toBeInTheDocument());
    fireEvent.click(row("Q2"));
    fireEvent.click(await screen.findByRole("button", { name: "Teams are correct → Score" }));
    fireEvent.click(await screen.findByRole("button", { name: "Review with teams →" }));
    fireEvent.click(await screen.findByRole("button", { name: "Teams agree: Submit" }));
    await screen.findByTestId("saved-next");
    expect(await screen.findByText("Loading the score…")).toBeInTheDocument();
    expect(screen.queryByText(/wins|Tie/)).not.toBeInTheDocument();
    expect(screen.queryByText(/Red 1001/)).not.toBeInTheDocument();
  });
});

describe("Teamwork flow: a submitted match with match and win point items", () => {
  const schema = [
    ...SCHEMA,
    { name: "auto_winner", label: "Autonomous Winner", data_type: "enum", widget: "select", options: ["red", "blue", "tie"], default: "tie", scope: "match" },
    { name: "awp", label: "Autonomous Win Point", data_type: "boolean", widget: "toggle", default: false, scope: "alliance" },
  ];
  const scoreRow = (alliance: number, data: Record<string, unknown>) => ({ match_id: 1, alliance_id: alliance, score: 1, data, teams: [], saved_at: null });
  const route: Route = (url) => {
    if (url === "/api/event/match-format") {
      return new Response(
        JSON.stringify({ game_model: "head_to_head", autonomous_seconds: 15, driver_seconds: 105, autonomous: { winner_field: "auto_winner", win_point_field: "awp" } }),
        { status: 200 }
      );
    }
    if (url === "/api/scores?session_id=1") {
      return new Response(JSON.stringify([scoreRow(11, { auto_winner: "blue", awp: true }), scoreRow(12, { auto_winner: "blue", awp: false })]), { status: 200 });
    }
    return undefined;
  };

  it("shows the winner once in a Match section and in neither side", async () => {
    serve({}, route, schema);
    renderFlow();
    await waitFor(() => expect(row("Q1")).toBeInTheDocument());
    fireEvent.click(row("Q1"));
    const matchSection = await screen.findByRole("region", { name: "Match" });
    expect(screen.getAllByText("Autonomous Winner")).toHaveLength(1);
    expect(within(matchSection).getByText("Autonomous Winner").nextSibling).toHaveTextContent("Blue");
    expect(within(screen.getByRole("region", { name: "Red" })).queryByText("Autonomous Winner")).not.toBeInTheDocument();
    expect(within(screen.getByRole("region", { name: "Red" })).getByText("Autonomous Win Point")).toBeInTheDocument();
  });

  it("shows no Autonomous Win Point on a submitted finals match", async () => {
    serve({ matches: [liveMatch(1, "F1", 11, { status: "completed", is_finals: true, round_type: "finals" })] }, route, schema);
    renderFlow();
    await waitFor(() => expect(row("F1")).toBeInTheDocument());
    fireEvent.click(row("F1"));
    await screen.findByRole("region", { name: "Match" });
    expect(screen.queryByText("Autonomous Win Point")).not.toBeInTheDocument();
    expect(screen.getAllByText("Autonomous Winner")).toHaveLength(1);
  });
});
