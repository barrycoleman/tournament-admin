import { beforeEach, describe, expect, it, vi } from "vitest";
import { act, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { I18nextProvider } from "react-i18next";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { createMemoryRouter, RouterProvider, Outlet } from "react-router-dom";
import { initI18n } from "@tournament-admin/shared";
import enAdmin from "../../src/i18n/en/admin.json";
import { SessionCheckinRoute } from "../../src/routes/SessionCheckinRoute";
import type { SessionRead } from "../../src/types";

vi.mock("@tournament-admin/shared", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@tournament-admin/shared")>();
  return { ...actual, apiRequest: vi.fn() };
});

import { apiRequest } from "@tournament-admin/shared";

const SESSION: SessionRead = {
  id: 1,
  event_id: 1,
  label: "Saturday",
  session_date: null,
  timezone: null,
  has_scored_matches: false,
  qualification_finalized_at: null,
  qualification_drops: null,
};

function TestLayout() {
  return <Outlet context={{ session: SESSION }} />;
}

function renderRoute(queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } })) {
  const i18n = initI18n({ en: { translation: enAdmin } });
  const router = createMemoryRouter([
    {
      path: "/",
      element: <TestLayout />,
      children: [{ index: true, element: <SessionCheckinRoute /> }],
    },
  ]);
  return render(
    <QueryClientProvider client={queryClient}>
      <I18nextProvider i18n={i18n}>
        <RouterProvider router={router} />
      </I18nextProvider>
    </QueryClientProvider>
  );
}

describe("SessionCheckinRoute", () => {
  it("shows a team with no participation row as unchecked", async () => {
    vi.mocked(apiRequest).mockImplementation(async (path: string) => {
      if (path === "/api/teams") {
        return [{ id: 1, number: "1234A", name: "Robo Raiders", division_id: null }] as never;
      }
      if (path === "/api/divisions") return [] as never;
      if (path === "/api/sessions/1/participants") return [] as never;
      throw new Error(`unexpected request: ${path}`);
    });
    renderRoute();

    const checkbox = await screen.findByLabelText("Toggle check-in for Robo Raiders");
    expect(checkbox).not.toBeChecked();
  });

  it("shows a checked-in team as checked, and toggling posts the new state", async () => {
    let postBody: unknown = null;
    vi.mocked(apiRequest).mockImplementation(async (path: string, options?: unknown) => {
      if (path === "/api/teams") {
        return [{ id: 1, number: "1234A", name: "Robo Raiders", division_id: null }] as never;
      }
      if (path === "/api/divisions") return [] as never;
      if (path === "/api/sessions/1/participants" && !options) {
        return [{ id: 1, session_id: 1, team_id: 1, checked_in: true }] as never;
      }
      if (path === "/api/sessions/1/participants" && (options as { method?: string })?.method === "POST") {
        postBody = (options as { body: unknown }).body;
        return { id: 1, session_id: 1, team_id: 1, checked_in: false } as never;
      }
      throw new Error(`unexpected request: ${path}`);
    });
    renderRoute();

    const checkbox = await screen.findByLabelText("Toggle check-in for Robo Raiders");
    expect(checkbox).toBeChecked();

    fireEvent.click(checkbox);
    await waitFor(() => expect(postBody).toEqual({ team_id: 1, checked_in: false }));
  });

  it("only shows the Division column when the event has more than one division", async () => {
    vi.mocked(apiRequest).mockImplementation(async (path: string) => {
      if (path === "/api/teams") return [] as never;
      if (path === "/api/divisions") return [{ id: 1, event_id: 1, name: "Division 1", target_team_count: null }] as never;
      if (path === "/api/sessions/1/participants") return [] as never;
      throw new Error(`unexpected request: ${path}`);
    });
    renderRoute();

    await screen.findByText("Number");
    expect(screen.queryByText("Division")).not.toBeInTheDocument();
  });

  it("narrows visible rows when filtering by number or name", async () => {
    vi.mocked(apiRequest).mockImplementation(async (path: string) => {
      if (path === "/api/teams") {
        return [
          { id: 1, number: "1234A", name: "Robo Raiders", division_id: null },
          { id: 2, number: "5678B", name: "Circuit Breakers", division_id: null },
        ] as never;
      }
      if (path === "/api/divisions") return [] as never;
      if (path === "/api/sessions/1/participants") return [] as never;
      throw new Error(`unexpected request: ${path}`);
    });
    renderRoute();

    await screen.findByText("1234A");
    expect(screen.getByText("5678B")).toBeInTheDocument();

    fireEvent.change(screen.getByPlaceholderText("Filter by number or name"), {
      target: { value: "5678B" },
    });

    expect(screen.queryByText("1234A")).not.toBeInTheDocument();
    expect(screen.getByText("5678B")).toBeInTheDocument();
  });

  it("checking in all visible posts only for teams matching the active filter", async () => {
    const postedTeamIds: number[] = [];
    vi.mocked(apiRequest).mockImplementation(async (path: string, options?: unknown) => {
      if (path === "/api/teams") {
        return [
          { id: 1, number: "1234A", name: "Robo Raiders", division_id: null },
          { id: 2, number: "5678B", name: "Circuit Breakers", division_id: null },
        ] as never;
      }
      if (path === "/api/divisions") return [] as never;
      if (path === "/api/sessions/1/participants" && !options) return [] as never;
      if (
        path === "/api/sessions/1/participants" &&
        (options as { method?: string })?.method === "POST"
      ) {
        const body = (options as { body: { team_id: number; checked_in: boolean } }).body;
        postedTeamIds.push(body.team_id);
        return {
          id: body.team_id,
          session_id: 1,
          team_id: body.team_id,
          checked_in: body.checked_in,
        } as never;
      }
      throw new Error(`unexpected request: ${path}`);
    });
    renderRoute();

    await screen.findByText("1234A");
    fireEvent.change(screen.getByPlaceholderText("Filter by number or name"), {
      target: { value: "5678B" },
    });
    await waitFor(() => expect(screen.queryByText("1234A")).not.toBeInTheDocument());

    fireEvent.click(screen.getByRole("button", { name: "Check in all visible" }));

    await waitFor(() => expect(postedTeamIds).toEqual([2]));
    expect(postedTeamIds).not.toContain(1);
  });
});

