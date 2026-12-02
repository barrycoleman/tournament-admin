import { describe, expect, it } from "vitest";
import { render, screen, within } from "@testing-library/react";
import type { ScoresheetField } from "../src/scoresheet";
import { ScoreReview, formatTimeLeft, type ScoreReviewSheet } from "../src/scoring";
import { t } from "./scoringT";

const BALLS: ScoresheetField = {
  name: "balls", label: "Balls", data_type: "integer", widget: "counter", min: 0, max: 10, step: 1,
  options: null, icon: null, scope: "alliance", default: 0,
};
const PARKED: ScoresheetField = {
  name: "parked", label: "Robot Parked", data_type: "boolean", widget: "toggle", min: null, max: null, step: null,
  options: null, icon: null, scope: "alliance", default: false,
};
const ZONE: ScoresheetField = {
  name: "zone", label: "End zone", data_type: "enum", widget: "select", min: null, max: null, step: null,
  options: ["none", "high"], icon: null, scope: "alliance", default: "none",
};

function renderReview(secondsLeft: number | null = null) {
  render(
    <ScoreReview
      t={t}
      schema={[BALLS, PARKED, ZONE]}
      secondsLeft={secondsLeft}
      sheets={[
        {
          title: "Red",
          station: "red",
          teams: [
            { number: "101A", noShow: false, dq: false },
            { number: "103C", noShow: true, dq: false },
          ],
          values: { balls: 4, zone: "high" },
          total: 12,
        },
        { title: "Blue", station: "blue", teams: [{ number: "102B", noShow: false, dq: true }], values: { parked: true }, total: 0 },
      ]}
    />
  );
}

describe("ScoreReview", () => {
  it("lists every item with its value as entered, defaults included", () => {
    renderReview();
    const red = screen.getByRole("region", { name: "Red" });
    expect(within(red).getByText("Balls").nextSibling).toHaveTextContent("4");
    expect(within(red).getByText("Robot Parked").nextSibling).toHaveTextContent("No");
    expect(within(red).getByText("End zone").nextSibling).toHaveTextContent("high");
    const blue = screen.getByRole("region", { name: "Blue" });
    expect(within(blue).getByText("Balls").nextSibling).toHaveTextContent("0");
    expect(within(blue).getByText("Robot Parked").nextSibling).toHaveTextContent("Yes");
    expect(within(blue).getByText("End zone").nextSibling).toHaveTextContent("none");
  });

  it("shows the team numbers and their No-show and DQ marks", () => {
    renderReview();
    const red = screen.getByRole("region", { name: "Red" });
    expect(within(red).getByText("101A")).toBeInTheDocument();
    expect(within(red).getByText("No-show 103C")).toBeInTheDocument();
    expect(within(red).queryByText(/DQ/)).not.toBeInTheDocument();
    expect(within(screen.getByRole("region", { name: "Blue" })).getByText("DQ 102B")).toBeInTheDocument();
  });

  it("shows each sheet's total", () => {
    renderReview();
    expect(within(screen.getByRole("region", { name: "Red" })).getByText("Total: 12")).toBeInTheDocument();
    expect(within(screen.getByRole("region", { name: "Blue" })).getByText("Total: 0")).toBeInTheDocument();
  });

  it("shows the time left only when the clock was stopped early", () => {
    renderReview(7);
    expect(screen.getByText("Stopped early: 0:07 left")).toBeInTheDocument();
  });

  it("shows no stopped-early line when the clock ran out", () => {
    renderReview(null);
    expect(screen.queryByText(/Stopped early/)).not.toBeInTheDocument();
  });
});

const WINNER: ScoresheetField = {
  name: "auto_winner", label: "Autonomous Winner", data_type: "enum", widget: "radio", min: null, max: null, step: null,
  options: ["red", "blue", "tie"], icon: null, scope: "match", default: "tie",
};

describe("ScoreReview match items", () => {
  const sheets: ScoreReviewSheet[] = [
    { title: "Red", station: "red", teams: [{ number: "101A", noShow: false, dq: false }], values: { balls: 1 }, total: 1 },
    { title: "Blue", station: "blue", teams: [{ number: "102B", noShow: false, dq: false }], values: {}, total: 0 },
  ];

  it("lists the match items once under Match, before the sides", () => {
    render(
      <ScoreReview t={t} schema={[BALLS]} matchFields={[WINNER]} matchValues={{ auto_winner: "blue" }} secondsLeft={null} sheets={sheets} />
    );
    const strip = screen.getByRole("region", { name: "Match" });
    expect(within(strip).getByText("Autonomous Winner").nextSibling).toHaveTextContent("Blue");
    expect(screen.getAllByText("Autonomous Winner")).toHaveLength(1);
    expect(strip.compareDocumentPosition(screen.getByRole("region", { name: "Red" })) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
  });

  it("shows the default when the match item was never set, and no strip without match items", () => {
    const { unmount } = render(
      <ScoreReview t={t} schema={[BALLS]} matchFields={[WINNER]} matchValues={{}} secondsLeft={null} sheets={sheets} />
    );
    expect(within(screen.getByRole("region", { name: "Match" })).getByText("Autonomous Winner").nextSibling).toHaveTextContent("tie");
    unmount();
    render(<ScoreReview t={t} schema={[BALLS]} secondsLeft={null} sheets={sheets} />);
    expect(screen.queryByRole("region", { name: "Match" })).not.toBeInTheDocument();
  });
});

describe("formatTimeLeft", () => {
  it.each([
    [0, "0:00"],
    [7, "0:07"],
    [59, "0:59"],
    [60, "1:00"],
    [65, "1:05"],
  ])("formats %d as %s", (seconds, text) => {
    expect(formatTimeLeft(seconds)).toBe(text);
  });
});

describe("ScoreReview winner", () => {
  it("shows a tie winner as Tie", () => {
    const WINNER: ScoresheetField = {
      name: "auto_winner", label: "Autonomous Winner", data_type: "enum", widget: "radio", min: null, max: null, step: null,
      options: ["red", "blue", "tie"], icon: null, scope: "match", default: "tie",
    };
    render(<ScoreReview t={t} schema={[]} sheets={[]} secondsLeft={null} matchFields={[WINNER]} matchValues={{ auto_winner: "tie" }} winnerField="auto_winner" />);
    expect(screen.getByText("Autonomous Winner").nextSibling).toHaveTextContent("Tie");
  });
});
