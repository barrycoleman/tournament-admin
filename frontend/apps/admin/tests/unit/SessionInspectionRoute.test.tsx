import { beforeEach, describe, expect, it, vi } from "vitest";
import { act, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { I18nextProvider } from "react-i18next";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { MemoryRouter, Outlet, Route, Routes, useLocation } from "react-router-dom";
import { ApiError, initI18n } from "@tournament-admin/shared";
import enAdmin from "../../src/i18n/en/admin.json";
import { SessionInspectionRoute } from "../../src/routes/SessionInspectionRoute";
import type { SessionRead } from "../../src/types";

vi.mock("@tournament-admin/shared", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@tournament-admin/shared")>();
  return { ...actual, apiRequest: vi.fn(), useRealtimeChannel: vi.fn() };
});

import { apiRequest } from "@tournament-admin/shared";

const SESSION: SessionRead = {
  id: 1,
  event_id: 1,
  label: "Saturday",
  session_date: null,
  timezone: "UTC",
  has_scored_matches: false,
  qualification_finalized_at: null,
  qualification_drops: null,
};

const ITEMS = [
  { key: "size", text: "Fits the sizing box" },
  { key: "weight", text: "Under the weight limit" },
];

const TEAMS = [
  { id: 1, number: "11A", name: "Alpha", division_id: null },
  { id: 2, number: "22B", name: "Bravo", division_id: null },
  { id: 3, number: "33C", name: "Charlie", division_id: null },
];

let mode: "game" | "custom" | "off";
let saveError: Error | null;
let saves: unknown[];

function stub() {
  vi.mocked(apiRequest).mockImplementation(async (path: string, options?: { method?: string; body?: unknown }) => {
    const method = options?.method ?? "GET";
    if (method === "GET" && path === "/api/event/inspection") {
      return { mode, game_items: ITEMS, items: mode === "off" ? [] : ITEMS } as never;
    }
    if (method === "GET" && path === "/api/teams") return TEAMS as never;
    if (method === "GET" && path === "/api/sessions/1/inspections") {
      return {
        enabled: mode !== "off",
        item_count: 2,
        // Charlie isn't checked in, so it isn't listed.
        teams: [
          { team_id: 1, status: "passed", checked_count: 2, updated_at: null, updated_by: null },
          { team_id: 2, status: "partial", checked_count: 1, updated_at: "2026-12-04T09:10:00Z", updated_by: "Inspector 1" },
        ],
        totals: { checked_in: 2, passed: 1, partial: 1, not_started: 0, field_fail: 0 },
      } as never;
    }
    if (method === "GET" && path === "/api/sessions/1/inspections/2") {
      return {
        team_id: 2,
        status: "partial",
        checked_keys: ["size"],
        notes: "Arm too long",
        updated_at: "2026-12-04T09:10:00Z",
        updated_by: "Inspector 1",
        history: [],
      } as never;
    }
    if (method === "PUT" && path === "/api/sessions/1/inspections/2") {
      saves.push(options?.body);
      if (saveError) throw saveError;
      return {
        team_id: 2,
        status: "passed",
        checked_keys: ["size", "weight"],
        notes: "Arm too long",
        updated_at: "2026-12-04T09:20:00Z",
        updated_by: "Admin",
        history: [],
      } as never;
    }
    throw new Error(`unexpected request: ${method} ${path}`);
  });
}

function TestLayout() {
  return <Outlet context={{ session: SESSION }} />;
}

function LocationProbe() {
  const location = useLocation();
  return <output data-testid="search">{location.search}</output>;
}

const search = () => screen.getByTestId("search").textContent;

// A plain MemoryRouter: a data router's search-param navigations build a
// Request whose AbortSignal jsdom's fetch polyfill refuses.
function renderAt(path: string, queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } })) {
  const i18n = initI18n({ en: { translation: enAdmin } });
  render(
    <QueryClientProvider client={queryClient}>
      <I18nextProvider i18n={i18n}>
        <MemoryRouter initialEntries={[path]}>
          <Routes>
            <Route path="/sessions/1" element={<TestLayout />}>
              <Route path="inspection" element={<SessionInspectionRoute />} />
            </Route>
          </Routes>
          <LocationProbe />
        </MemoryRouter>
      </I18nextProvider>
    </QueryClientProvider>
  );
}

