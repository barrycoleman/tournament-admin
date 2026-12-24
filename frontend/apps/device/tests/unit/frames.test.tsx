import { render, screen, within } from "@testing-library/react";
import { describe, expect, it } from "vitest";
import "../../src/i18nSetup";
import type { Team } from "../../src/display/api";
import { MatchFrame, BottomBar } from "../../src/display/components/MatchFrame";
import { TeamBand } from "../../src/display/components/TeamBand";

const teams = new Map<number, Team>([
  [1, { id: 1, number: "101A", name: "One" } as Team],
  [2, { id: 2, number: "2002B" , name: "Two" } as Team],
]);

describe("TeamBand", () => {
  it("renders each team number in its own cell inside a side-coloured band", () => {
    render(<TeamBand side="red" teamIds={[1, 2]} teams={teams} orientation="row" />);
    const band = screen.getByTestId("band-red");
    expect(band).toHaveClass("team-band--red", "team-band--row");
    expect(within(band).getByTestId("band-number-1")).toHaveTextContent("101A");
    expect(within(band).getByTestId("band-number-2")).toHaveTextContent("2002B");
  });
  it("uses the blue testid and fill orientation", () => {
    render(<TeamBand side="blue" teamIds={[1]} teams={teams} orientation="fill" />);
    expect(screen.getByTestId("band-blue")).toHaveClass("team-band--fill");
  });
  it("marks a team missing from the inspection list as not inspected, never as passed", () => {
    render(<TeamBand side="red" teamIds={[1, 2]} teams={teams} orientation="row" inspection={new Map([[1, "passed" as const]])} />);
    expect(screen.queryByTestId("band-inspection-1")).not.toBeInTheDocument();
    expect(screen.getByTestId("band-inspection-2")).toHaveTextContent("Not inspected");
  });
  it("shows the yellow-card marker beside a team with a yellow card and nothing for a clean team", () => {
    const violations = new Map([[1, { yellow_cards: 1, majors: 0, current_minors: 0, at_limit: false }]]);
    render(<TeamBand side="red" teamIds={[1, 2]} teams={teams} orientation="fill" violations={violations} />);
    const marked = screen.getByTestId("band-violation-1");
    expect(marked).toHaveClass("team-band__violation");
    expect(within(marked).getByRole("img", { name: "Yellow card" })).toBeInTheDocument();
    expect(screen.queryByTestId("band-violation-2")).not.toBeInTheDocument();
  });
  it("shows the dot for a team with only a current minor", () => {
    const violations = new Map([[1, { yellow_cards: 0, majors: 0, current_minors: 1, at_limit: false }]]);
    render(<TeamBand side="blue" teamIds={[1]} teams={teams} orientation="row" violations={violations} />);
    expect(screen.getByTestId("band-violation-1").querySelector(".violation-marker__dot")).not.toBeNull();
  });

  it("shows no marker for an all-zero summary, or when no violations map is given", () => {
    const zero = new Map([[1, { yellow_cards: 0, majors: 0, current_minors: 0, at_limit: false }]]);
    const { rerender } = render(<TeamBand side="red" teamIds={[1]} teams={teams} orientation="row" violations={zero} />);
    expect(screen.queryByTestId("band-violation-1")).not.toBeInTheDocument();
    rerender(<TeamBand side="red" teamIds={[1]} teams={teams} orientation="row" />);
    expect(screen.queryByTestId(/^band-violation-/)).not.toBeInTheDocument();
  });
  it("marks nothing with inspection off", () => {
    render(<TeamBand side="red" teamIds={[1, 2]} teams={teams} orientation="row" inspection={null} />);
    expect(screen.queryByTestId(/^band-inspection-/)).not.toBeInTheDocument();
  });
});

describe("MatchFrame", () => {
  it("renders the body and the bottom slot with no heading", () => {
    render(<MatchFrame bottom={<BottomBar prefix="Qualification" title="Q7" field="Field 1" end={<b>end</b>} />}><p>body</p></MatchFrame>);
    expect(screen.getByText("body")).toBeInTheDocument();
    expect(screen.queryByRole("heading")).toBeNull();
    const bar = screen.getByTestId("bottom-bar");
    expect(bar).toHaveTextContent("Qualification · Q7");
    expect(bar).toHaveTextContent("Field 1");
    expect(bar).toHaveTextContent("end");
  });
  it("omits prefix and field when absent", () => {
    render(<BottomBar title="Q7" />);
    expect(screen.getByTestId("bottom-bar")).toHaveTextContent(/^Q7$/);
  });
  it("splits into start, centred title and end when given a start slot", () => {
    render(<BottomBar title="Qualification 7" field="Field 1" start={<b>left</b>} end={null} />);
    const bar = screen.getByTestId("bottom-bar");
    expect(bar).toHaveClass("bottom-bar--split");
    expect(bar.firstElementChild).toHaveTextContent("left");
    expect(bar.querySelector(".bottom-bar__end")).toBeInTheDocument();
  });
});
