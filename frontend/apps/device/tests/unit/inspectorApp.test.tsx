import { act, cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import i18n from "i18next";
import "../../src/i18nSetup";
import { createEventBus } from "../../src/display/events";
import { InspectorApp } from "../../src/inspector/InspectorApp";

beforeEach(() => localStorage.clear());
afterEach(async () => {
  // Unmount first: the language reset below would otherwise re-render the
  // still-mounted screens outside act.
  cleanup();
  vi.restoreAllMocks();
  localStorage.clear();
  await i18n.changeLanguage("en");
});

const ITEMS = [
  { key: "size", text: "Fits the sizing box" },
  { key: "weight", text: "Under the weight limit" },
];

const TEAMS = [
  { id: 1, number: "3C", name: "Comet" },
  { id: 2, number: "10B", name: "Beacon" },
  { id: 3, number: "2A", name: "Arrow" },
  { id: 4, number: "4D", name: "Dynamo" },
].map((team) => ({ ...team, division_id: null, city: null, state: null, country: null }));

const STATUSES: Record<number, string> = { 1: "passed", 2: "partial", 3: "not_started", 4: "field_fail" };

const detail = (teamId: number) => ({
  team_id: teamId,
  status: STATUSES[teamId],
  checked_keys: STATUSES[teamId] === "partial" ? ["size"] : [],
  notes: "",
  updated_at: null,
  updated_by: null,
  history: [],
});

type Put = { url: string; body: unknown };

function serve(opts: { session?: number | null; mode?: "game" | "off"; put?: "ok" | "refused" | "unreachable" } = {}) {
  const session = opts.session === undefined ? 1 : opts.session;
  const mode = opts.mode ?? "game";
  const puts: Put[] = [];
  // Another device's save: what a later detail read returns for a team.
  const savedElsewhere: Record<number, Record<string, unknown>> = {};
  const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status });
  vi.spyOn(globalThis, "fetch").mockImplementation(async (input, init) => {
    const url = String(input);
    const method = init?.method ?? "GET";
    if (url === "/api/event") return json({ id: 1, name: "E", active_session_id: session, game_plugin_name: "g" });
    if (url === "/api/event/inspection") return json({ mode, game_items: ITEMS, items: mode === "off" ? [] : ITEMS });
    if (url === "/api/teams") return json(TEAMS);
    if (url === "/api/sessions") return json([{ id: 1, label: "Saturday", timezone: null }]);
    if (url === "/api/sessions/1/inspections") {
      return json({
        enabled: mode !== "off",
        item_count: ITEMS.length,
        teams: TEAMS.map((team) => ({ team_id: team.id, status: STATUSES[team.id], checked_count: 0, updated_at: null, updated_by: null })),
        totals: { checked_in: 4, passed: 1, partial: 1, not_started: 1, field_fail: 1 },
      });
    }
    const one = /^\/api\/sessions\/1\/inspections\/(\d+)$/.exec(url);
    if (one && method === "GET") return json({ ...detail(Number(one[1])), ...savedElsewhere[Number(one[1])] });
    if (one && method === "PUT") {
      const body = JSON.parse(String(init!.body)) as { action: string; checked_keys: string[]; notes: string };
      puts.push({ url, body });
      if (opts.put === "unreachable") throw new TypeError("Failed to fetch");
      if (opts.put === "refused") return json({ detail: "Team is not checked in" }, 409);
      return json({ ...detail(Number(one[1])), status: "partial", checked_keys: body.checked_keys, notes: body.notes });
    }
    return json({ detail: "Not found" }, 404);
  });
  return { puts, savedElsewhere };
}

function renderInspector() {
  const bus = createEventBus();
  const view = render(
    <InspectorApp accessToken="tok" device={{ id: 9, name: "Inspect 1", role: "inspector", status: "active" }} bus={bus} unreachable={false} />
  );
  return { bus, ...view };
}

const rows = () => screen.getAllByTestId(/^inspection-team-/);