describe("SessionCheckinRoute — progress and next step", () => {
  const FORMAT = {
    round_types: ["qualification"],
    teams_per_alliance: 2,
    alliance_count: 2,
    match_duration_seconds: 120,
    default_cycle_time_seconds: null,
  };
  const team = (id: number, divisionId: number | null) => ({
    id,
    number: `${id}00`,
    name: `Team ${id}`,
    division_id: divisionId,
  });

  function stub(teams: ReturnType<typeof team>[], checkedIds: number[], divisions: unknown[] = []) {
    vi.mocked(apiRequest).mockImplementation(async (path: string) => {
      if (path === "/api/teams") return teams as never;
      if (path === "/api/divisions") return divisions as never;
      if (path === "/api/event") return { id: 1, name: "E", active_session_id: 1, game_plugin_name: "demo" } as never;
      if (path === "/api/event/match-format") return FORMAT as never;
      if (path === "/api/sessions/1/participants") {
        return checkedIds.map((id) => ({ id, session_id: 1, team_id: id, checked_in: true })) as never;
      }
      throw new Error(`unexpected request: ${path}`);
    });
  }

  beforeEach(() => {
    vi.mocked(apiRequest).mockReset();
  });

  /** Renders, then waits until the match format has loaded and rendered, so an absent link is really absent. */
  async function renderSettled() {
    const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    renderRoute(queryClient);
    await waitFor(() => expect(queryClient.getQueryData(["matchFormat"])).toBeDefined());
    await act(async () => {
      await new Promise((resolve) => setTimeout(resolve, 0));
    });
  }

  it("shows how many teams are checked in", async () => {
    stub([team(1, null), team(2, null), team(3, null)], [1, 3]);
    await renderSettled();
    expect(await screen.findByText("2 of 3 checked in")).toBeInTheDocument();
    expect(screen.queryByRole("link", { name: "plan matches" })).not.toBeInTheDocument();
  });

  it("offers to plan matches once enough teams fill a match", async () => {
    stub([1, 2, 3, 4, 5].map((id) => team(id, null)), [1, 2, 3, 4]);
    renderRoute();
    expect(await screen.findByText("4 of 5 checked in")).toBeInTheDocument();
    const link = await screen.findByRole("link", { name: "plan matches" });
    expect(link).toHaveAttribute("href", "/sessions/1/schedule");
    expect(link.closest(".next-step")).toHaveTextContent("Next: plan matches");
  });

  it("waits until every division can fill a match", async () => {
    const divisions = [
      { id: 1, event_id: 1, name: "Red", target_team_count: null },
      { id: 2, event_id: 1, name: "Blue", target_team_count: null },
    ];
    const teams = [1, 2, 3, 4].map((id) => team(id, 1)).concat([5, 6, 7].map((id) => team(id, 2)));
    stub(teams, [1, 2, 3, 4, 5, 6, 7], divisions);
    await renderSettled();
    expect(await screen.findByText("7 of 7 checked in")).toBeInTheDocument();
    expect(screen.queryByRole("link", { name: "plan matches" })).not.toBeInTheDocument();
  });

  it("ignores a division with no teams at all", async () => {
    const divisions = [
      { id: 1, event_id: 1, name: "Red", target_team_count: null },
      { id: 2, event_id: 1, name: "Empty", target_team_count: null },
    ];
    stub([1, 2, 3, 4].map((id) => team(id, 1)), [1, 2, 3, 4], divisions);
    renderRoute();
    expect(await screen.findByRole("link", { name: "plan matches" })).toHaveAttribute("href", "/sessions/1/schedule");
  });
});

