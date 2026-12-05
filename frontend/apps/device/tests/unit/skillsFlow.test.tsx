import { act, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { useState, type ReactNode } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import "../../src/i18nSetup";
import { TokenContext } from "../../src/display/api";
import { EventBusContext, createEventBus } from "../../src/display/events";
import { useLiveRefresh } from "../../src/display/useLiveRefresh";
import { SkillsFlow } from "../../src/scorer/SkillsFlow";

const team = (id: number, number: string) => ({ id, number, name: `Team ${number}`, division_id: null, city: null, state: null, country: null });
const TEAMS = [team(1, "101A"), team(2, "202B"), team(3, "303C"), team(4, "404D")];

const SESSION_SKILLS = {
  types: [
    { key: "autonomous", label: "Autonomous", run_seconds: 60, allowed: 3 },
    { key: "driver", label: "Driver", run_seconds: 60, allowed: 3 },
  ],
  override: null,
};

const SCHEMA = [{ name: "score", label: "Score", data_type: "integer", widget: "counter", min: 0, max: 100, default: 0 }];

type Run = Record<string, unknown>;

function run(extra: Run = {}): Run {
  return {
    id: 40, field_id: 21, field_set_id: 5, team_id: 1, team_number: "101A", team_name: "Team 101A", skills_type: "driver",
    data: {}, item_meta: {}, version: 0, score: 0, follows_set: false, phase: "ready", deadline: null, paused: false,
    remaining_seconds: null, count_in_until: null, count_in_remaining: null, ended_early: false, ...extra,
  };
}

const attempt = (id: number, team_id: number, skills_type: string, score: number) => ({
  id, team_id, skills_type, score, recorded_at: "2026-11-30T10:00:00Z", field_id: 21, number: 1, data: {}, seconds_left: null,
});

interface Served {
  run: Run | null;
  attempts: ReturnType<typeof attempt>[];
  submit: () => Response;
  /** A created run shows on the field's read; false keeps it hidden, as before the read catches up. */
  createShowsRun: boolean;
  /** The session's inspection statuses; null answers 404 (as before inspection existed). */
  inspections: unknown;
}

function serve(init: Partial<Served> = {}) {
  const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status });
  const state: Served = {
    run: init.run ?? null,
    attempts: init.attempts ?? [],
    submit: init.submit ?? (() => json({})),
    createShowsRun: init.createShowsRun ?? true,
    inspections: init.inspections ?? null,
  };
  const writes: { method: string; url: string; body: unknown }[] = [];
  const spy = vi.spyOn(globalThis, "fetch").mockImplementation(async (input, init) => {
    const url = String(input);
    const method = init?.method ?? "GET";
    const body = init?.body ? JSON.parse(String(init.body)) : undefined;
    if (method !== "GET") writes.push({ method, url, body });
    if (url === "/api/fields?session_id=1") return json([{ id: 21, field_set_id: 5, name: "Skills 1" }]);
    if (url === "/api/teams") return json(TEAMS);
    if (url === "/api/sessions/1/skills") return json(SESSION_SKILLS);
    if (url === "/api/sessions/1/skills/attempts") return json(state.attempts);
    if (url === "/api/sessions/1/participants")
      return json([1, 2, 3].map((id) => ({ id, session_id: 1, team_id: id, checked_in: true })).concat({ id: 4, session_id: 1, team_id: 4, checked_in: false }));
    if (url === "/api/sessions/1/inspections" && state.inspections) return json(state.inspections);
    if (url === "/api/field-sets/5/skills") {
      return json({
        timer: { field_set_id: 5, skills_type: null, phase: "ready", deadline: null, paused: false, remaining_seconds: null, run_seconds: 60, ended_early: false },
        fields: [{ field_id: 21, name: "Skills 1", run: state.run }],
      });
    }
    if (/^\/api\/skills\/types\/\w+\/schema$/.test(url)) return json(SCHEMA);
    if (url === "/api/fields/21/skills-run" && method === "POST") {
      const created = run({ team_id: body.team_id, team_number: TEAMS[body.team_id - 1].number, skills_type: body.skills_type, follows_set: body.follows_set ?? true });
      if (state.createShowsRun) state.run = created;
      return json(created, 201);
    }
    if (url === "/api/fields/21/skills-run" && method === "DELETE") {
      state.run = null;
      return new Response(null, { status: 204 });
    }
    if (url === "/api/fields/21/skills-run/draft" && method === "PATCH") {
      state.run = { ...state.run!, data: { ...(state.run!.data as object), ...body.changes }, version: (state.run!.version as number) + 1 };
      return json(state.run);
    }
    if (url === "/api/fields/21/skills-run/submit") return state.submit();
    const action = /^\/api\/fields\/21\/skills-run\/(\w+)$/.exec(url);
    if (action && method === "POST") return json(state.run);
    return json({ detail: "Not found" }, 404);
  });
  return { state, writes, spy, json };
}