beforeEach(() => {
  vi.mocked(apiRequest).mockReset();
  mode = "game";
  saveError = null;
  saves = [];
  stub();
});

describe("SessionInspectionRoute", () => {
  it("lists the checked-in teams with their status, teams still to inspect first", async () => {
    renderAt("/sessions/1/inspection");
    const list = await screen.findByRole("list", { name: "Teams to inspect" });
    const rows = within(list).getAllByRole("button");
    expect(rows.map((row) => row.textContent)).toEqual(["22BBravoPartial", "11AAlphaPassed"]);
    expect(within(list).queryByText("33C")).not.toBeInTheDocument();
  });

  it("opens a team's checklist and saves it as the admin, then goes back to the list", async () => {
    renderAt("/sessions/1/inspection");
    fireEvent.click(await screen.findByRole("button", { name: /22B/ }));
    await waitFor(() => expect(search()).toBe("?team=2"));
    expect(await screen.findByLabelText("Fits the sizing box")).toBeChecked();
    expect(screen.getByLabelText("Under the weight limit")).not.toBeChecked();
    expect(screen.getByText("Last saved by Inspector 1 at 09:10")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Complete" })).toBeDisabled();

    fireEvent.click(screen.getByRole("button", { name: "Check all" }));
    fireEvent.click(screen.getByRole("button", { name: "Complete" }));
    await waitFor(() =>
      expect(saves).toEqual([{ action: "complete", checked_keys: ["size", "weight"], notes: "Arm too long" }])
    );
    expect(await screen.findByRole("list", { name: "Teams to inspect" })).toBeInTheDocument();
    expect(search()).toBe("");
  });

  it("opens a team straight from ?team=", async () => {
    renderAt("/sessions/1/inspection?team=2");
    expect(await screen.findByLabelText("Fits the sizing box")).toBeChecked();
    expect(screen.getByRole("heading", { name: /22B Bravo/ })).toBeInTheDocument();
  });

  it("keeps the checklist and shows the server's message when a save is refused", async () => {
    saveError = new ApiError(409, "This team isn't checked in for this session.");
    renderAt("/sessions/1/inspection?team=2");
    fireEvent.click(await screen.findByRole("button", { name: "Partial" }));
    expect(await screen.findByRole("alert")).toHaveTextContent("This team isn't checked in for this session.");
    expect(screen.getByLabelText("Fits the sizing box")).toBeChecked();
  });

  it("keeps the admin's unsaved ticks when a background refetch fails", async () => {
    // The admin app's queries don't retry, so one failed refetch is an error at once.
    const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    renderAt("/sessions/1/inspection?team=2", queryClient);
    const weight = await screen.findByLabelText("Under the weight limit");
    fireEvent.click(weight);
    expect(weight).toBeChecked();

    const working = vi.mocked(apiRequest).getMockImplementation()!;
    vi.mocked(apiRequest).mockImplementation(async (path, options) => {
      if (!(options as { method?: string } | undefined)?.method) throw new TypeError("Failed to fetch");
      return working(path, options);
    });
    await act(async () => {
      await queryClient.refetchQueries();
    });
    await waitFor(() => expect(queryClient.getQueryState(["inspections", 1])?.status).toBe("error"));
    expect(queryClient.getQueryState(["inspections", 1, 2])?.status).toBe("error");
    expect(queryClient.getQueryState(["teams"])?.status).toBe("error");

    expect(screen.getByLabelText("Under the weight limit")).toBeChecked();
    expect(screen.getByLabelText("Fits the sizing box")).toBeChecked();
    expect(screen.getByText("Couldn't refresh. Showing the last data that loaded.")).toHaveClass("alert-warning");
  });

  it("says inspection is off and links to Event setup", async () => {
    mode = "off";
    stub();
    renderAt("/sessions/1/inspection");
    expect(await screen.findByText("Inspection is turned off for this event.")).toBeInTheDocument();
    expect(screen.getByRole("link", { name: "Event setup" })).toHaveAttribute("href", "/events/setup");
  });
});
