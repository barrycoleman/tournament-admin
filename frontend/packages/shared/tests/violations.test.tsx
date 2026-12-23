import { afterEach, describe, expect, it, vi } from "vitest";
import { cleanup, render, screen, within } from "@testing-library/react";
import { InspectionReadOnly, ViolationMarker, createViolationsApi } from "../src/violations";
import { t } from "./violationsT";

afterEach(cleanup);

const TEAM = { id: 7, number: "101A", name: "Rockets" };

describe("ViolationMarker", () => {
  it("renders nothing for all zeros", () => {
    const { container } = render(<ViolationMarker summary={{ yellow_cards: 0, majors: 0, current_minors: 0 }} t={t} />);
    expect(container).toBeEmptyDOMElement();
  });
  it("shows a yellow card glyph when there is a yellow card", () => {
    render(<ViolationMarker summary={{ yellow_cards: 1, majors: 2, current_minors: 3 }} t={t} />);
    expect(screen.getByLabelText("Yellow card")).toBeInTheDocument();
  });
  it("shows a dot with the count otherwise", () => {
    render(<ViolationMarker summary={{ yellow_cards: 0, majors: 1, current_minors: 2 }} t={t} />);
    expect(screen.getByLabelText("3 violations")).toBeInTheDocument();
  });
});

describe("createViolationsApi", () => {
  it("builds the routes", async () => {
    const request = vi.fn().mockResolvedValue([]);
    const api = createViolationsApi(request);
    await api.listViolations({ team_id: 3, level: "minor" });
    await api.teamSummaries([1, 2]);
    await api.teamSummaries();
    await api.record({ team_id: 1, level: "minor", type_id: 2 });
    await api.removeNote(4);
    expect(request.mock.calls.map((c) => [c[0], c[1]])).toEqual([
      ["GET", "/api/violations?team_id=3&level=minor"],
      ["GET", "/api/violations/summary?team_ids=1%2C2"],
      ["GET", "/api/violations/summary"],
      ["POST", "/api/violations"],
      ["DELETE", "/api/team-notes/4"],
    ]);
  });
});

describe("InspectionReadOnly", () => {
  it("shows status, ticked and unticked items, notes and who", () => {
    render(
      <InspectionReadOnly
        team={TEAM}
        items={[{ key: "a", text: "Fits the box" }, { key: "b", text: "No sharp edges" }]}
        detail={{ status: "partial", checked_keys: ["a"], notes: "Check wheels", updated_at: "T1", updated_by: "Ian" }}
        t={t}
        formatTime={(iso) => `at:${iso}`}
      />,
    );
    expect(screen.getByText("Partial")).toBeInTheDocument();
    expect(within(screen.getByText("Fits the box").closest("li")!).getByText("Ticked")).toBeInTheDocument();
    expect(within(screen.getByText("No sharp edges").closest("li")!).getByText("Not ticked")).toBeInTheDocument();
    expect(screen.getByText("Check wheels")).toBeInTheDocument();
    expect(screen.getByText("Last saved by Ian at at:T1")).toBeInTheDocument();
  });
});

describe("ViolationMarker showCount", () => {
  it("shows the number beside the dot when showCount", () => {
    render(<ViolationMarker summary={{ yellow_cards: 0, majors: 1, current_minors: 2 }} t={t} showCount />);
    expect(screen.getByLabelText("3 violations")).toHaveTextContent("3");
  });
  it("stays a plain dot without showCount", () => {
    render(<ViolationMarker summary={{ yellow_cards: 0, majors: 1, current_minors: 2 }} t={t} />);
    expect(screen.getByLabelText("3 violations")).toHaveTextContent("");
  });
});
