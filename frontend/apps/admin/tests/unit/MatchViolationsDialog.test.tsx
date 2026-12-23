import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { act, cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { I18nextProvider } from "react-i18next";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { initI18n, resetKeptMinors, type LiveMatch } from "@tournament-admin/shared";
import enAdmin from "../../src/i18n/en/admin.json";
import { MatchViolationsDialog } from "../../src/violations/MatchViolationsDialog";

vi.mock("@tournament-admin/shared", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@tournament-admin/shared")>();
  return { ...actual, apiRequest: vi.fn(), useRealtimeChannel: vi.fn() };
});

import { apiRequest, useRealtimeChannel } from "@tournament-admin/shared";

const MATCH: LiveMatch = {
  id: 4, session_id: 2, division_id: null, round_type: "qualification", match_number: 1, label: "Q1", field_id: 1,
  scheduled_time: null, status: "scheduled", phase: "not_started", phase_deadline: null, paused: false,
  remaining_seconds_at_pause: null, ended_early: false, is_finals: false,
  alliances: [
    { id: 1, station: "red", team_ids: [101, 102] },
    { id: 2, station: "blue", team_ids: [103, 104] },
  ],
};

const empty = (teamId: number) => ({ team_id: teamId, minors: [], majors: [], yellow_cards: 0, latest_note: null, note_count: 0 });
const minor = (id: number) => ({
  id, team_id: 103, level: "minor", type_id: 10, type_label: "Crossing the line", match_id: 4, session_id: 2,
  note: null, recorded_by: "Admin", recorded_at: `2026-12-23T10:0${id}:00Z`, can_edit: true,
});

let recordEscalates = false;

function stub() {
  vi.mocked(apiRequest).mockImplementation(async (path: string, options?: { method?: string }) => {
    const method = options?.method ?? "GET";
    if (path === "/api/teams") {
      return [101, 102, 103, 104].map((id) => ({ id, number: `${id}${"ABCD"[id - 101]}`, name: `Team ${id}`, division_id: null })) as never;
    }
    if (path === "/api/matches/4/violations-summary") {
      return {
        match_id: 4,
        teams: [
          { alliance_id: 1, team_id: 101, summary: empty(101) },
          { alliance_id: 1, team_id: 102, summary: empty(102) },
          {
            alliance_id: 2,
            team_id: 103,
            summary: { ...empty(103), minors: [{ type_id: 10, label: "Crossing the line", count: 2, total: 2, threshold: 3 }] },
          },
          { alliance_id: 2, team_id: 104, summary: empty(104) },
        ],
      } as never;
    }
    if (path === "/api/fields?session_id=2") return [{ id: 1, name: "Field 1" }] as never;
    if (path === "/api/matches?session_id=2") return [MATCH] as never;
    if (path === "/api/sessions/2/inspections") return { enabled: false, item_count: 0, teams: [], totals: {} } as never;
    if (path === "/api/violation-types") {
      return [{ id: 10, label: "Crossing the line", threshold: 3, source: "game", archived: false, use_count: 2 }] as never;
    }
    if (path === "/api/violations?team_id=103") return [minor(1), minor(2)] as never;
    if (path.startsWith("/api/violations?team_id=")) return [] as never;
    if (/^\/api\/teams\/\d+\/notes$/.test(path)) return [] as never;
    if (path === "/api/violations" && method === "POST") {
      return {
        violation: minor(3),
        escalation: recordEscalates ? { type_id: 10, type_label: "Crossing the line", count: 3, threshold: 3 } : null,
      } as never;
    }
    throw new Error(`unexpected ${method} ${path}`);
  });
}

function renderDialog(onClose = vi.fn()) {
  const i18n = initI18n({ en: { translation: enAdmin } });
  const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  render(
    <QueryClientProvider client={queryClient}>
      <I18nextProvider i18n={i18n}>
        <MatchViolationsDialog match={MATCH} onClose={onClose} />
      </I18nextProvider>
    </QueryClientProvider>
  );
  return onClose;
}

/** The browser's Esc on the admin's modal: a cancel event on its <dialog>. */
function pressEscape() {
  const dialog = document.querySelector("dialog.dialog") as HTMLDialogElement;
  act(() => {
    dialog.dispatchEvent(new Event("cancel", { cancelable: true }));
  });
}

async function openTeam(number: string) {
  fireEvent.click(await screen.findByRole("button", { name: new RegExp(`^${number} `) }));
  return screen.findByRole("button", { name: /^Crossing the line \d of 3$/ });
}

