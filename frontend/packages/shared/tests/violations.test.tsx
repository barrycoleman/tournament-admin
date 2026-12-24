import { afterEach, describe, expect, it, vi } from "vitest";
import { cleanup, render, screen, within } from "@testing-library/react";
import { InspectionReadOnly, ViolationMarker, createViolationsApi, markerLevel } from "../src/violations";
import { t } from "./violationsT";

afterEach(cleanup);

const TEAM = { id: 7, number: "101A", name: "Rockets" };

describe("ViolationMarker", () => {
  it("renders nothing for all zeros", () => {
    const { container } = render(<ViolationMarker summary={{ yellow_cards: 0, majors: 0, current_minors: 0, at_limit: false }} t={t} />);
    expect(container).toBeEmptyDOMElement();
  });
  it("shows a yellow card glyph when there is a yellow card", () => {
    render(<ViolationMarker summary={{ yellow_cards: 1, majors: 2, current_minors: 3, at_limit: false }} t={t} />);
    expect(screen.getByLabelText("Yellow card")).toBeInTheDocument();
  });
  it("shows a dot with the count otherwise", () => {
    render(<ViolationMarker summary={{ yellow_cards: 0, majors: 1, current_minors: 2, at_limit: false }} t={t} />);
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
    render(<ViolationMarker summary={{ yellow_cards: 0, majors: 0, current_minors: 3, at_limit: false }} t={t} showCount />);
    expect(screen.getByLabelText("3 violations")).toHaveTextContent("3");
  });
  it("stays a plain dot without showCount", () => {
    render(<ViolationMarker summary={{ yellow_cards: 0, majors: 1, current_minors: 2, at_limit: false }} t={t} />);
    expect(screen.getByLabelText("3 violations")).toHaveTextContent("");
  });
});

describe("markerLevel", () => {
  const base = { yellow_cards: 0, majors: 0, current_minors: 0, at_limit: false };
  it("orders card, major, at limit, some, none", () => {
    expect(markerLevel(base)).toBe("none");
    expect(markerLevel({ ...base, current_minors: 1 })).toBe("some");
    expect(markerLevel({ ...base, current_minors: 2, at_limit: true })).toBe("atLimit");
    expect(markerLevel({ ...base, majors: 1, current_minors: 2, at_limit: true })).toBe("major");
    expect(markerLevel({ ...base, yellow_cards: 1, majors: 1 })).toBe("card");
  });
});

describe("ViolationMarker levels with showCount", () => {
  const base = { yellow_cards: 0, majors: 0, current_minors: 0, at_limit: false };
  const marker = (summary: typeof base) => render(<ViolationMarker summary={summary} t={t} showCount />).container.firstElementChild!;
  it("some: dot and count", () => {
    const el = marker({ ...base, current_minors: 2 });
    expect(el).toHaveClass("violation-marker", "violation-marker--some");
    expect(el).toHaveAttribute("aria-label", "2 violations");
    expect(el.querySelector(".violation-marker__dot")).not.toBeNull();
    expect(el).toHaveTextContent("2");
  });
  it("atLimit: warning sign and count", () => {
    const el = marker({ ...base, current_minors: 2, at_limit: true });
    expect(el).toHaveClass("violation-marker--atLimit");
    expect(el).toHaveAttribute("aria-label", "2 violations, one from a major");
    expect(el).toHaveTextContent("⚠2");
  });
  it("atLimit with one violation uses the singular name", () => {
    expect(marker({ ...base, current_minors: 1, at_limit: true })).toHaveAttribute("aria-label", "1 violation, one from a major");
  });
  it("major: M and the majors, then the minors when there are any", () => {
    const only = marker({ ...base, majors: 1 });
    expect(only).toHaveClass("violation-marker--major");
    expect(only).toHaveAttribute("aria-label", "1 major, 1 violation");
    expect(only).toHaveTextContent(/^M1$/);
    cleanup();
    const mixed = marker({ ...base, majors: 1, current_minors: 2 });
    expect(mixed).toHaveAttribute("aria-label", "1 major, 3 violations");
    cleanup();
    const both = marker({ ...base, majors: 2, current_minors: 1 });
    expect(both).toHaveAttribute("aria-label", "2 majors, 3 violations");
    expect(both).toHaveTextContent("M2·1");
  });
  it("card: the card glyph and the count", () => {
    const el = marker({ ...base, yellow_cards: 1, majors: 1, current_minors: 1 });
    expect(el).toHaveClass("violation-marker--card");
    expect(el).toHaveAttribute("aria-label", "Yellow card, 2 violations");
    expect(el.querySelector(".violation-marker__card")).not.toBeNull();
    expect(el).toHaveTextContent("2");
  });
  it("card with one violation uses the singular name", () => {
    expect(marker({ ...base, yellow_cards: 1, current_minors: 1 })).toHaveAttribute("aria-label", "Yellow card, 1 violation");
  });
  it("card with nothing else has no count", () => {
    const el = marker({ ...base, yellow_cards: 1 });
    expect(el).toHaveAttribute("aria-label", "Yellow card");
    expect(el).toHaveTextContent("");
  });
});

describe("ViolationMarker without showCount (field TV)", () => {
  it("keeps the dot and card DOM unchanged", () => {
    const base = { yellow_cards: 0, majors: 0, current_minors: 2, at_limit: true };
    const dot = render(<ViolationMarker summary={base} t={t} />).container;
    expect(dot.innerHTML).toBe(
      '<span class="violation-marker violation-marker--dot" role="img" aria-label="2 violations"><span aria-hidden="true" class="violation-marker__dot"></span></span>',
    );
    cleanup();
    const card = render(<ViolationMarker summary={{ ...base, yellow_cards: 1 }} t={t} />).container;
    expect(card.innerHTML).toBe(
      '<span class="violation-marker violation-marker--yellow" role="img" aria-label="Yellow card"><span aria-hidden="true" class="violation-marker__card"></span></span>',
    );
  });
});
