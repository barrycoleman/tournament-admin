import { fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import type { InspectionStatus, LiveDraftState, ScoringAlliance } from "@tournament-admin/shared";
import "../../src/i18nSetup";
import { CheckTeams, type CheckTeamsProps } from "../../src/scorer/CheckTeams";

const ALLIANCES: ScoringAlliance[] = [
  {
    alliance_id: 1,
    station: "red",
    teams: [
      { id: 11, number: "101A", name: "Arrow" },
      { id: 12, number: "102B", name: "Beacon" },
    ],
  },
  {
    alliance_id: 2,
    station: "blue",
    teams: [
      { id: 13, number: "103C", name: "Comet" },
      { id: 14, number: "104D", name: "Dune" },
    ],
  },
] as ScoringAlliance[];

const LIVE = { draft: null, offline: false, pending: 0, setTeamFlag: vi.fn() } as unknown as LiveDraftState;

function renderCheck(props: Partial<CheckTeamsProps> = {}) {
  const onFieldFail = vi.fn(async () => {});
  const onClearFieldFail = vi.fn(async () => {});
  render(
    <CheckTeams
      alliances={ALLIANCES}
      live={LIVE}
      cooperative={false}
      view="both"
      onView={() => {}}
      onContinue={() => {}}
      inspection={null}
      onFieldFail={onFieldFail}
      onClearFieldFail={onClearFieldFail}
      {...props}
    />
  );
  return { onFieldFail, onClearFieldFail };
}

const team = (label: string) => screen.getByRole("group", { name: label });
const statuses = () =>
  new Map<number, InspectionStatus>([
    [11, "passed"],
    [12, "partial"],
    [13, "field_fail"],
    [14, "not_started"],
  ]);

describe("CheckTeams inspection", () => {
  it("shows nothing about inspection when inspection is off", () => {
    renderCheck({ inspection: null });
    expect(document.querySelector(".inspection-badge")).toBeNull();
    expect(screen.queryByRole("button", { name: "Field fail" })).not.toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Clear field fail" })).not.toBeInTheDocument();
  });

  it("badges each team that hasn't passed, and offers Field fail only on a passed team", () => {
    renderCheck({ inspection: statuses() });
    expect(within(team("101A Arrow")).queryByText("Passed")).not.toBeInTheDocument();
    expect(within(team("101A Arrow")).getByRole("button", { name: "Field fail" })).toBeInTheDocument();
    expect(within(team("102B Beacon")).getByText("Partial")).toBeInTheDocument();
    expect(within(team("102B Beacon")).queryByRole("button", { name: "Field fail" })).not.toBeInTheDocument();
    expect(within(team("104D Dune")).getByText("Not started")).toBeInTheDocument();
    expect(within(team("104D Dune")).queryByRole("button", { name: "Field fail" })).not.toBeInTheDocument();
    expect(screen.getAllByRole("button", { name: "Field fail" })).toHaveLength(1);
  });

  it("treats a team missing from the inspection list as not started, with no Field fail", () => {
    renderCheck({ inspection: new Map<number, InspectionStatus>([[11, "passed"]]) });
    expect(within(team("102B Beacon")).getByText("Not started")).toBeInTheDocument();
    expect(within(team("102B Beacon")).queryByRole("button", { name: "Field fail" })).not.toBeInTheDocument();
    expect(screen.getAllByRole("button", { name: "Field fail" })).toHaveLength(1);
  });

  it("a field-fail team shows its badge and Clear field fail, which calls back", async () => {
    const { onClearFieldFail } = renderCheck({ inspection: statuses() });
    expect(within(team("103C Comet")).getByText("Field fail")).toBeInTheDocument();
    fireEvent.click(within(team("103C Comet")).getByRole("button", { name: "Clear field fail" }));
    await waitFor(() => expect(onClearFieldFail).toHaveBeenCalledWith(13));
    expect(screen.getAllByRole("button", { name: "Clear field fail" })).toHaveLength(1);
  });

  it("Field fail asks for a required reason, then calls back with it and closes", async () => {
    const { onFieldFail } = renderCheck({ inspection: statuses() });
    fireEvent.click(within(team("101A Arrow")).getByRole("button", { name: "Field fail" }));
    const dialog = screen.getByRole("dialog");
    expect(dialog).toHaveTextContent("101A");
    const reason = within(dialog).getByRole("textbox", { name: "Reason" });
    const confirm = within(dialog).getByRole("button", { name: "Mark field fail" });
    expect(confirm).toBeDisabled();
    fireEvent.change(reason, { target: { value: "   " } });
    expect(confirm).toBeDisabled();
    fireEvent.change(reason, { target: { value: "Over the size limit" } });
    expect(confirm).toBeEnabled();
    fireEvent.click(confirm);
    await waitFor(() => expect(onFieldFail).toHaveBeenCalledWith(11, "Over the size limit"));
    await waitFor(() => expect(screen.queryByRole("dialog")).not.toBeInTheDocument());
  });

  it("Back closes the dialog without marking", () => {
    const { onFieldFail } = renderCheck({ inspection: statuses() });
    fireEvent.click(within(team("101A Arrow")).getByRole("button", { name: "Field fail" }));
    fireEvent.click(within(screen.getByRole("dialog")).getByRole("button", { name: "Back" }));
    expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
    expect(onFieldFail).not.toHaveBeenCalled();
  });

  it("keeps the dialog open with the server's reason when marking is refused", async () => {
    const onFieldFail = vi.fn(async () => {
      throw Object.assign(new Error("refused"), { status: 409, detail: "Only a passed team can be marked field fail." });
    });
    renderCheck({ inspection: statuses(), onFieldFail });
    fireEvent.click(within(team("101A Arrow")).getByRole("button", { name: "Field fail" }));
    const dialog = screen.getByRole("dialog");
    fireEvent.change(within(dialog).getByRole("textbox", { name: "Reason" }), { target: { value: "Loose part" } });
    fireEvent.click(within(dialog).getByRole("button", { name: "Mark field fail" }));
    expect(await within(dialog).findByRole("alert")).toHaveTextContent("Only a passed team can be marked field fail.");
    expect(screen.getByRole("dialog")).toBeInTheDocument();
  });
});

describe("CheckTeams violation markers", () => {
  it("shows each team's count in its marker and in the button's label", () => {
    const totals = new Map([
      [11, { team_id: 11, yellow_cards: 0, majors: 1, minors: 1, current_minors: 1, at_limit: false }],
      [12, { team_id: 12, yellow_cards: 1, majors: 0, minors: 0, current_minors: 0, at_limit: false }],
    ]);
    renderCheck({ totals, onViolations: () => {} });
    expect(screen.getByRole("button", { name: /^Violations \(2\)/ })).toHaveTextContent("M1·1");
    expect(screen.getByRole("button", { name: "Violations (2): 1 major, 2 violations" })).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Violations (yellow card): Yellow card" })).toBeInTheDocument();
  });

  it("shows a team one call from a major as an at-limit marker inside its button", () => {
    const totals = new Map([[11, { team_id: 11, yellow_cards: 0, majors: 0, minors: 2, current_minors: 2, at_limit: true }]]);
    renderCheck({ totals, onViolations: () => {} });
    const marker = within(team("101A Arrow")).getByRole("button", { name: "Violations (2): 2 violations, one from a major" }).querySelector(".violation-marker");
    expect(marker).toHaveClass("violation-marker--atLimit");
    expect(marker).toHaveAttribute("aria-label", "2 violations, one from a major");
  });

  it("tapping a team's marker opens the violations view with that team; the marker follows the name", () => {
    const totals = new Map([[13, { team_id: 13, yellow_cards: 0, majors: 0, minors: 2, current_minors: 2, at_limit: false }]]);
    const onViolations = vi.fn();
    renderCheck({ totals, onViolations });
    const marker = within(team("103C Comet")).getByRole("button", { name: "Violations (2): 2 violations" });
    const name = within(team("103C Comet")).getByText("Comet");
    expect(name.compareDocumentPosition(marker) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    expect(name.parentElement).toBe(marker.parentElement);
    fireEvent.click(marker);
    expect(onViolations).toHaveBeenCalledWith(13);
  });

  it("keeps the inspection badge or Field fail and No-show in one wrapper so they wrap together", () => {
    renderCheck({ inspection: statuses() });
    const row = team("101A Arrow");
    const wrapper = within(row).getByRole("button", { name: "No-show" }).parentElement!;
    expect(wrapper).toHaveClass("check-teams__actions");
    expect(within(wrapper).getByRole("button", { name: "Field fail" })).toBeInTheDocument();
    const partial = within(team("102B Beacon")).getByRole("button", { name: "No-show" }).parentElement!;
    expect(partial.querySelector(".inspection-badge")).not.toBeNull();
  });

  it("offers the just-submitted match's violations while the link lasts", () => {
    const onOpen = vi.fn();
    renderCheck({ onViolations: () => {}, recentViolations: { matchLabel: "Q1", onOpen } });
    fireEvent.click(screen.getByRole("button", { name: "Violations for Q1" }));
    expect(onOpen).toHaveBeenCalledTimes(1);
  });
});
