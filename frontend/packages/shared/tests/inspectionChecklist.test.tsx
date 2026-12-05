import { afterEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { InspectionBadge, InspectionChecklist, type InspectionDetail } from "../src/inspection";
import { t } from "./inspectionT";

const ITEMS = [
  { key: "a", text: "Fits the sizing box" },
  { key: "b", text: "No sharp edges" },
  { key: "c", text: "Battery secured" },
];
const DETAIL: InspectionDetail = {
  team_id: 7, status: "not_started", checked_keys: [], notes: "", updated_at: null, updated_by: null, history: [],
};

function setup(detail: Partial<InspectionDetail> = {}, extra: { error?: string | null } = {}) {
  const onSave = vi.fn();
  const onBack = vi.fn();
  render(
    <InspectionChecklist
      team={{ number: "101A", name: "Rockets" }}
      items={ITEMS}
      detail={{ ...DETAIL, ...detail }}
      saving={false}
      error={extra.error ?? null}
      onSave={onSave}
      onBack={onBack}
      t={t}
      formatTime={(iso) => `at:${iso}`}
    />,
  );
  return { onSave, onBack };
}

afterEach(cleanup);

describe("InspectionChecklist", () => {
  it("enables Complete only when every item is ticked, and Check all ticks them all", () => {
    setup();
    const complete = screen.getByRole("button", { name: "Complete" });
    expect(complete).toBeDisabled();
    fireEvent.click(screen.getByLabelText("Fits the sizing box"));
    expect(complete).toBeDisabled();
    fireEvent.click(screen.getByRole("button", { name: "Check all" }));
    for (const item of ITEMS) expect(screen.getByLabelText(item.text)).toBeChecked();
    expect(complete).toBeEnabled();
  });

  it("sends partial with the ticked keys in checklist order and the notes", () => {
    const { onSave } = setup();
    fireEvent.click(screen.getByLabelText("Battery secured"));
    fireEvent.click(screen.getByLabelText("Fits the sizing box"));
    fireEvent.change(screen.getByLabelText("Notes"), { target: { value: "Re-check battery" } });
    fireEvent.click(screen.getByRole("button", { name: "Partial" }));
    expect(onSave).toHaveBeenCalledWith("partial", ["a", "c"], "Re-check battery");
  });

  it("asks before Cancel, and Keep sends nothing", () => {
    const { onSave } = setup({ checked_keys: ["a"] });
    fireEvent.click(screen.getByRole("button", { name: "Cancel" }));
    expect(screen.getByRole("alertdialog")).toHaveTextContent("Clear this inspection?");
    expect(onSave).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole("button", { name: "Keep" }));
    expect(screen.queryByRole("alertdialog")).toBeNull();
    expect(onSave).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole("button", { name: "Cancel" }));
    fireEvent.click(screen.getByRole("button", { name: "Yes, clear it" }));
    expect(onSave).toHaveBeenCalledWith("cancel", [], "");
  });

  it("starts from the saved ticks and notes, and shows who last saved", () => {
    setup({ status: "partial", checked_keys: ["b"], notes: "Loose wheel", updated_by: "Inspector 1", updated_at: "2026-12-04T10:00:00Z" });
    expect(screen.getByLabelText("No sharp edges")).toBeChecked();
    expect(screen.getByLabelText("Fits the sizing box")).not.toBeChecked();
    expect(screen.getByLabelText("Notes")).toHaveValue("Loose wheel");
    expect(screen.getByText("Last saved by Inspector 1 at at:2026-12-04T10:00:00Z")).toBeInTheDocument();
    expect(screen.getByText("101A")).toBeInTheDocument();
  });

  it("shows an error in an alert", () => {
    setup({}, { error: "Nope" });
    expect(screen.getByRole("alert")).toHaveTextContent("Nope");
  });
});

describe("InspectionBadge", () => {
  it("badge shows Not inspected for not_started on the tv variant", () => {
    render(<InspectionBadge status="not_started" t={t} variant="tv" />);
    const badge = screen.getByText("Not inspected");
    expect(badge).toHaveAttribute("data-status", "not_started");
    expect(badge).toHaveClass("inspection-badge", "inspection-badge--not_started");
    cleanup();
    render(<InspectionBadge status="not_started" t={t} />);
    expect(screen.getByText("Not started")).toBeInTheDocument();
  });
});
