import { beforeEach, describe, expect, it, vi } from "vitest";
import { render, screen, fireEvent, waitFor } from "@testing-library/react";
import { I18nextProvider } from "react-i18next";
import { MemoryRouter, useLocation } from "react-router-dom";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { initI18n } from "@tournament-admin/shared";
import enAdmin from "../../src/i18n/en/admin.json";
import { AppShell } from "../../src/components/AppShell";
import { CommandPalette } from "../../src/palette/CommandPalette";

vi.mock("@tournament-admin/shared", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@tournament-admin/shared")>();
  return { ...actual, apiRequest: vi.fn(), useAuth: vi.fn(), useRealtimeChannel: vi.fn() };
});
import { apiRequest, useAuth } from "@tournament-admin/shared";

function stubApi() {
  vi.mocked(apiRequest).mockImplementation(async (path: string) => {
    if (path === "/api/event") return { id: 1, name: "E", active_session_id: 1, game_plugin_name: "demo", game_plugin_locked: false } as never;
    if (path === "/api/sessions") return [{ id: 1, label: "Saturday", session_date: null, timezone: null }] as never;
    if (path === "/api/teams") return [{ id: 1, number: "11A", name: "Alpha", division_id: null }] as never;
    if (path.startsWith("/api/matches")) return [{ id: 5, label: "Q1", field_id: null, session_id: 1 }] as never;
    if (path === "/api/skills/settings") return { enabled: false } as never;
    if (path === "/api/event/inspection") return { mode: "off" } as never;
    return [] as never;
  });
}

function Where() {
  const location = useLocation();
  return <output data-testid="where">{location.pathname + location.search}</output>;
}

function renderPalette(children = <CommandPalette />, path = "/events/setup") {
  const i18n = initI18n({ en: { translation: enAdmin } });
  return render(
    <QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}>
      <I18nextProvider i18n={i18n}>
        <MemoryRouter initialEntries={[path]}>
          {children}
          <Where />
        </MemoryRouter>
      </I18nextProvider>
    </QueryClientProvider>
  );
}

beforeEach(() => {
  vi.mocked(apiRequest).mockReset();
  stubApi();
});

describe("CommandPalette", () => {
  it("ctrl+k opens and esc closes restoring focus", async () => {
    renderPalette();
    const opener = screen.getByRole("button", { name: /Search/ });
    opener.focus();
    fireEvent.keyDown(window, { key: "k", ctrlKey: true });
    const input = await screen.findByRole("combobox");
    expect(input).toHaveFocus();
    fireEvent.keyDown(input, { key: "Escape" });
    // The native dialog's cancel event is what Escape fires in a browser.
    fireEvent(screen.getByRole("alertdialog", { hidden: true }), new Event("cancel", { cancelable: true }));
    await waitFor(() => expect(screen.queryByRole("combobox")).toBeNull());
    expect(opener).toHaveFocus();
  });

  it("cmd+k opens", async () => {
    renderPalette();
    fireEvent.keyDown(window, { key: "k", metaKey: true });
    expect(await screen.findByRole("combobox")).toBeInTheDocument();
  });

  it("arrow keys and enter navigate", async () => {
    renderPalette();
    fireEvent.keyDown(window, { key: "k", ctrlKey: true });
    const input = await screen.findByRole("combobox");
    fireEvent.change(input, { target: { value: "alpha" } });
    expect(await screen.findByRole("option", { name: /11A Alpha/ })).toBeInTheDocument();
    fireEvent.change(input, { target: { value: "s" } });
    const before = input.getAttribute("aria-activedescendant");
    fireEvent.keyDown(input, { key: "ArrowDown" });
    expect(input.getAttribute("aria-activedescendant")).not.toBe(before);
    fireEvent.change(input, { target: { value: "alpha" } });
    fireEvent.keyDown(input, { key: "Enter" });
    await waitFor(() => expect(screen.getByTestId("where")).toHaveTextContent("/sessions/1/matches?team=11A"));
    expect(screen.queryByRole("combobox")).toBeNull();
  });

  it("not mounted for judge role", () => {
    vi.mocked(useAuth).mockReturnValue({ role: "judge", isAuthenticated: true, login: vi.fn(), logout: vi.fn() });
    renderPalette(<AppShell />);
    expect(screen.queryByRole("button", { name: /Search/ })).toBeNull();
  });

  it("typing s in the palette on Match Control types and does not navigate", async () => {
    renderPalette(<CommandPalette />, "/match-control");
    fireEvent.keyDown(window, { key: "k", ctrlKey: true });
    const input = await screen.findByRole("combobox");
    fireEvent.keyDown(input, { key: "s" });
    fireEvent.change(input, { target: { value: "s" } });
    expect(input).toHaveValue("s");
    expect(screen.getByTestId("where")).toHaveTextContent("/match-control");
  });

  it("shows the field name on match rows even when fields resolve after matches and teams", async () => {
    let releaseFields: (value: unknown) => void = () => {};
    const fieldsPending = new Promise((resolve) => {
      releaseFields = resolve;
    });
    const base = vi.mocked(apiRequest).getMockImplementation()!;
    vi.mocked(apiRequest).mockImplementation((async (path: string) => {
      if (path.startsWith("/api/matches")) return [{ id: 5, label: "Q1", field_id: 2, session_id: 1 }];
      if (path.startsWith("/api/fields")) return fieldsPending;
      return base(path);
    }) as never);
    renderPalette();
    fireEvent.keyDown(window, { key: "k", ctrlKey: true });
    const input = await screen.findByRole("combobox");
    fireEvent.change(input, { target: { value: "Q1" } });
    expect(await screen.findByRole("option", { name: /Q1/ })).toBeInTheDocument();
    releaseFields([{ id: 2, field_set_id: 1, name: "Field 2" }]);
    expect(await screen.findByRole("option", { name: /Q1.*Field 2/ })).toBeInTheDocument();
    fireEvent.change(input, { target: { value: "Field 2" } });
    expect(await screen.findByRole("option", { name: /Q1.*Field 2/ })).toBeInTheDocument();
  });
});
