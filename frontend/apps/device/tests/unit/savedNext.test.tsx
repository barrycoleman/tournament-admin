import { act, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import "../../src/i18nSetup";
import { SavedNext, type SavedResult } from "../../src/scorer/SavedNext";

afterEach(() => vi.useRealTimers());

const H2H: SavedResult = {
  cooperative: false,
  sides: [
    { station: "red", teams: ["1234A", "5678B"], score: 42 },
    { station: "blue", teams: ["2222C", "3333D"], score: 50 },
  ],
};

function setup(over: Partial<React.ComponentProps<typeof SavedNext>> = {}) {
  vi.useFakeTimers();
  const onNext = vi.fn();
  const onList = vi.fn();
  render(
    <SavedNext matchLabel="Q2" fieldName="Field 1" next={{ id: 3, label: "Q3" }} onNext={onNext} onList={onList} result={H2H} {...over} />
  );
  return { onNext, onList };
}

describe("SavedNext result", () => {
  it("shows each side's teams and score and the winner", () => {
    setup();
    expect(screen.getByText("Submitted ✓ Q2")).toBeInTheDocument();
    expect(screen.getByText("Only an admin can change it now.")).toBeInTheDocument();
    expect(screen.getByText("Red 1234A 5678B: 42")).toBeInTheDocument();
    expect(screen.getByText("Blue 2222C 3333D: 50")).toBeInTheDocument();
    expect(screen.getByText("Blue wins")).toBeInTheDocument();
  });

  it("shows a tie on equal top scores", () => {
    setup({ result: { ...H2H, sides: [H2H.sides[0], { ...H2H.sides[1], score: 42 }] } });
    expect(screen.getByText("Tie")).toBeInTheDocument();
    expect(screen.queryByText(/wins/)).not.toBeInTheDocument();
  });

  it("shows one combined score and no winner when cooperative", () => {
    setup({ result: { cooperative: true, sides: [{ station: "red", teams: ["1234A", "5678B"], score: 30 }] } });
    expect(screen.getByText("Score: 30")).toBeInTheDocument();
    expect(screen.queryByText(/wins|Tie/)).not.toBeInTheDocument();
  });

  it("shows a loading line and no winner while the score loads", () => {
    setup({ result: null });
    expect(screen.getByText("Loading the score…")).toBeInTheDocument();
    expect(screen.queryByText(/wins|Tie/)).not.toBeInTheDocument();
  });
});

describe("SavedNext countdown", () => {
  it("goes to the next match after 3 s with a countdown bar", () => {
    const { onNext, onList } = setup();
    expect(screen.getByTestId("saved-countdown")).toHaveAttribute("aria-hidden", "true");
    expect(screen.queryByRole("progressbar")).not.toBeInTheDocument();
    act(() => vi.advanceTimersByTime(2999));
    expect(onNext).not.toHaveBeenCalled();
    act(() => vi.advanceTimersByTime(1));
    expect(onNext).toHaveBeenCalledTimes(1);
    expect(onNext).toHaveBeenCalledWith(3);
    expect(onList).not.toHaveBeenCalled();
  });

  it("Stay here cancels the jump and stays, then offers Next match and Back to matches", () => {
    const { onNext, onList } = setup();
    fireEvent.click(screen.getByRole("button", { name: "Stay here" }));
    act(() => vi.advanceTimersByTime(3500));
    expect(onNext).not.toHaveBeenCalled();
    expect(onList).not.toHaveBeenCalled();
    expect(screen.queryByTestId("saved-countdown")).not.toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Stay here" })).not.toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Next match" })).toHaveFocus();
    fireEvent.click(screen.getByRole("button", { name: "Next match" }));
    expect(onNext).toHaveBeenCalledWith(3);
    fireEvent.click(screen.getByRole("button", { name: "Back to matches" }));
    expect(onList).toHaveBeenCalledTimes(1);
  });

  it("Next match during the countdown goes at once and not again at 3 s", () => {
    const { onNext } = setup();
    fireEvent.click(screen.getByRole("button", { name: "Next match" }));
    expect(onNext).toHaveBeenCalledTimes(1);
    act(() => vi.advanceTimersByTime(3500));
    expect(onNext).toHaveBeenCalledTimes(1);
  });

  it("with no next match goes to the list after 3 s unless Stay here", () => {
    const first = setup({ next: null });
    expect(screen.queryByRole("button", { name: "Next match" })).not.toBeInTheDocument();
    expect(screen.getByText("Nothing left to score here.")).toBeInTheDocument();
    act(() => vi.advanceTimersByTime(3000));
    expect(first.onList).toHaveBeenCalledTimes(1);
  });

  it("with no next match, Stay here keeps the screen and leaves only Back to matches", () => {
    const { onList } = setup({ next: null });
    fireEvent.click(screen.getByRole("button", { name: "Stay here" }));
    act(() => vi.advanceTimersByTime(3500));
    expect(onList).not.toHaveBeenCalled();
    expect(screen.queryByTestId("saved-countdown")).not.toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Back to matches" })).toHaveFocus();
    fireEvent.click(screen.getByRole("button", { name: "Back to matches" }));
    expect(onList).toHaveBeenCalledTimes(1);
  });
});
