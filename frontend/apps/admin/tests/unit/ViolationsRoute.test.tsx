import { useEffect } from "react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { I18nextProvider } from "react-i18next";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { MemoryRouter } from "react-router-dom";
import { ApiError, initI18n } from "@tournament-admin/shared";
import enAdmin from "../../src/i18n/en/admin.json";
import zhAdmin from "../../src/i18n/zh/admin.json";
import { ViolationsRoute } from "../../src/violations/ViolationsRoute";

vi.mock("@tournament-admin/shared", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@tournament-admin/shared")>();
  return { ...actual, apiRequest: vi.fn(), useRealtimeChannel: vi.fn() };
});

import { apiRequest, useRealtimeChannel } from "@tournament-admin/shared";

const entry = (id: number, over: Record<string, unknown>) => ({
  id, team_id: 1, level: "minor", type_id: 10, type_label: "Crossing the line", match_id: null, session_id: 4,
  note: null, recorded_by: "Referee Tablet", recorded_at: `2026-12-22T10:0${id}:00Z`, can_edit: true, ...over,
});

let types: Record<string, unknown>[];
let entries: Record<string, unknown>[];
let notes: Record<number, Record<string, unknown>[]>;

function stub() {
  vi.mocked(apiRequest).mockImplementation(async (path: string, options?: { method?: string; body?: unknown }) => {
    const method = options?.method ?? "GET";
    if (path === "/api/teams") {
      return [
        { id: 1, number: "101A", name: "Rockets", division_id: null },
        { id: 2, number: "202B", name: "Gears", division_id: null },
        { id: 3, number: "103C", name: "Torque Squad", division_id: null },
      ] as never;
    }
    if (path === "/api/event") return { name: "League", active_session_id: 4 } as never;
    if (path === "/api/matches?session_id=4") return [{ id: 30, session_id: 4, label: "Q1" }] as never;
    if (path === "/api/matches?session_id=5") return [{ id: 31, session_id: 5, label: "Q2" }] as never;
    if (path === "/api/sessions/4/inspections") return { enabled: false, item_count: 0, teams: [], totals: {} } as never;
    if (path === "/api/violation-types") return types.filter((row) => !row.archived) as never;
    if (path === "/api/sessions") return [{ id: 4, label: "Saturday" }, { id: 5, label: "Sunday" }] as never;
    if (path === "/api/violation-types?include_archived=true") return types as never;
    if (path.startsWith("/api/violation-types/") && method === "PATCH") {
      const id = Number(path.split("/").pop());
      const body = options?.body as { archived?: boolean; label?: string };
      if (body.label === "Holding") throw new ApiError(409, "That label is already in use.");
      types = types.map((row) => (row.id === id ? { ...row, ...(body.archived !== undefined ? { archived: body.archived } : {}) } : row));
      return types.find((row) => row.id === id) as never;
    }
    if (path.startsWith("/api/violations/summary")) return [{ team_id: 1, yellow_cards: 0, majors: 0, minors: 2, current_minors: 2, at_limit: false }] as never;
    if (path.startsWith("/api/violations/") && method === "DELETE") {
      const id = Number(path.split("/").pop());
      entries = entries.filter((row) => row.id !== id);
      return undefined as never;
    }
    if (path.startsWith("/api/violations")) {
      const query = new URLSearchParams(path.split("?")[1] ?? "");
      return entries.filter(
        (row) =>
          (!query.get("match_id") || row.match_id === Number(query.get("match_id"))) &&
          (!query.get("team_id") || row.team_id === Number(query.get("team_id")))
      ) as never;
    }
    if (path.startsWith("/api/team-notes/") && method === "PATCH") {
      const id = Number(path.split("/").pop());
      const text = (options?.body as { text: string }).text;
      notes = Object.fromEntries(Object.entries(notes).map(([k, list]) => [k, list.map((n) => (n.id === id ? { ...n, text } : n))]));
      return { id, text } as never;
    }
    if (path.startsWith("/api/team-notes/") && method === "DELETE") {
      const id = Number(path.split("/").pop());
      notes = Object.fromEntries(Object.entries(notes).map(([k, list]) => [k, list.filter((n) => n.id !== id)]));
      return undefined as never;
    }
    const noteMatch = /^\/api\/teams\/(\d+)\/notes$/.exec(path);
    if (noteMatch) return (notes[Number(noteMatch[1])] ?? []) as never;
    throw new Error(`unexpected ${method} ${path}`);
  });
}

