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
      ] as never;
    }
    if (path === "/api/sessions") return [{ id: 4, label: "Saturday" }, { id: 5, label: "Sunday" }] as never;
    if (path === "/api/violation-types?include_archived=true") return types as never;
    if (path.startsWith("/api/violation-types/") && method === "PATCH") {
      const id = Number(path.split("/").pop());
      const body = options?.body as { archived?: boolean; label?: string };
      if (body.label === "Holding") throw new ApiError(409, "That label is already in use.");
      types = types.map((row) => (row.id === id ? { ...row, ...(body.archived !== undefined ? { archived: body.archived } : {}) } : row));
      return types.find((row) => row.id === id) as never;
    }
    if (path.startsWith("/api/violations/summary")) return [{ team_id: 1, yellow_cards: 0, majors: 0, minors: 2, current_minors: 2 }] as never;
    if (path.startsWith("/api/violations/") && method === "DELETE") {
      const id = Number(path.split("/").pop());
      entries = entries.filter((row) => row.id !== id);
      return undefined as never;
    }
    if (path.startsWith("/api/violations")) return entries as never;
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
    entry(1, {}),
    entry(2, { team_id: 2, level: "major", type_id: 11, type_label: "Holding", note: "Held a robot" }),
    entry(3, { level: "minor", type_id: 11, type_label: "Holding", session_id: 5 }),
  ];
  notes = { 1: [{ id: 7, team_id: 1, match_id: null, text: "Arm is loose", recorded_by: "Referee Tablet", recorded_at: "2026-12-22T09:00:00Z", updated_at: "2026-12-22T09:00:00Z", can_edit: true }] };
  stub();
});

const entriesTable = () => screen.getByRole("table", { name: "Entries" });

describe("Violations page", () => {
  it("lists entries newest first with team notes", async () => {
    renderPage();
    await waitFor(() => expect(within(entriesTable()).getAllByRole("row")).toHaveLength(4));
    const rows = within(entriesTable()).getAllByRole("row");
    expect(rows[1]).toHaveTextContent("Holding");
    expect(rows[1]).toHaveTextContent("101A");
    expect(screen.getByText("Arm is loose")).toBeInTheDocument();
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
    fireEvent.click(within(row).getByRole("button", { name: "Delete" }));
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
    fireEvent.click(within(row).getByRole("button", { name: "Edit" }));
    const editRow = within(entriesTable()).getAllByRole("row")[2];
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

  it("edits a note's text", async () => {
    renderPage();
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
    renderPage();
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