const getTok = () => "tok";

/** The app's live refresh map, as ScorerApp mounts it. */
function LiveRefresh() {
  useLiveRefresh();
  return null;
}

function Providers({ children, bus }: { children: ReactNode; bus: ReturnType<typeof createEventBus> }) {
  const [client] = useState(() => new QueryClient({ defaultOptions: { queries: { retry: false, staleTime: Infinity } } }));
  return (
    <QueryClientProvider client={client}>
      <TokenContext.Provider value={getTok}>
        <EventBusContext.Provider value={bus}>
          <LiveRefresh />
          {children}
        </EventBusContext.Provider>
      </TokenContext.Provider>
    </QueryClientProvider>
  );
}

function renderFlow() {
  const bus = createEventBus();
  const onIdleChange = vi.fn();
  const view = render(
    <Providers bus={bus}>
      <SkillsFlow
        sessionId={1}
        field={{ id: 21, name: "Skills 1", purpose: "skills" }}
        onIdleChange={onIdleChange}
        deviceId={7}
        deviceName="Tablet 1"
        connected
      />
    </Providers>
  );
  return { bus, onIdleChange, ...view };
}

const teamRow = (number: string) => screen.getByTestId(`skills-team-${number}`);

beforeEach(() => localStorage.clear());
afterEach(() => {
  vi.restoreAllMocks();
  localStorage.clear();
});

