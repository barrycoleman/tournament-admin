import { beforeEach, describe, expect, it, vi } from "vitest";
import { fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { I18nextProvider } from "react-i18next";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { initI18n } from "@tournament-admin/shared";
import enAdmin from "../../src/i18n/en/admin.json";
import { FieldFailDialog } from "../../src/inspection/FieldFailDialog";
import { InspectionHistoryDialog } from "../../src/inspection/InspectionHistoryDialog";

vi.mock("@tournament-admin/shared", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@tournament-admin/shared")>();
  return { ...actual, apiRequest: vi.fn() };
});

import { apiRequest } from "@tournament-admin/shared";

function renderWithProviders(node: React.ReactNode) {
  const i18n = initI18n({ en: { translation: enAdmin } });
  const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return render(
    <QueryClientProvider client={queryClient}>
      <I18nextProvider i18n={i18n}>{node}</I18nextProvider>
    </QueryClientProvider>
  );
}

beforeEach(() => {
  vi.mocked(apiRequest).mockReset();
});

describe("InspectionHistoryDialog", () => {
  it("lists the changes newest first with time, action, who and the reason", async () => {
    vi.mocked(apiRequest).mockImplementation(async (path: string) => {
      if (path === "/api/sessions/1/inspections/7") {
        return {
          team_id: 7,
          status: "passed",
          checked_keys: [],
          notes: "",
          updated_at: "2026-12-04T11:20:00Z",
          updated_by: "Admin",
          history: [
            { action: "clear_field_fail", status_after: "passed", actor: "Admin", reason: null, at: "2026-12-04T11:20:00Z" },
            { action: "field_fail", status_after: "field_fail", actor: "Referee Tablet", reason: "Loose wheel", at: "2026-12-04T11:02:00Z" },
            { action: "complete", status_after: "passed", actor: "Inspector 1", reason: null, at: "2026-12-04T09:10:00Z" },
            { action: "partial", status_after: "partial", actor: "Inspector 1", reason: null, at: "2026-12-04T09:00:00Z" },
            { action: "cancel", status_after: "not_started", actor: "Inspector 2", reason: null, at: "2026-12-04T08:50:00Z" },
          ],
        } as never;
      }
      throw new Error(`unexpected request: ${path}`);
    });
    const onClose = vi.fn();
    renderWithProviders(
      <InspectionHistoryDialog sessionId={1} teamId={7} teamLabel="77G Gamma" timeZone="UTC" onClose={onClose} />
    );
    const dialog = await screen.findByRole("alertdialog", { name: "Inspection history: 77G Gamma" });
    await waitFor(() => expect(within(dialog).getAllByRole("row")).toHaveLength(6));
    const rows = within(dialog)
      .getAllByRole("row")
      .slice(1)
      .map((row) => within(row).getAllByRole("cell").map((cell) => cell.textContent));
    expect(rows).toEqual([
      ["11:20", "Field fail cleared", "Admin", ""],
      ["11:02", "Field fail", "Referee Tablet", "Loose wheel"],
      ["09:10", "Passed", "Inspector 1", ""],
      ["09:00", "Saved as partial", "Inspector 1", ""],
      ["08:50", "Cleared", "Inspector 2", ""],
    ]);
    fireEvent.click(within(dialog).getByRole("button", { name: "Close" }));
    expect(onClose).toHaveBeenCalled();
  });

  it("says when there are no changes yet", async () => {
    vi.mocked(apiRequest).mockResolvedValue({
      team_id: 7, status: "not_started", checked_keys: [], notes: "", updated_at: null, updated_by: null, history: [],
    } as never);
    renderWithProviders(<InspectionHistoryDialog sessionId={1} teamId={7} teamLabel="77G" timeZone="UTC" onClose={() => {}} />);
    expect(await screen.findByText("No changes yet.")).toBeInTheDocument();
  });
});

describe("FieldFailDialog", () => {
  it("needs a reason before it confirms", () => {
    const onConfirm = vi.fn();
    renderWithProviders(<FieldFailDialog teamNumber="77G" onConfirm={onConfirm} onClose={() => {}} />);
    const dialog = screen.getByRole("alertdialog", { name: "Field fail: 77G" });
    const confirm = within(dialog).getByRole("button", { name: "Mark field fail" });
    expect(confirm).toBeDisabled();
    fireEvent.change(within(dialog).getByLabelText("Reason"), { target: { value: "  " } });
    expect(confirm).toBeDisabled();
    fireEvent.change(within(dialog).getByLabelText("Reason"), { target: { value: " Loose wheel " } });
    fireEvent.click(confirm);
    expect(onConfirm).toHaveBeenCalledWith("Loose wheel");
  });
});