describe("InspectorApp", () => {
  it("waits while there is no active session, and its menu names the device", async () => {
    serve({ session: null });
    renderInspector();
    expect(await screen.findByText("Waiting for the organiser to start a session")).toBeInTheDocument();
    expect(screen.getByTestId("scorer-menu")).toHaveTextContent("Inspect 1");
    expect(screen.getByTestId("scorer-menu")).toHaveTextContent("Inspector");
    expect(screen.queryByTestId("scorer-field-button")).not.toBeInTheDocument();
  });

  it("says inspection is off when the event has it turned off", async () => {
    serve({ mode: "off" });
    renderInspector();
    expect(await screen.findByText("Inspection is turned off for this event.")).toBeInTheDocument();
    expect(screen.queryAllByTestId(/^inspection-team-/)).toHaveLength(0);
  });

  it("lists not started and partial teams first, each in number order, and searches by number", async () => {
    serve();
    renderInspector();
    await waitFor(() => expect(rows()).toHaveLength(4));
    expect(rows().map((row) => row.dataset.testid)).toEqual([
      "inspection-team-2A",
      "inspection-team-10B",
      "inspection-team-3C",
      "inspection-team-4D",
    ]);
    expect(within(screen.getByTestId("inspection-team-10B")).getByText("Beacon")).toBeInTheDocument();
    expect(within(screen.getByTestId("inspection-team-10B")).getByText("Partial")).toBeInTheDocument();
    expect(within(screen.getByTestId("inspection-team-4D")).getByText("Field fail")).toBeInTheDocument();

    fireEvent.change(screen.getByRole("searchbox", { name: "Search by team number" }), { target: { value: "1" } });
    expect(rows().map((row) => row.dataset.testid)).toEqual(["inspection-team-10B"]);
  });

  it("opens a team, saves it as Partial with the ticks and notes, and returns to the list", async () => {
    const { puts } = serve();
    renderInspector();
    fireEvent.click(await screen.findByTestId("inspection-team-2A"));
    fireEvent.click(await screen.findByRole("checkbox", { name: "Under the weight limit" }));
    fireEvent.change(screen.getByRole("textbox", { name: "Notes" }), { target: { value: "Loose wire" } });
    await act(async () => fireEvent.click(screen.getByRole("button", { name: "Partial" })));

    await waitFor(() => expect(puts).toHaveLength(1));
    expect(puts[0]).toEqual({
      url: "/api/sessions/1/inspections/3",
      body: { action: "partial", checked_keys: ["weight"], notes: "Loose wire" },
    });
    expect(await screen.findByTestId("inspection-team-2A")).toBeInTheDocument();
    expect(screen.queryByRole("checkbox")).not.toBeInTheDocument();
  });

  it("keeps the checklist with an error when the server refuses a save", async () => {
    serve({ put: "refused" });
    renderInspector();
    fireEvent.click(await screen.findByTestId("inspection-team-2A"));
    fireEvent.click(await screen.findByRole("checkbox", { name: "Fits the sizing box" }));
    await act(async () => fireEvent.click(screen.getByRole("button", { name: "Partial" })));

    expect(await screen.findByRole("alert")).toHaveTextContent("The save didn't go through. Try again.");
    expect(screen.getByRole("checkbox", { name: "Fits the sizing box" })).toBeChecked();
    expect(screen.queryByTestId("inspection-team-2A")).not.toBeInTheDocument();
  });

  it("shows the offline message and keeps the ticks when the server can't be reached", async () => {
    serve({ put: "unreachable" });
    renderInspector();
    fireEvent.click(await screen.findByTestId("inspection-team-2A"));
    fireEvent.click(await screen.findByRole("checkbox", { name: "Fits the sizing box" }));
    await act(async () => fireEvent.click(screen.getByRole("button", { name: "Partial" })));

    expect(await screen.findByRole("alert")).toHaveTextContent("Offline, changes not saved yet");
    expect(screen.getByRole("checkbox", { name: "Fits the sizing box" })).toBeChecked();
  });

  it("keeps unsaved ticks when another device saves the same team", async () => {
    const { savedElsewhere } = serve();
    const { bus } = renderInspector();
    fireEvent.click(await screen.findByTestId("inspection-team-2A"));
    fireEvent.click(await screen.findByRole("checkbox", { name: "Fits the sizing box" }));

    savedElsewhere[3] = { status: "partial", checked_keys: ["weight"], updated_at: "2026-12-04T10:00:00Z", updated_by: "Inspect 2" };
    await act(async () => bus.emit({ event: "inspection_changed", data: { session_id: 1, team_id: 3 } }));
    expect(await screen.findByText(/Last saved by Inspect 2/)).toBeInTheDocument();
    expect(screen.getByRole("checkbox", { name: "Fits the sizing box" })).toBeChecked();
    expect(screen.getByRole("checkbox", { name: "Under the weight limit" })).not.toBeChecked();
  });
});