describe("Skills flow: team list and run type", () => {
  it("lists checked-in teams with runs left per type, sinks a team with none left and finds teams by number", async () => {
    const usedUp = [1, 2, 3].flatMap((n) => [attempt(n, 2, "driver", 5), attempt(n + 10, 2, "autonomous", 6)]);
    serve({ attempts: [attempt(30, 1, "driver", 12), ...usedUp] });
    const { onIdleChange } = renderFlow();
    await waitFor(() => expect(teamRow("101A")).toHaveTextContent("Driver 2 left"));
    expect(teamRow("101A")).toHaveTextContent("Autonomous 3 left");
    expect(screen.queryByTestId("skills-team-404D")).not.toBeInTheDocument();
    expect(teamRow("202B")).toHaveTextContent("No runs left");
    expect(teamRow("202B")).toBeDisabled();
    expect(screen.getAllByTestId(/^skills-team-/).map((row) => row.dataset.testid)).toEqual([
      "skills-team-101A",
      "skills-team-303C",
      "skills-team-202B",
    ]);
    expect(onIdleChange).toHaveBeenLastCalledWith(true);

    fireEvent.change(screen.getByRole("searchbox", { name: "Search by team number" }), { target: { value: "303" } });
    expect(screen.getAllByTestId(/^skills-team-/)).toHaveLength(1);
    expect(teamRow("303C")).toBeInTheDocument();
  });

  it("leaves out a checked-in team that hasn't passed inspection", async () => {
    const row = (team_id: number, status: string) => ({ team_id, status, checked_count: 0, updated_at: null, updated_by: null });
    serve({
      inspections: {
        enabled: true,
        item_count: 2,
        teams: [row(1, "passed"), row(2, "partial"), row(3, "passed")],
        totals: { checked_in: 3, passed: 2, partial: 1, not_started: 0, field_fail: 0 },
      },
    });
    renderFlow();
    await waitFor(() => expect(teamRow("101A")).toBeInTheDocument());
    await waitFor(() => expect(screen.queryByTestId("skills-team-202B")).not.toBeInTheDocument());
    expect(screen.getAllByTestId(/^skills-team-/).map((entry) => entry.dataset.testid)).toEqual(["skills-team-101A", "skills-team-303C"]);
  });

  it("lists every checked-in team with inspection off", async () => {
    serve({ inspections: { enabled: false, item_count: 0, teams: [], totals: { checked_in: 3, passed: 0, partial: 0, not_started: 0, field_fail: 0 } } });
    renderFlow();
    await waitFor(() => expect(screen.getAllByTestId(/^skills-team-/)).toHaveLength(3));
  });

  it("shows used, left and best per type with the session total, and a type with 0 left is disabled", async () => {
    serve({ attempts: [attempt(1, 1, "driver", 5), attempt(2, 1, "driver", 12), attempt(3, 1, "driver", 9), attempt(4, 1, "autonomous", 4)] });
    renderFlow();
    await waitFor(() => expect(teamRow("101A")).toBeEnabled());
    fireEvent.click(teamRow("101A"));
    expect(await screen.findByRole("heading", { name: "101A Team 101A" })).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Driver" })).toBeDisabled();
    expect(screen.getByRole("button", { name: "Autonomous" })).toBeEnabled();
    const driver = screen.getByTestId("skills-type-driver");
    expect(driver).toHaveTextContent("3 used");
    expect(driver).toHaveTextContent("0 left");
    expect(driver).toHaveTextContent("Best: 12");
    expect(screen.getByTestId("skills-type-autonomous")).toHaveTextContent("Best: 4");
    expect(screen.getByText("Skills total: 16")).toBeInTheDocument();

    fireEvent.click(screen.getByRole("button", { name: "← Teams" }));
    expect(await screen.findByTestId("skills-team-101A")).toBeInTheDocument();
  });

  it("picking a type posts the run, leaving the set timer for another type, and opens the timer", async () => {
    const { writes } = serve();
    const { onIdleChange } = renderFlow();
    await waitFor(() => expect(teamRow("101A")).toBeEnabled());
    fireEvent.click(teamRow("101A"));
    fireEvent.click(await screen.findByRole("button", { name: "Driver" }));
    await waitFor(() =>
      expect(writes).toContainEqual({ method: "POST", url: "/api/fields/21/skills-run", body: { team_id: 1, skills_type: "driver", follows_set: false } })
    );
    expect(await screen.findByTestId("skills-timer")).toHaveTextContent("1:00");
    expect(screen.getByTestId("skills-timer")).toHaveTextContent("101A Team 101A · Driver");
    await waitFor(() => expect(onIdleChange).toHaveBeenLastCalledWith(false));
  });

  it("a double tap on a type creates one run, and the buttons stay busy until the run shows", async () => {
    const { writes, state } = serve({ createShowsRun: false });
    const { bus } = renderFlow();
    await waitFor(() => expect(teamRow("101A")).toBeEnabled());
    fireEvent.click(teamRow("101A"));
    const driver = await screen.findByRole("button", { name: "Driver" });
    fireEvent.click(driver);
    fireEvent.click(driver);
    await waitFor(() => expect(writes.filter((write) => write.url === "/api/fields/21/skills-run")).toHaveLength(1));
    await act(async () => {});
    expect(screen.getByRole("button", { name: "Driver" })).toBeDisabled();
    expect(screen.getByRole("button", { name: "Autonomous" })).toBeDisabled();

    state.run = run();
    act(() => bus.emit({ event: "skills_run_changed", data: { field_set_id: 5, field_id: 21 } }));
    expect(await screen.findByTestId("skills-timer")).toBeInTheDocument();
  });

  it("a run of the set's own type follows the set", async () => {
    const { writes } = serve();
    renderFlow();
    await waitFor(() => expect(teamRow("101A")).toBeEnabled());
    fireEvent.click(teamRow("101A"));
    fireEvent.click(await screen.findByRole("button", { name: "Autonomous" }));
    await waitFor(() =>
      expect(writes).toContainEqual({ method: "POST", url: "/api/fields/21/skills-run", body: { team_id: 1, skills_type: "autonomous" } })
    );
  });
});

