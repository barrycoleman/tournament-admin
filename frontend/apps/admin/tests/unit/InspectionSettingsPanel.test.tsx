import { beforeEach, describe, expect, it, vi } from "vitest";
import { fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { I18nextProvider } from "react-i18next";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { initI18n, type InspectionSettings } from "@tournament-admin/shared";
import enAdmin from "../../src/i18n/en/admin.json";
import { InspectionSettingsPanel } from "../../src/inspection/InspectionSettingsPanel";
import { toFile } from "../../src/inspection/checklistFile";

vi.mock("@tournament-admin/shared", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@tournament-admin/shared")>();
  return { ...actual, apiRequest: vi.fn() };
});

import { apiRequest, ApiError } from "@tournament-admin/shared";

const GAME = [
  { key: "size", text: "Fits the box" },
  { key: "weight", text: "Under the weight limit" },
];

function stub(settings: InspectionSettings, onPut?: (body: unknown) => unknown) {
  vi.mocked(apiRequest).mockImplementation(async (path: string, options?: unknown) => {
    const opts = options as { method?: string; body?: unknown } | undefined;
    if (path === "/api/event/inspection" && opts?.method === "PUT") {
      const result = onPut ? onPut(opts.body) : { ...settings, ...(opts.body as object) };
      if (result instanceof Error) throw result;
      return result as never;
    }
    if (path === "/api/event/inspection") return settings as never;
    throw new Error(`unexpected request: ${path}`);
  });
}

function renderPanel() {
  const i18n = initI18n({ en: { translation: enAdmin } });
  const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return render(
    <QueryClientProvider client={queryClient}>
      <I18nextProvider i18n={i18n}>
        <InspectionSettingsPanel />
      </I18nextProvider>
    </QueryClientProvider>
  );
}

const puts = () =>
  vi.mocked(apiRequest).mock.calls.filter(([, options]) => (options as { method?: string })?.method === "PUT");
const lastPutBody = () => (puts().at(-1)![1] as { body: unknown }).body;

beforeEach(() => {
  vi.mocked(apiRequest).mockReset();
});

