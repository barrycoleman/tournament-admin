import { describe, expect, it } from "vitest";
import { ChecklistFileError, fromFile, toFile } from "../../src/inspection/checklistFile";

describe("checklistFile", () => {
  it("round trips the item texts without keys", () => {
    const text = toFile([
      { key: "a", text: "Fits the sizing box" },
      { key: "b", text: "Batteries secured" },
    ]);
    expect(JSON.parse(text)).toEqual({
      kind: "inspection-checklist",
      version: 1,
      items: [{ text: "Fits the sizing box" }, { text: "Batteries secured" }],
    });
    expect(fromFile(text)).toEqual([{ text: "Fits the sizing box" }, { text: "Batteries secured" }]);
  });

  it.each([
    ["bad JSON", "{nope"],
    ["the wrong kind", JSON.stringify({ kind: "teams", version: 1, items: [{ text: "x" }] })],
    ["the wrong version", JSON.stringify({ kind: "inspection-checklist", version: 2, items: [{ text: "x" }] })],
    ["no items", JSON.stringify({ kind: "inspection-checklist", version: 1, items: [] })],
    ["only blank items", JSON.stringify({ kind: "inspection-checklist", version: 1, items: [{ text: "  " }] })],
    ["a non-object", "null"],
  ])("rejects %s", (_name, text) => {
    expect(() => fromFile(text)).toThrow(ChecklistFileError);
  });
});