describe("Skills flow: a run on the field", () => {
  it("an existing run on load opens its timer", async () => {
    serve({ run: run({ phase: "running", paused: true, remaining_seconds: 42 }) });
    renderFlow();
    expect(await screen.findByTestId("skills-timer")).toHaveTextContent("0:42");
    expect(screen.getByRole("button", { name: "Go to scoring →" })).toBeInTheDocument();
  });

  it("a run in the count-in reads Starting with the full time, offers Pause and End, then reads Running without a new read", async () => {
    const until = new Date(Date.now() + 700).toISOString();
    serve({ run: run({ phase: "countdown", paused: false, remaining_seconds: 60, count_in_until: until, deadline: new Date(Date.now() + 60_700).toISOString() }) });
    renderFlow();
    const timer = await screen.findByTestId("skills-timer");
    expect(timer).toHaveTextContent("Starting… 1");
    expect(screen.getByTestId("skills-clock")).toHaveTextContent("1:00");
    expect(screen.getByRole("button", { name: "Pause" })).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "End" }));
    expect(screen.getByRole("group", { name: "End this field's timer?" })).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "Cancel" }));
    await waitFor(() => expect(screen.getByTestId("skills-timer")).toHaveTextContent("Running"));
    expect(screen.getByTestId("skills-timer")).not.toHaveTextContent("Starting");
  });

  it("a paused count-in reads Paused and offers Resume", async () => {
    serve({ run: run({ phase: "countdown", paused: true, remaining_seconds: 60, count_in_remaining: 1.5 }) });
    renderFlow();
    const timer = await screen.findByTestId("skills-timer");
    expect(timer).toHaveTextContent("Paused");
    expect(screen.getByRole("button", { name: "Resume" })).toBeInTheDocument();
  });

  it("an ended run opens scoring", async () => {
    serve({ run: run({ phase: "ended", remaining_seconds: 0 }) });
    renderFlow();
    expect(await screen.findByRole("button", { name: "Review with team →" })).toBeInTheDocument();
    expect(screen.getByTestId("skills-timer-strip")).toHaveTextContent("0:00");
  });

  it("the timer's buttons act on the field, and Discard run asks first and deletes the run", async () => {
    const { writes, state } = serve({ run: run() });
    renderFlow();
    fireEvent.click(await screen.findByRole("button", { name: "Start" }));
    await waitFor(() => expect(writes).toContainEqual({ method: "POST", url: "/api/fields/21/skills-run/start", body: undefined }));

    state.run = run();
    fireEvent.click(screen.getByRole("button", { name: "Discard run" }));
    const confirm = screen.getByRole("group", { name: "Discard this run? No attempt is used." });
    fireEvent.click(within(confirm).getByRole("button", { name: "Discard run" }));
    await waitFor(() => expect(writes).toContainEqual({ method: "DELETE", url: "/api/fields/21/skills-run", body: undefined }));
    expect(await screen.findByTestId("skills-team-101A")).toBeInTheDocument();
  });

  it("the timer sheet on the scoring page discards the run after asking, and Cancel keeps it", async () => {
    const { writes } = serve({ run: run({ phase: "ended", remaining_seconds: 0 }) });
    renderFlow();
    await screen.findByRole("button", { name: "Review with team →" });
    fireEvent.click(screen.getByTestId("skills-timer-strip"));
    const dialog = screen.getByRole("dialog", { name: "Field timer" });
    fireEvent.click(within(dialog).getByRole("button", { name: "Discard run" }));
    let confirm = within(dialog).getByRole("group", { name: "Discard this run? No attempt is used." });
    fireEvent.click(within(confirm).getByRole("button", { name: "Cancel" }));
    expect(within(dialog).queryByRole("group", { name: "Discard this run? No attempt is used." })).not.toBeInTheDocument();
    expect(writes.filter((write) => write.method === "DELETE")).toEqual([]);
    fireEvent.click(within(dialog).getByRole("button", { name: "Discard run" }));
    confirm = within(dialog).getByRole("group", { name: "Discard this run? No attempt is used." });
    fireEvent.click(within(confirm).getByRole("button", { name: "Discard run" }));
    await waitFor(() => expect(writes).toContainEqual({ method: "DELETE", url: "/api/fields/21/skills-run", body: undefined }));
    expect(await screen.findByTestId("skills-team-101A")).toBeInTheDocument();
  });

  it("the scoring page shows the save-status chip under the timer strip", async () => {
    serve({ run: run({ phase: "ended", remaining_seconds: 0 }) });
    renderFlow();
    await screen.findByRole("button", { name: "Review with team →" });
    expect(screen.getByText("All changes saved ✓")).toBeInTheDocument();
  });

  it("review says why Submit waits while a change is still being sent", async () => {
    const { spy } = serve({ run: run({ phase: "ended", remaining_seconds: 0 }) });
    const real = spy.getMockImplementation()!;
    spy.mockImplementation(async (input, init) =>
      String(input).endsWith("/skills-run/draft") ? new Promise<Response>(() => {}) : real(input, init)
    );
    renderFlow();
    fireEvent.click(await screen.findByRole("button", { name: "Increase Score" }));
    fireEvent.click(screen.getByRole("button", { name: "Review with team →" }));
    expect(await screen.findByText("Waiting for changes to send…")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Teams agree: Submit" })).toBeDisabled();
  });

  it("a run following the set asks before the field leaves the shared timer", async () => {
    const { writes } = serve({ run: run({ follows_set: true, skills_type: "autonomous" }) });
    renderFlow();
    fireEvent.click(await screen.findByRole("button", { name: "Start" }));
    const confirm = screen.getByRole("group", { name: "This field will leave the shared timer" });
    expect(writes.filter((write) => write.url.endsWith("/start"))).toEqual([]);
    fireEvent.click(within(confirm).getByRole("button", { name: "Continue" }));
    await waitFor(() => expect(writes).toContainEqual({ method: "POST", url: "/api/fields/21/skills-run/start", body: undefined }));
  });

  it("the strip opens the timer controls over the scoring page", async () => {
    const { writes } = serve({ run: run({ phase: "running", paused: true, remaining_seconds: 30 }) });
    renderFlow();
    fireEvent.click(await screen.findByRole("button", { name: "Go to scoring →" }));
    expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
    fireEvent.click(screen.getByTestId("skills-timer-strip"));
    const dialog = screen.getByRole("dialog", { name: "Field timer" });
    fireEvent.click(within(dialog).getByRole("button", { name: "Resume" }));
    await waitFor(() => expect(writes).toContainEqual({ method: "POST", url: "/api/fields/21/skills-run/resume", body: undefined }));
    fireEvent.click(within(dialog).getByRole("button", { name: "Close" }));
    expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Review with team →" })).toBeInTheDocument();
  });

  it("review shows the run's sheet with the time left for an early-ended run", async () => {
    serve({
      run: run({ phase: "ended", ended_early: true, remaining_seconds: 53, data: { score: 14 }, score: 14 }),
      attempts: [attempt(1, 1, "driver", 9)],
    });
    renderFlow();
    fireEvent.click(await screen.findByRole("button", { name: "Review with team →" }));
    const sheet = screen.getByRole("region", { name: "101A Team 101A · Driver run 2 of 3" });
    expect(sheet).toHaveTextContent("Score");
    expect(sheet).toHaveTextContent("14");
    expect(sheet).toHaveTextContent("Total: 14");
    expect(screen.getByText("Stopped early: 0:53 left")).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "← Back to edit" }));
    expect(screen.getByRole("button", { name: "Review with team →" })).toBeInTheDocument();
  });

  it("submits and shows the saved run with the type's best and runs left, then Next team", async () => {
    const { state, writes, json } = serve({
      run: run({ phase: "ended", data: { score: 14 }, score: 14 }),
      attempts: [attempt(1, 1, "driver", 9)],
    });
    state.submit = () => {
      state.run = null;
      state.attempts = [...state.attempts, attempt(2, 1, "driver", 14)];
      return json(attempt(2, 1, "driver", 14));
    };
    const { onIdleChange } = renderFlow();
    fireEvent.click(await screen.findByRole("button", { name: "Review with team →" }));
    expect(screen.queryByText(/Stopped early/)).not.toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "Teams agree: Submit" }));
    await waitFor(() => expect(writes).toContainEqual({ method: "POST", url: "/api/fields/21/skills-run/submit", body: { force: false } }));
    const saved = await screen.findByTestId("skills-saved");
    expect(saved).toHaveTextContent("Saved: 101A Team 101A · Driver · 14");
    await waitFor(() => expect(saved).toHaveTextContent("Best: 14"));
    expect(saved).toHaveTextContent("1 left");
    await waitFor(() => expect(onIdleChange).toHaveBeenLastCalledWith(true));
    fireEvent.click(screen.getByRole("button", { name: "Next team" }));
    await waitFor(() => expect(teamRow("101A")).toHaveTextContent("Driver 1 left"));
  });

  it("a run started on the field while the saved screen shows opens its timer", async () => {
    const { state, json } = serve({ run: run({ phase: "ended", data: { score: 2 }, score: 2 }) });
    state.submit = () => {
      state.run = null;
      return json(attempt(2, 1, "driver", 2));
    };
    const { bus } = renderFlow();
    fireEvent.click(await screen.findByRole("button", { name: "Review with team →" }));
    fireEvent.click(screen.getByRole("button", { name: "Teams agree: Submit" }));
    expect(await screen.findByTestId("skills-saved")).toBeInTheDocument();
    state.run = run({ id: 41, team_id: 2, team_number: "202B", team_name: "Team 202B" });
    act(() => bus.emit({ event: "skills_run_changed", data: { field_set_id: 5, field_id: 21 } }));
    expect(await screen.findByTestId("skills-timer")).toHaveTextContent("202B Team 202B · Driver");
  });

  it("a 409 on submit says the team has no runs of that type left and offers Discard", async () => {
    const { state, writes, json } = serve({ run: run({ phase: "ended", data: { score: 3 }, score: 3 }) });
    state.submit = () => json({ detail: "Team 101A has used all 3 Driver attempts." }, 409);
    renderFlow();
    fireEvent.click(await screen.findByRole("button", { name: "Review with team →" }));
    fireEvent.click(screen.getByRole("button", { name: "Teams agree: Submit" }));
    const alert = await screen.findByRole("alert");
    expect(alert).toHaveTextContent("This team has no Driver runs left");
    fireEvent.click(within(alert).getByRole("button", { name: "Discard run" }));
    await waitFor(() => expect(writes).toContainEqual({ method: "DELETE", url: "/api/fields/21/skills-run", body: undefined }));
    expect(await screen.findByTestId("skills-team-101A")).toBeInTheDocument();
  });

  it("another 409 on submit shows the server's reason, still with Discard", async () => {
    const { state, json } = serve({ run: run({ phase: "ended", data: { score: 3 }, score: 3 }) });
    state.submit = () => json({ detail: "Team 101A is not checked in for this session." }, 409);
    renderFlow();
    fireEvent.click(await screen.findByRole("button", { name: "Review with team →" }));
    fireEvent.click(screen.getByRole("button", { name: "Teams agree: Submit" }));
    const alert = await screen.findByRole("alert");
    expect(alert).toHaveTextContent("Team 101A is not checked in for this session.");
    expect(alert).not.toHaveTextContent("runs left");
    expect(within(alert).getByRole("button", { name: "Discard run" })).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Teams agree: Submit" })).toBeDisabled();
  });

  it.each([
    { name: "a new best", earlier: 9, shown: "Best: 14 · 1 left" },
    { name: "an earlier better score", earlier: 20, shown: "Best: 20 · 1 left" },
  ])("the saved screen counts the run before the attempts are read again ($name)", async ({ earlier, shown }) => {
    const { state, json } = serve({ run: run({ phase: "ended", data: { score: 14 }, score: 14 }), attempts: [attempt(1, 1, "driver", earlier)] });
    // The server took the attempt, but the list read still answers the old one.
    state.submit = () => {
      state.run = null;
      return json(attempt(2, 1, "driver", 14));
    };
    renderFlow();
    fireEvent.click(await screen.findByRole("button", { name: "Review with team →" }));
    fireEvent.click(screen.getByRole("button", { name: "Teams agree: Submit" }));
    const saved = await screen.findByTestId("skills-saved");
    expect(saved).toHaveTextContent(shown);
    await act(async () => {});
    expect(saved).toHaveTextContent(shown);
  });

  it("keeps the review's run number when the attempts are read again while it shows", async () => {
    const { state, bus, spy } = (() => {
      const served = serve({ run: run({ phase: "ended", data: { score: 3 }, score: 3 }), attempts: [attempt(1, 1, "driver", 9)] });
      return { ...served, ...renderFlow() };
    })();
    const attemptReads = () => spy.mock.calls.filter(([url]) => String(url) === "/api/sessions/1/skills/attempts").length;
    fireEvent.click(await screen.findByRole("button", { name: "Review with team →" }));
    expect(screen.getByRole("region", { name: "101A Team 101A · Driver run 2 of 3" })).toBeInTheDocument();
    const before = attemptReads();
    state.attempts = [attempt(1, 1, "driver", 9), attempt(2, 1, "driver", 7), attempt(3, 1, "driver", 8)];
    act(() => bus.emit({ event: "skills_changed", data: { session_id: 1 } }));
    await waitFor(() => expect(attemptReads()).toBe(before + 1));
    await act(async () => {});
    expect(screen.getByRole("region", { name: "101A Team 101A · Driver run 2 of 3" })).toBeInTheDocument();
  });

  it("the timer overlay takes focus, closes on Escape and gives focus back to the strip", async () => {
    serve({ run: run({ phase: "ended", remaining_seconds: 0 }) });
    renderFlow();
    const strip = await screen.findByTestId("skills-timer-strip");
    fireEvent.click(strip);
    const dialog = screen.getByRole("dialog", { name: "Field timer" });
    expect(dialog.contains(document.activeElement)).toBe(true);
    fireEvent.keyDown(document, { key: "Escape" });
    expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
    expect(document.activeElement).toBe(screen.getByTestId("skills-timer-strip"));
  });

  it("goes back to the team list when the run is discarded elsewhere", async () => {
    const { state, bus } = (() => {
      const served = serve({ run: run() });
      const rendered = renderFlow();
      return { ...served, ...rendered };
    })();
    expect(await screen.findByTestId("skills-timer")).toBeInTheDocument();
    state.run = null;
    act(() => bus.emit({ event: "skills_run_changed", data: { field_set_id: 5, field_id: 21 } }));
    expect(await screen.findByTestId("skills-team-101A")).toBeInTheDocument();
  });
});