describe("SessionCheckinRoute — inspection", () => {
  const TEAMS = [
    { id: 1, number: "1234A", name: "Robo Raiders", division_id: null },
    { id: 2, number: "5678B", name: "Circuit Breakers", division_id: null },
    { id: 3, number: "9012C", name: "Gear Heads", division_id: null },
  ];
  let posts: { path: string; body: unknown }[];

  function stub(enabled: boolean) {
    posts = [];
    vi.mocked(apiRequest).mockImplementation(async (path: string, options?: unknown) => {
      const method = (options as { method?: string } | undefined)?.method ?? "GET";
      if (method === "POST") {
        posts.push({ path, body: (options as { body?: unknown }).body });
        return {} as never;
      }
      if (path === "/api/teams") return TEAMS as never;
      if (path === "/api/divisions") return [] as never;
      if (path === "/api/sessions/1/participants") {
        return [1, 2].map((id) => ({ id, session_id: 1, team_id: id, checked_in: true })) as never;
      }
      if (path === "/api/sessions/1/inspections") {
        return {
          enabled,
          item_count: enabled ? 6 : 0,
          teams: enabled
            ? [
                { team_id: 1, status: "passed", checked_count: 6, updated_at: null, updated_by: null },
                { team_id: 2, status: "field_fail", checked_count: 6, updated_at: null, updated_by: null },
              ]
            : [],
          totals: { checked_in: 2, passed: 1, partial: 0, not_started: 0, field_fail: 1 },
        } as never;
      }
      if (path === "/api/sessions/1/inspections/2") {
        return {
          team_id: 2, status: "field_fail", checked_keys: [], notes: "", updated_at: null, updated_by: null,
          history: [{ action: "field_fail", status_after: "field_fail", actor: "Referee Tablet", reason: "Loose wheel", at: "2026-12-04T11:02:00Z" }],
        } as never;
      }
      throw new Error(`unexpected request: ${path}`);
    });
  }

  beforeEach(() => {
    vi.mocked(apiRequest).mockReset();
  });

  it("has no Inspection column while inspection is off", async () => {
    stub(false);
    renderRoute();
    await screen.findByText("1234A");
    await act(async () => {
      await new Promise((resolve) => setTimeout(resolve, 0));
    });
    expect(screen.queryByRole("columnheader", { name: "Inspection" })).not.toBeInTheDocument();
    expect(screen.queryByRole("button", { name: /Inspection actions/ })).not.toBeInTheDocument();
  });

  it("shows each checked-in team's status, and nothing for a team that isn't checked in", async () => {
    stub(true);
    renderRoute();
    expect(await screen.findByRole("columnheader", { name: "Inspection" })).toBeInTheDocument();
    const raiders = screen.getByRole("row", { name: /1234A/ });
    expect(within(raiders).getByText("Passed")).toBeInTheDocument();
    expect(within(screen.getByRole("row", { name: /5678B/ })).getByText("Field fail")).toBeInTheDocument();
    const gearHeads = screen.getByRole("row", { name: /9012C/ });
    expect(within(gearHeads).queryByRole("button", { name: /Inspection actions/ })).not.toBeInTheDocument();
  });

  it("offers Inspect, Field fail and History for a passed team, and marks a field fail with a reason", async () => {
    stub(true);
    renderRoute();
    const menuButton = await screen.findByRole("button", { name: "Inspection actions for Robo Raiders" });
    expect(menuButton).toHaveAttribute("aria-expanded", "false");
    fireEvent.click(menuButton);
    expect(screen.getByRole("button", { name: "Inspection actions for Robo Raiders" })).toHaveAttribute("aria-expanded", "true");
    expect(screen.getByRole("button", { name: "Inspection actions for Circuit Breakers" })).toHaveAttribute("aria-expanded", "false");
    const menu = screen.getByRole("menu");
    expect(within(menu).getAllByRole("menuitem").map((item) => item.textContent)).toEqual(["Inspect", "Field fail", "History"]);
    expect(within(menu).getByRole("menuitem", { name: "Inspect" })).toHaveAttribute("href", "/sessions/1/inspection?team=1");

    fireEvent.click(within(menu).getByRole("menuitem", { name: "Field fail" }));
    const dialog = await screen.findByRole("alertdialog", { name: "Field fail: 1234A" });
    fireEvent.change(within(dialog).getByLabelText("Reason"), { target: { value: "Arm over the size limit" } });
    fireEvent.click(within(dialog).getByRole("button", { name: "Mark field fail" }));
    await waitFor(() =>
      expect(posts).toEqual([{ path: "/api/sessions/1/inspections/1/field-fail", body: { reason: "Arm over the size limit" } }])
    );
    await waitFor(() => expect(screen.queryByRole("alertdialog")).not.toBeInTheDocument());
  });

  it("clears a field fail and shows the history for a field-failed team", async () => {
    stub(true);
    renderRoute();
    fireEvent.click(await screen.findByRole("button", { name: "Inspection actions for Circuit Breakers" }));
    expect(within(screen.getByRole("menu")).getAllByRole("menuitem").map((item) => item.textContent)).toEqual([
      "Inspect",
      "Clear field fail",
      "History",
    ]);
    fireEvent.click(screen.getByRole("menuitem", { name: "Clear field fail" }));
    await waitFor(() => expect(posts).toEqual([{ path: "/api/sessions/1/inspections/2/clear-field-fail", body: undefined }]));

    fireEvent.click(screen.getByRole("button", { name: "Inspection actions for Circuit Breakers" }));
    fireEvent.click(screen.getByRole("menuitem", { name: "History" }));
    const history = await screen.findByRole("alertdialog", { name: "Inspection history: 5678B Circuit Breakers" });
    expect(await within(history).findByText("Loose wheel")).toBeInTheDocument();
  });
});
