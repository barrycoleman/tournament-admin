import { afterEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { useMatchControlShortcuts, type ShortcutHandlers } from "../../src/matchControl/useMatchControlShortcuts";

function Harness({ handlers, dialog = false }: { handlers: ShortcutHandlers; dialog?: boolean }) {
  useMatchControlShortcuts(handlers);
  return (
    <div>
      <button type="button" onClick={handlers.changeNext}>Change</button>
      <select aria-label="Queue match"><option>One</option></select>
      {dialog && <dialog open role="alertdialog" aria-label="Sure?" />}
    </div>
  );
}

function setup(overrides: Partial<ShortcutHandlers> = {}, dialog = false) {
  const screen = vi.fn();
  const handlers = {
    space: vi.fn(),
    endEarly: vi.fn(),
    score: vi.fn(),
    changeNext: vi.fn(),
    violations: vi.fn(),
    screen,
    toggleLegend: vi.fn(),
    ...overrides,
  };
  render(<Harness handlers={handlers} dialog={dialog} />);
  return { ...handlers, screen };
}

afterEach(cleanup);

describe("Match Control shortcuts", () => {
  it("space starts the next match", () => {
    const h = setup();
    const notCancelled = fireEvent.keyDown(window, { key: " " });
    expect(h.space).toHaveBeenCalledTimes(1);
    expect(notCancelled).toBe(false);
  });

  it("space on a focused button starts once and does not toggle that button", () => {
    const h = setup();
    const change = screen.getByRole("button", { name: "Change" });
    change.focus();
    const notCancelled = fireEvent.keyDown(change, { key: " " });
    // The default (a click on key-up) is cancelled, on both halves of the press.
    expect(notCancelled).toBe(false);
    expect(fireEvent.keyUp(change, { key: " " })).toBe(false);
    expect(h.space).toHaveBeenCalledTimes(1);
  });

  it("keys are ignored while typing in the queue select", () => {
    const h = setup();
    const select = screen.getByLabelText("Queue match");
    for (const key of [" ", "e", "s", "n", "1", "?"]) fireEvent.keyDown(select, { key });
    expect(h.space).not.toHaveBeenCalled();
    expect(h.endEarly).not.toHaveBeenCalled();
    expect(h.score).not.toHaveBeenCalled();
    expect(h.changeNext).not.toHaveBeenCalled();
    expect(h.screen).not.toHaveBeenCalled();
    expect(h.toggleLegend).not.toHaveBeenCalled();
  });

  it("keys are ignored while a dialog is open", () => {
    const h = setup({}, true);
    fireEvent.keyDown(window, { key: " " });
    fireEvent.keyDown(window, { key: "e" });
    expect(h.space).not.toHaveBeenCalled();
    expect(h.endEarly).not.toHaveBeenCalled();
  });

  it("e asks to end early (the handler opens the confirm), uppercase too", () => {
    const h = setup();
    fireEvent.keyDown(window, { key: "e" });
    fireEvent.keyDown(window, { key: "E" });
    expect(h.endEarly).toHaveBeenCalledTimes(2);
  });

  it("s and n run their handlers", () => {
    const h = setup();
    fireEvent.keyDown(window, { key: "s" });
    fireEvent.keyDown(window, { key: "n" });
    expect(h.score).toHaveBeenCalledTimes(1);
    expect(h.changeNext).toHaveBeenCalledTimes(1);
  });

  it("v opens the current match's violations, uppercase too; without a current match it does nothing", () => {
    const h = setup();
    fireEvent.keyDown(window, { key: "v" });
    fireEvent.keyDown(window, { key: "V" });
    expect(h.violations).toHaveBeenCalledTimes(2);
    cleanup();
    setup({ violations: undefined });
    expect(fireEvent.keyDown(window, { key: "v" })).toBe(true);
  });

  it("ctrl+s, alt+e, meta+n and held keys are ignored", () => {
    const h = setup();
    fireEvent.keyDown(window, { key: "s", ctrlKey: true });
    fireEvent.keyDown(window, { key: "e", altKey: true });
    fireEvent.keyDown(window, { key: "n", metaKey: true });
    fireEvent.keyDown(window, { key: " ", repeat: true });
    expect(h.score).not.toHaveBeenCalled();
    expect(h.endEarly).not.toHaveBeenCalled();
    expect(h.changeNext).not.toHaveBeenCalled();
    expect(h.space).not.toHaveBeenCalled();
  });

  it("number keys switch the audience screen", () => {
    const h = setup();
    for (const key of ["1", "2", "3", "4", "5"]) fireEvent.keyDown(window, { key });
    expect(h.screen.mock.calls.map((call) => call[0])).toEqual(["match_intro", "in_match", "last_scored_match", "teamwork_rankings"]);
  });

  it("? toggles the legend", () => {
    const h = setup();
    fireEvent.keyDown(window, { key: "?" });
    expect(h.toggleLegend).toHaveBeenCalledTimes(1);
  });

  it("a key whose button is disabled does nothing and keeps its default", () => {
    const h = setup({ space: undefined, endEarly: undefined, screen: undefined });
    expect(fireEvent.keyDown(window, { key: " " })).toBe(true);
    expect(fireEvent.keyDown(window, { key: "e" })).toBe(true);
    expect(fireEvent.keyDown(window, { key: "1" })).toBe(true);
    expect(h.space).toBeUndefined();
    expect(h.toggleLegend).not.toHaveBeenCalled();
  });
});