beforeEach(() => {
  resetKeptMinors();
  recordEscalates = false;
  vi.mocked(apiRequest).mockReset();
  vi.mocked(useRealtimeChannel).mockReturnValue({ connected: true } as never);
  stub();
});
afterEach(async () => {
  await act(async () => {});
  cleanup();
});

describe("MatchViolationsDialog", () => {
  it("shows the match's teams in the shared workspace with record rights", async () => {
    renderDialog();
    expect(await screen.findByRole("heading", { name: "Q1 · Field 1" })).toBeInTheDocument();
    expect(screen.getByRole("heading", { name: "Red" })).toBeInTheDocument();
    const pad = await openTeam("103C");
    expect(pad).toHaveAccessibleName("Crossing the line 2 of 3");
    expect(screen.getByRole("button", { name: "Major…" })).toBeInTheDocument();
  });

  it("Esc closes an open form first, then the dialog", async () => {
    const onClose = renderDialog();
    await openTeam("103C");
    fireEvent.click(screen.getByRole("button", { name: "Note" }));
    expect(screen.getByLabelText("Note")).toBeInTheDocument();
    pressEscape();
    expect(screen.queryByLabelText("Note")).toBeNull();
    expect(onClose).not.toHaveBeenCalled();
    expect(screen.getByRole("heading", { name: "103C Team 103" })).toHaveFocus();
    pressEscape();
    expect(onClose).toHaveBeenCalledTimes(1);
  });

  it("Esc with an open question asks before leaving", async () => {
    recordEscalates = true;
    const onClose = renderDialog();
    const pad = await openTeam("103C");
    fireEvent.click(pad);
    const bar = document.querySelector(".violations-bar") as HTMLElement;
    await within(bar).findByRole("button", { name: "Make it a major" });
    pressEscape();
    const leave = document.querySelector("dialog.violations-leave") as HTMLElement;
    expect(leave).toHaveTextContent("Crossing the line for 103C is at 3/3. Make it a major?");
    expect(onClose).not.toHaveBeenCalled();
    fireEvent.click(within(leave).getByRole("button", { name: "Keep as minor" }));
    await waitFor(() => expect(onClose).toHaveBeenCalledTimes(1));
  });

  it("Escape keys step back too: the form, then major mode, with focus on the panel heading each time", async () => {
    const onClose = renderDialog();
    await openTeam("103C");
    fireEvent.click(screen.getByRole("button", { name: "Note" }));
    fireEvent.keyDown(screen.getByLabelText("Note"), { key: "Escape" });
    expect(screen.queryByLabelText("Note")).toBeNull();
    const heading = screen.getByRole("heading", { name: "103C Team 103" });
    expect(heading).toHaveFocus();
    fireEvent.click(screen.getByRole("button", { name: "Major…" }));
    heading.focus();
    fireEvent.keyDown(heading, { key: "Escape" });
    expect(screen.getByRole("button", { name: "Major…" })).toBeInTheDocument();
    expect(onClose).not.toHaveBeenCalled();
    fireEvent.keyDown(document.activeElement!, { key: "Escape" });
    expect(onClose).toHaveBeenCalledTimes(1);
  });

  it("if the browser closes the dialog on a step back, it reopens with focus on the panel heading", async () => {
    const onClose = renderDialog();
    await openTeam("103C");
    fireEvent.click(screen.getByRole("button", { name: "Note" }));
    const dialog = document.querySelector("dialog.dialog") as HTMLDialogElement;
    act(() => {
      dialog.dispatchEvent(new Event("cancel", { cancelable: false }));
      dialog.removeAttribute("open");
    });
    // Like a browser, showModal() on reopen focuses the first control (the back button).
    const native = HTMLDialogElement.prototype.showModal;
    const showModal = vi.spyOn(HTMLDialogElement.prototype, "showModal").mockImplementation(function (this: HTMLDialogElement) {
      native.call(this);
      this.querySelector<HTMLElement>("button")?.focus();
    });
    act(() => {
      dialog.dispatchEvent(new Event("close"));
    });
    showModal.mockRestore();
    expect(dialog).toHaveAttribute("open");
    expect(screen.queryByLabelText("Note")).toBeNull();
    expect(screen.getByRole("heading", { name: "103C Team 103" })).toHaveFocus();
    expect(onClose).not.toHaveBeenCalled();
  });

  it("the back button closes the dialog", async () => {
    const onClose = renderDialog();
    fireEvent.click(await screen.findByRole("button", { name: "Close" }));
    expect(onClose).toHaveBeenCalledTimes(1);
  });
});
