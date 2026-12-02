import { describe, expect, it } from "vitest";
import { render, screen } from "@testing-library/react";
import { SaveStatusChip } from "../src/scoring";
import { t } from "./scoringT";

describe("SaveStatusChip", () => {
  const cases: Array<[number, boolean, string, string]> = [
    [0, false, "saved", "All changes saved ✓"],
    [1, false, "sending", "Sending 1 change…"],
    [2, false, "sending", "Sending 2 changes…"],
    [0, true, "offline", "Offline"],
    [1, true, "offline", "Offline: 1 change waiting"],
    [3, true, "offline", "Offline: 3 changes waiting"],
  ];
  it.each(cases)("pending %i offline %s", (pending, offline, state, text) => {
    render(<SaveStatusChip pending={pending} offline={offline} t={t} />);
    const chip = screen.getByRole("status");
    expect(chip).toHaveTextContent(text);
    expect(chip).toHaveAttribute("data-state", state);
    expect(chip).toHaveAttribute("aria-live", "polite");
  });
});
