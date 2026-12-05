import type { ScoresheetTranslate } from "../src/scoresheet";

/** The English strings the inspection components use, as the apps' locale files carry them. */
const EN: Record<string, string> = {
  "inspection.status.not_started": "Not started",
  "inspection.status.partial": "Partial",
  "inspection.status.passed": "Passed",
  "inspection.status.field_fail": "Field fail",
  "inspection.status.notInspected": "Not inspected",
  "inspection.checkAll": "Check all",
  "inspection.notes": "Notes",
  "inspection.cancel": "Cancel",
  "inspection.partial": "Partial",
  "inspection.complete": "Complete",
  "inspection.cancelConfirm": "Clear this inspection?",
  "inspection.cancelConfirmYes": "Yes, clear it",
  "inspection.keep": "Keep",
  "inspection.lastSaved": "Last saved by {{by}} at {{time}}",
  "inspection.back": "Back",
  "inspection.noItems": "This checklist has no items.",
};

export const t: ScoresheetTranslate = (key, options) => {
  const template = EN[key] ?? (typeof options?.defaultValue === "string" ? options.defaultValue : key);
  return template.replace(/\{\{(\w+)\}\}/g, (_, name: string) => String(options?.[name] ?? ""));
};