function renderPage() {
  const i18n = initI18n({ en: { translation: enAdmin } });
  const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return render(
    <QueryClientProvider client={queryClient}>
      <I18nextProvider i18n={i18n}>
        <MemoryRouter>
          <ViolationsRoute />
        </MemoryRouter>
      </I18nextProvider>
    </QueryClientProvider>
  );
}

beforeEach(() => {
  cleanup();
  vi.mocked(apiRequest).mockReset();
  vi.mocked(useRealtimeChannel).mockReset();
  vi.mocked(useRealtimeChannel).mockReturnValue({ connected: true } as never);
  types = [
    { id: 10, label: "Crossing the line", threshold: 3, source: "game", archived: false, use_count: 0 },
    { id: 11, label: "Holding", threshold: 2, source: "custom", archived: false, use_count: 0 },
  ];
  entries = [
    entry(1, { match_id: 30 }),
    entry(2, { team_id: 2, level: "major", type_id: 11, type_label: "Holding", note: "Held a robot" }),
    entry(3, { level: "minor", type_id: 11, type_label: "Holding", session_id: 5 }),
  ];
  notes = { 1: [{ id: 7, team_id: 1, match_id: null, text: "Arm is loose", recorded_by: "Referee Tablet", recorded_at: "2026-12-22T09:00:00Z", updated_at: "2026-12-22T09:00:00Z", can_edit: true }] };
  stub();
});

const entriesTable = () => screen.getByRole("table", { name: "Entries" });
const openTab = (name: string) => fireEvent.click(screen.getByRole("tab", { name }));

/** Opens a row's "⋯" menu and picks an item. */
function rowAction(row: HTMLElement, item: "Edit" | "Delete") {
  const buttons = within(row).getAllByRole("button");
  expect(buttons).toHaveLength(1);
  fireEvent.click(buttons[0]);
  fireEvent.click(screen.getByRole("menuitem", { name: item }));
}

