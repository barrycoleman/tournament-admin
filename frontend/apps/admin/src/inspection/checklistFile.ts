import type { InspectionItem } from "@tournament-admin/shared";

const KIND = "inspection-checklist";
const VERSION = 1;

/** Thrown by `fromFile` when a file isn't a usable inspection checklist. */
export class ChecklistFileError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "ChecklistFileError";
  }
}

/** The download: the item texts only, since keys are per-event. */
export function toFile(items: InspectionItem[]): string {
  return JSON.stringify(
    { kind: KIND, version: VERSION, items: items.map((item) => ({ text: item.text })) },
    null,
    2
  );
}

/** Reads a downloaded checklist back into new items (no keys, the server issues them). */
export function fromFile(text: string): { text: string }[] {
  let parsed: unknown;
  try {
    parsed = JSON.parse(text);
  } catch {
    throw new ChecklistFileError("not JSON");
  }
  const file = parsed as { kind?: unknown; version?: unknown; items?: unknown } | null;
  if (!file || typeof file !== "object" || file.kind !== KIND) throw new ChecklistFileError("wrong kind");
  if (file.version !== VERSION) throw new ChecklistFileError("wrong version");
  if (!Array.isArray(file.items)) throw new ChecklistFileError("no items");
  const items = file.items
    .map((item) => (item && typeof item === "object" ? (item as { text?: unknown }).text : undefined))
    .filter((value): value is string => typeof value === "string" && value.trim() !== "")
    .map((value) => ({ text: value.trim() }));
  if (items.length === 0) throw new ChecklistFileError("no items");
  return items;
}

/** Saves the checklist as `inspection-checklist.json`. */
export function downloadChecklist(items: InspectionItem[]): void {
  const url = URL.createObjectURL(new Blob([toFile(items)], { type: "application/json" }));
  const link = document.createElement("a");
  link.href = url;
  link.download = "inspection-checklist.json";
  document.body.appendChild(link);
  link.click();
  link.remove();
  URL.revokeObjectURL(url);
}