describe("InspectionSettingsPanel", () => {
  it("saves a mode change", async () => {
    stub({ mode: "game", game_items: GAME, items: GAME });
    renderPanel();
    fireEvent.click(await screen.findByRole("radio", { name: "Off" }));
    await waitFor(() => expect(puts()).toHaveLength(1));
    expect(lastPutBody()).toEqual({ mode: "off" });
  });

  it("disables the game's checklist when the game has none", async () => {
    stub({ mode: "off", game_items: null, items: [] });
    renderPanel();
    expect(await screen.findByRole("radio", { name: "Use the game's checklist" })).toBeDisabled();
    expect(screen.getByRole("radio", { name: "Customise" })).toBeEnabled();
  });

  it("edits, reorders, deletes and adds, then saves items with their keys", async () => {
    const three = [...GAME, { key: "edges", text: "No sharp edges" }];
    stub({ mode: "custom", game_items: GAME, items: three });
    renderPanel();
    const first = await screen.findByRole("textbox", { name: "Item 1" });
    fireEvent.change(first, { target: { value: "Fits the sizing box" } });
    fireEvent.click(screen.getByRole("button", { name: "Move down item 1" }));
    // now: weight, size(edited), edges. Delete "edges".
    fireEvent.click(screen.getByRole("button", { name: "Delete item 3" }));
    fireEvent.click(screen.getByRole("button", { name: "Add item" }));
    fireEvent.change(screen.getByRole("textbox", { name: "Item 3" }), { target: { value: "Bumpers on" } });
    fireEvent.click(screen.getByRole("button", { name: "Save checklist" }));
    await waitFor(() => expect(puts()).toHaveLength(1));
    expect(lastPutBody()).toEqual({
      mode: "custom",
      items: [
        { key: "weight", text: "Under the weight limit" },
        { key: "size", text: "Fits the sizing box" },
        { text: "Bumpers on" },
      ],
    });
  });

  it("names each row's buttons by the item they act on", async () => {
    stub({ mode: "custom", game_items: GAME, items: GAME });
    renderPanel();
    expect(await screen.findByRole("button", { name: "Move up item 1" })).toBeDisabled();
    expect(screen.getByRole("button", { name: "Move down item 1" })).toBeEnabled();
    expect(screen.getByRole("button", { name: "Move up item 2" })).toBeEnabled();
    expect(screen.getByRole("button", { name: "Move down item 2" })).toBeDisabled();
    expect(screen.getByRole("button", { name: "Delete item 2" })).toHaveTextContent("Delete");
  });

  it("with no game list and nothing saved, Customise opens an empty editor and saves only with items", async () => {
    stub({ mode: "off", game_items: null, items: [] }, (body) =>
      (body as { items?: unknown }).items
        ? { mode: "custom", game_items: null, items: [{ key: "k1", text: "Bumpers on" }] }
        : new ApiError(422, "Add at least one item.")
    );
    renderPanel();
    fireEvent.click(await screen.findByRole("radio", { name: "Customise" }));
    // It first asks the server to restore a saved list; with none saved it opens empty.
    await waitFor(() => expect(puts()).toHaveLength(1));
    expect(lastPutBody()).toEqual({ mode: "custom" });
    expect(await screen.findByRole("textbox", { name: "Item 1" })).toHaveValue("");
    expect(screen.getByRole("radio", { name: "Customise" })).toBeChecked();
    expect(screen.queryByRole("alert")).toBeNull();
    fireEvent.change(screen.getByRole("textbox", { name: "Item 1" }), { target: { value: "Bumpers on" } });
    fireEvent.click(screen.getByRole("button", { name: "Save checklist" }));
    await waitFor(() => expect(puts()).toHaveLength(2));
    expect(lastPutBody()).toEqual({ mode: "custom", items: [{ text: "Bumpers on" }] });
  });

  it("with no game list, Customise after Off brings back the saved custom list", async () => {
    const saved = [
      { key: "k1", text: "Bumpers on" },
      { key: "k2", text: "Flag mounted" },
    ];
    stub({ mode: "off", game_items: null, items: [] }, () => ({ mode: "custom", game_items: null, items: saved }));
    renderPanel();
    fireEvent.click(await screen.findByRole("radio", { name: "Customise" }));
    expect(await screen.findByRole("textbox", { name: "Item 1" })).toHaveValue("Bumpers on");
    expect(screen.getByRole("textbox", { name: "Item 2" })).toHaveValue("Flag mounted");
    expect(puts()).toHaveLength(1);
    expect(lastPutBody()).toEqual({ mode: "custom" });
  });

  it("with no game list, going back to Off closes the unsaved editor", async () => {
    stub({ mode: "off", game_items: null, items: [] }, (body) =>
      (body as { mode: string }).mode === "custom" ? new ApiError(422, "Add at least one item.") : { mode: "off", game_items: null, items: [] }
    );
    renderPanel();
    fireEvent.click(await screen.findByRole("radio", { name: "Customise" }));
    expect(await screen.findByRole("textbox", { name: "Item 1" })).toBeInTheDocument();
    fireEvent.click(screen.getByRole("radio", { name: "Off" }));
    expect(screen.getByRole("radio", { name: "Off" })).toBeChecked();
    expect(screen.queryByRole("textbox", { name: "Item 1" })).not.toBeInTheDocument();
    // Only the restore attempt was sent: the mode was already off on the server.
    expect(puts()).toHaveLength(1);
  });

  it("asks before resetting to the game's list", async () => {
    stub({ mode: "custom", game_items: GAME, items: [{ key: "x", text: "Mine" }] });
    renderPanel();
    fireEvent.click(await screen.findByRole("button", { name: "Reset to the game's list" }));
    const dialog = screen.getByRole("alertdialog");
    expect(puts()).toHaveLength(0);
    fireEvent.click(within(dialog).getByRole("button", { name: "Cancel" }));
    expect(puts()).toHaveLength(0);
    fireEvent.click(screen.getByRole("button", { name: "Reset to the game's list" }));
    fireEvent.click(within(screen.getByRole("alertdialog")).getByRole("button", { name: "Reset" }));
    await waitFor(() => expect(puts()).toHaveLength(1));
    expect(lastPutBody()).toEqual({ mode: "custom", reset: true });
  });

  it("asks before importing a file, then sends its texts without keys", async () => {
    stub({ mode: "off", game_items: null, items: [] });
    renderPanel();
    const file = new File([toFile([{ key: "k", text: "Wheels on" }])], "inspection-checklist.json", {
      type: "application/json",
    });
    fireEvent.change(await screen.findByLabelText("Import a checklist (.json)"), { target: { files: [file] } });
    const dialog = await screen.findByRole("alertdialog");
    expect(puts()).toHaveLength(0);
    fireEvent.click(within(dialog).getByRole("button", { name: "Import" }));
    await waitFor(() => expect(puts()).toHaveLength(1));
    expect(lastPutBody()).toEqual({ mode: "custom", items: [{ text: "Wheels on" }] });
  });

  it("refuses a file that isn't a checklist", async () => {
    stub({ mode: "off", game_items: null, items: [] });
    renderPanel();
    const file = new File(["{}"], "x.json", { type: "application/json" });
    fireEvent.change(await screen.findByLabelText("Import a checklist (.json)"), { target: { files: [file] } });
    expect(await screen.findByRole("alert")).toHaveTextContent("That file isn't an inspection checklist.");
    expect(screen.queryByRole("alertdialog")).toBeNull();
  });

  it("shows the server's 422 detail inline", async () => {
    stub({ mode: "custom", game_items: null, items: [{ key: "a", text: "A" }] }, () => new ApiError(422, "Add at least one item."));
    renderPanel();
    fireEvent.click(await screen.findByRole("button", { name: "Save checklist" }));
    expect(await screen.findByRole("alert")).toHaveTextContent("Add at least one item.");
  });
});