describe("Violations page", () => {
  it("has three tabs: Entries, Teams and Types", async () => {
    renderPage();
    const tablist = await screen.findByRole("tablist");
    expect(within(tablist).getAllByRole("tab").map((tab) => tab.textContent)).toEqual(["Entries", "Teams", "Types"]);
    expect(screen.getByRole("tab", { name: "Entries" })).toHaveAttribute("aria-selected", "true");
    expect(screen.getByRole("tabpanel")).toContainElement(await screen.findByRole("table", { name: "Entries" }));
    openTab("Types");
    expect(screen.getByRole("tab", { name: "Types" })).toHaveAttribute("aria-selected", "true");
    expect(screen.queryByRole("table", { name: "Entries" })).toBeNull();
    expect(await screen.findByRole("table", { name: "Violation types" })).toBeInTheDocument();
  });

  it("lists entries newest first with a Match column and one row menu each", async () => {
    renderPage();
    await waitFor(() => expect(within(entriesTable()).getAllByRole("row")).toHaveLength(4));
    const rows = within(entriesTable()).getAllByRole("row");
    expect(within(rows[0]).getByRole("columnheader", { name: "Match" })).toBeInTheDocument();
    expect(rows[1]).toHaveTextContent("Holding");
    expect(rows[1]).toHaveTextContent("101A");
    await waitFor(() => expect(rows[3]).toHaveTextContent("Q1"));
    for (const row of rows.slice(1)) {
      expect(within(row).getAllByRole("button")).toHaveLength(1);
      expect(within(row).queryByRole("button", { name: "Delete" })).toBeNull();
    }
  });

  it("the row menu opens with Enter, moves with the arrow keys and closes with Escape", async () => {
    renderPage();
    await waitFor(() => expect(within(entriesTable()).getAllByRole("row")).toHaveLength(4));
    const button = within(within(entriesTable()).getAllByRole("row")[1]).getByRole("button");
    expect(button).toHaveAccessibleName("Actions for 101A");
    expect(button).toHaveTextContent("⋯");
    fireEvent.keyDown(button, { key: "Enter" });
    const menu = screen.getByRole("menu");
    expect(screen.getByRole("menuitem", { name: "Edit" })).toHaveFocus();
    fireEvent.keyDown(menu, { key: "ArrowDown" });
    expect(screen.getByRole("menuitem", { name: "Delete" })).toHaveFocus();
    fireEvent.keyDown(menu, { key: "ArrowDown" });
    expect(screen.getByRole("menuitem", { name: "Edit" })).toHaveFocus();
    fireEvent.keyDown(menu, { key: "Escape" });
    expect(screen.queryByRole("menu")).toBeNull();
    expect(button).toHaveFocus();
    fireEvent.keyDown(button, { key: " " });
    expect(screen.getByRole("menu")).toBeInTheDocument();
  });

  it("the Match filter reads that match's entries from the server", async () => {
    renderPage();
    await waitFor(() => expect(within(entriesTable()).getAllByRole("row")).toHaveLength(4));
    const select = screen.getByLabelText("Match");
    await waitFor(() => expect(within(select).getByRole("option", { name: "Q1" })).toBeInTheDocument());
    fireEvent.change(select, { target: { value: "30" } });
    await waitFor(() => expect(vi.mocked(apiRequest)).toHaveBeenCalledWith("/api/violations?match_id=30", { method: "GET", body: undefined }));
    await waitFor(() => expect(within(entriesTable()).getAllByRole("row")).toHaveLength(2));
  });

  it("the Teams tab lists totals and notes, and a team opens its panel in a dialog with record buttons", async () => {
    renderPage();
    await screen.findByRole("table", { name: "Entries" });
    openTab("Teams");
    const totals = await screen.findByRole("table", { name: "Team totals" });
    expect(screen.getByText("Arm is loose")).toBeInTheDocument();
    // The minors column counts every minor ever, unlike the markers' current counts.
    expect(within(totals).getByRole("columnheader", { name: "Minors (all time)" })).toBeInTheDocument();
    fireEvent.click(within(totals).getByRole("button", { name: "103C" }));
    const dialog = await screen.findByRole("alertdialog");
    expect(await within(dialog).findByRole("heading", { name: "103C Torque Squad", level: 2 })).toBeInTheDocument();
    expect(await within(dialog).findByRole("button", { name: /^Crossing the line 0 of 3$/ })).toBeInTheDocument();
    fireEvent.click(within(dialog).getByRole("button", { name: "Close" }));
    await waitFor(() => expect(screen.queryByRole("alertdialog")).toBeNull());
  });

  it("the Teams dialog over the page shares the page's live connection: one socket, not two", async () => {
    const open = new Set<symbol>();
    vi.mocked(useRealtimeChannel).mockImplementation((({ enabled = true }: { enabled?: boolean }) => {
      // Stands in for the socket: counts the channels mounted with enabled on.
      useEffect(() => {
        if (!enabled) return undefined;
        const id = Symbol();
        open.add(id);
        return () => void open.delete(id);
      }, [enabled]);
      return { connected: true };
    }) as never);
    renderPage();
    await screen.findByRole("table", { name: "Entries" });
    expect(open.size).toBe(1);
    openTab("Teams");
    fireEvent.click(within(await screen.findByRole("table", { name: "Team totals" })).getByRole("button", { name: "103C" }));
    const dialog = await screen.findByRole("alertdialog");
    await within(dialog).findByRole("heading", { name: "103C Torque Squad", level: 2 });
    expect(open.size).toBe(1);
  });

  it("filters narrow the list by team, level, type and session", async () => {
    renderPage();
    await waitFor(() => expect(within(entriesTable()).getAllByRole("row")).toHaveLength(4));
    fireEvent.change(screen.getByRole("searchbox", { name: "Team" }), { target: { value: "202" } });
    expect(within(entriesTable()).getAllByRole("row")).toHaveLength(2);
    fireEvent.change(screen.getByRole("searchbox", { name: "Team" }), { target: { value: "" } });
    fireEvent.change(screen.getByLabelText("Level"), { target: { value: "major" } });
    expect(within(entriesTable()).getAllByRole("row")).toHaveLength(2);
    fireEvent.change(screen.getByLabelText("Level"), { target: { value: "" } });
    fireEvent.change(screen.getByLabelText("Session"), { target: { value: "5" } });
    expect(within(entriesTable()).getAllByRole("row")).toHaveLength(2);
    fireEvent.change(screen.getByLabelText("Session"), { target: { value: "" } });
    fireEvent.change(screen.getByLabelText("Type"), { target: { value: "10" } });
    expect(within(entriesTable()).getAllByRole("row")).toHaveLength(2);
  });

  it("archiving a type moves it to Archived", async () => {
    renderPage();
    await screen.findByRole("tab", { name: "Types" });
    openTab("Types");
    const typesTable = await screen.findByRole("table", { name: "Violation types" });
    const row = within(typesTable).getByText("Holding").closest("tr")!;
    fireEvent.click(within(row).getByRole("button", { name: "Archive" }));
    await waitFor(() => expect(screen.getByRole("heading", { name: "Archived" })).toBeInTheDocument());
    expect(vi.mocked(apiRequest)).toHaveBeenCalledWith("/api/violation-types/11", { method: "PATCH", body: { archived: true } });
    const archived = screen.getByRole("table", { name: "Archived types" });
    expect(within(archived).getByText("Holding")).toBeInTheDocument();
    expect(within(screen.getByRole("table", { name: "Violation types" })).queryByText("Holding")).toBeNull();
  });

  it("shows the server's detail when a rename is a duplicate", async () => {
    renderPage();
    await screen.findByRole("tab", { name: "Types" });
    openTab("Types");
    const typesTable = await screen.findByRole("table", { name: "Violation types" });
    const row = within(typesTable).getByText("Crossing the line").closest("tr")!;
    fireEvent.click(within(row).getByRole("button", { name: "Rename" }));
    const editRow = within(screen.getByRole("table", { name: "Violation types" })).getByLabelText("Label").closest("tr")!;
    fireEvent.change(within(editRow).getByLabelText("Label"), { target: { value: "Holding" } });
    fireEvent.click(within(editRow).getByRole("button", { name: "Save" }));
    expect(await screen.findByText("That label is already in use.")).toBeInTheDocument();
  });

  it("delete asks first, then calls the API", async () => {
    renderPage();
    await waitFor(() => expect(within(entriesTable()).getAllByRole("row")).toHaveLength(4));
    const row = within(entriesTable()).getAllByRole("row")[1];
    rowAction(row, "Delete");
    expect(vi.mocked(apiRequest).mock.calls.some(([, o]) => (o as { method?: string } | undefined)?.method === "DELETE")).toBe(false);
    const dialog = screen.getByRole("alertdialog");
    fireEvent.click(within(dialog).getByRole("button", { name: "Yes, delete" }));
    await waitFor(() => expect(vi.mocked(apiRequest)).toHaveBeenCalledWith("/api/violations/3", { method: "DELETE" }));
    await waitFor(() => expect(within(entriesTable()).getAllByRole("row")).toHaveLength(3));
  });

  it("edits an entry's note", async () => {
    renderPage();
    await waitFor(() => expect(within(entriesTable()).getAllByRole("row")).toHaveLength(4));
    const row = within(entriesTable()).getAllByRole("row")[2];
    rowAction(row, "Edit");
    const editRow = within(entriesTable()).getAllByRole("row")[2];
    expect(editRow).toHaveTextContent("202B");
    fireEvent.change(within(editRow).getByLabelText("Note"), { target: { value: "New note" } });
    fireEvent.click(within(editRow).getByRole("button", { name: "Save" }));
    await waitFor(() =>
      expect(vi.mocked(apiRequest)).toHaveBeenCalledWith("/api/violations/2", {
        method: "PATCH",
        body: { level: "major", type_id: 11, note: "New note" },
      })
    );
  });
});

describe("Violations page team notes", () => {
  const notesList = () => screen.getByRole("list", { name: "Team notes" });
  beforeEach(async () => {
    renderPage();
    openTab(await screen.findByRole("tab", { name: "Teams" }).then(() => "Teams"));
  });

  it("edits a note's text", async () => {
    await screen.findByText("Arm is loose");
    const item = within(notesList()).getByText("Arm is loose").closest("li")!;
    fireEvent.click(within(item).getByRole("button", { name: "Edit" }));
    const input = within(notesList()).getByLabelText("Note");
    fireEvent.change(input, { target: { value: "Arm fixed" } });
    fireEvent.click(within(notesList()).getByRole("button", { name: "Save" }));
    await waitFor(() =>
      expect(vi.mocked(apiRequest)).toHaveBeenCalledWith("/api/team-notes/7", { method: "PATCH", body: { text: "Arm fixed" } })
    );
    expect(await within(notesList()).findByText("Arm fixed")).toBeInTheDocument();
  });

  it("deletes a note after confirming", async () => {
    await screen.findByText("Arm is loose");
    const item = within(notesList()).getByText("Arm is loose").closest("li")!;
    fireEvent.click(within(item).getByRole("button", { name: "Delete" }));
    const dialog = screen.getByRole("alertdialog");
    expect(dialog).toHaveTextContent("Delete note");
    fireEvent.click(within(dialog).getByRole("button", { name: "Yes, delete" }));
    await waitFor(() => expect(vi.mocked(apiRequest)).toHaveBeenCalledWith("/api/team-notes/7", { method: "DELETE" }));
    expect(await screen.findByText("No notes.")).toBeInTheDocument();
  });
});

describe("Violations page strings", () => {
  it("en and zh have the same violations keys", () => {
    const keys = (o: unknown, p = ""): string[] =>
      typeof o === "object" && o !== null ? Object.entries(o).flatMap(([k, v]) => keys(v, `${p}${k}.`)) : [p];
    const norm = (o: unknown) => keys((o as { violations: unknown }).violations).sort();
    expect(norm(zhAdmin)).toEqual(norm(enAdmin));
  });
});
