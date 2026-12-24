import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { act, cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import {
  TeamPanel,
  resetKeptMinors,
  rememberKeptMinor,
  type BarAction,
  type BarMessage,
  type TeamPanelHandle,
  type TeamNote,
  type ViolationEntry,
  type ViolationType,
  type ViolationsApi,
  type ViolationTypesState,
} from "../src/violations";
import { t } from "./violationsT";

afterEach(cleanup);
beforeEach(resetKeptMinors);

const TYPES: ViolationType[] = [
  { id: 1, label: "Crossing the line", threshold: 3, source: "game", archived: false, use_count: 5 },
  { id: 2, label: "Contact", threshold: 2, source: "custom", archived: false, use_count: 1 },
];
const TEAM = { id: 7, number: "103C", name: "Torque Squad" };

function entry(over: Partial<ViolationEntry>): ViolationEntry {
  return {
    id: 1, team_id: 7, level: "minor", type_id: 1, type_label: "Crossing the line", match_id: 4, session_id: 1,
    note: null, recorded_by: "Ref One", recorded_at: "2026-12-23T10:03:00Z", can_edit: true, ...over,
  };
}

const TWO_MINORS = [
  entry({ id: 10, recorded_at: "2026-12-23T09:00:00Z" }),
  entry({ id: 11, recorded_at: "2026-12-23T09:30:00Z" }),
];

function deferred<T>() {
  let resolve!: (value: T) => void;
  let reject!: (error: unknown) => void;
  const promise = new Promise<T>((res, rej) => {
    resolve = res;
    reject = rej;
  });
  return { promise, resolve, reject };
}

function stubApi(over: Partial<Record<keyof ViolationsApi, ReturnType<typeof vi.fn>>> = {}) {
  const api = {
    listTypes: vi.fn().mockResolvedValue(TYPES),
    createType: vi.fn(),
    matchSummary: vi.fn(),
    teamSummaries: vi.fn(),
    listViolations: vi.fn().mockResolvedValue(TWO_MINORS),
    record: vi.fn().mockResolvedValue({ violation: entry({ id: 50 }), escalation: null }),
    update: vi.fn().mockResolvedValue(entry({})),
    remove: vi.fn().mockResolvedValue(undefined),
    listNotes: vi.fn().mockResolvedValue([] as TeamNote[]),
    addNote: vi.fn().mockResolvedValue({}),
    updateNote: vi.fn(),
    removeNote: vi.fn(),
    teamInspection: vi.fn(),
    inspectionSettings: vi.fn(),
    ...over,
  };
  return api;
}

interface Extra {
  canRecord?: boolean;
  refreshKey?: number;
  onFeedback?: (action: BarAction) => void;
  onEscalation?: () => void;
  team?: { id: number; number: string; name: string };
  typeState?: ViolationTypesState;
}

function panel(stub: ReturnType<typeof stubApi>, extra: Extra = {}) {
  const api = stub as unknown as ViolationsApi;
  return (
    <TeamPanel
      team={extra.team ?? TEAM}
      matchId={4}
      sessionId={1}
      canRecord={extra.canRecord ?? true}
      api={api}
      t={t}
      formatTime={() => "10:03"}
      matchLabels={{ 4: "Q4" }}
      inspectionStatus="partial"
      onFeedback={extra.onFeedback ?? vi.fn()}
      onEscalation={extra.onEscalation ?? vi.fn()}
      onChanged={vi.fn()}
      refreshKey={extra.refreshKey}
      typeState={extra.typeState}
    />
  );
}

function crossing() {
  return screen.getByRole("button", { name: /^Crossing the line \d+ of 3$/ });
}

async function ready() {
  return screen.findByRole("button", { name: "Crossing the line 2 of 3" });
}

function shown(onFeedback: ReturnType<typeof vi.fn>): BarMessage[] {
  return onFeedback.mock.calls
    .map(([action]) => action as BarAction)
    .flatMap((action) => (action.type === "show" ? [action.message] : []));
}

describe("TeamPanel", () => {
  it("reads only this team's entries and notes", async () => {
    const api = stubApi();
    render(panel(api));
    await ready();
    expect(api.listViolations).toHaveBeenCalledWith({ team_id: 7 });
    expect(api.listNotes).toHaveBeenCalledWith(7);
    expect(api.listViolations).not.toHaveBeenCalledWith({});
  });

  it("orders the pad by id and shows the inspection link", async () => {
    render(panel(stubApi()));
    await ready();
    expect(screen.getAllByTestId("violation-type-button").map((b) => b.getAttribute("aria-label"))).toEqual([
      "Crossing the line 2 of 3",
      "Contact 0 of 2",
    ]);
    expect(screen.getByRole("heading", { level: 2 })).toHaveTextContent("103C Torque Squad");
    expect(screen.getByRole("button", { name: "Inspection: Partial ›" })).toBeInTheDocument();
  });

  it("ends the pad with a + New type tile and keeps New type out of the secondary row", async () => {
    render(panel(stubApi()));
    await ready();
    const grid = document.querySelector(".violations-pad__grid") as HTMLElement;
    const last = grid.lastElementChild as HTMLElement;
    expect(last).toHaveTextContent("+ New type");
    expect(last).toHaveClass("violations-type--new");
    expect(within(last).queryByText(/\//)).toBeNull();
    const secondary = document.querySelector(".violations-secondary") as HTMLElement;
    expect(within(secondary).queryByText("New type")).toBeNull();
    fireEvent.click(last);
    expect(screen.getByLabelText("Name")).toHaveFocus();
    // The form takes the pad's place, tile included.
    expect(last).not.toBeInTheDocument();
  });

  it("keeps the New type tile in the pad in major mode, but unreachable", async () => {
    render(panel(stubApi()));
    await ready();
    fireEvent.click(screen.getByRole("button", { name: "Major…" }));
    const tile = document.querySelector(".violations-type--new") as HTMLButtonElement;
    expect(tile).not.toBeNull();
    expect(tile).toBeDisabled();
    expect(tile).toHaveAttribute("aria-hidden", "true");
    expect(tile.tabIndex).toBe(-1);
    fireEvent.click(tile);
    expect(screen.queryByLabelText("Name")).toBeNull();
  });

  it("lays the secondary row out as Major, Yellow card, a gap, then Note", async () => {
    render(panel(stubApi()));
    await ready();
    const row = document.querySelector(".violations-secondary") as HTMLElement;
    expect(Array.from(row.children).map((c) => c.textContent || c.className)).toEqual([
      "Major…",
      "Yellow card…",
      "violations-secondary__gap",
      "Note",
    ]);
    expect(screen.getByRole("button", { name: "Major…" })).toHaveClass("violations-secondary__btn--danger");
    expect(screen.getByRole("button", { name: "Yellow card…" })).toHaveClass("violations-secondary__btn--warning");
  });

  it("reads 4 (limit 2) when a type is over its limit", async () => {
    const four = [1, 2, 3, 4].map((n) =>
      entry({ id: 40 + n, type_id: 2, type_label: "Contact", recorded_at: `2026-12-23T10:0${n}:00Z` }),
    );
    render(panel(stubApi({ listViolations: vi.fn().mockResolvedValue(four) })));
    expect(await screen.findByText("4 (limit 2)")).toBeInTheDocument();
  });

  it("uses the caller's types and pad order without reading the types itself", async () => {
    const api = stubApi();
    const reload = vi.fn().mockResolvedValue(undefined);
    render(panel(api, { typeState: { types: TYPES, order: [2, 1], failed: false, reload } }));
    await screen.findByRole("button", { name: "Contact 0 of 2" });
    expect(screen.getAllByTestId("violation-type-button").map((b) => b.getAttribute("aria-label"))).toEqual([
      "Contact 0 of 2",
      "Crossing the line 2 of 3",
    ]);
    expect(api.listTypes).not.toHaveBeenCalled();
  });

  it("counts a minor at once, before the save answers", async () => {
    const post = deferred<unknown>();
    const api = stubApi({ record: vi.fn().mockReturnValue(post.promise) });
    render(panel(api));
    fireEvent.click(await ready());
    expect(crossing()).toHaveTextContent("3 / 3");
    expect(crossing()).toHaveClass("violations-type", "violations-type--warn");
    expect(api.record).toHaveBeenCalledWith({ team_id: 7, level: "minor", type_id: 1, match_id: 4 });
    // One write at a time.
    expect(crossing()).toBeDisabled();
    const saved = entry({ id: 50, recorded_at: "2026-12-23T10:00:00Z" });
    api.listViolations.mockResolvedValue([...TWO_MINORS, saved]);
    await act(async () => post.resolve({ violation: saved, escalation: null }));
    expect(crossing()).toHaveTextContent("3 / 3");
  });

  it("never counts the saved entry twice when a reload brings it back", async () => {
    const saved = entry({ id: 50, recorded_at: "2026-12-23T10:00:00Z" });
    const onFeedback = vi.fn();
    const api = stubApi({ record: vi.fn().mockResolvedValue({ violation: saved, escalation: null }) });
    const { rerender } = render(panel(api, { onFeedback }));
    fireEvent.click(await ready());
    await waitFor(() => expect(shown(onFeedback)).toContainEqual({ kind: "recorded", entryId: 50, teamId: 7, teamLabel: "103C", typeLabel: "Crossing the line" }));
    api.listViolations.mockResolvedValue([...TWO_MINORS, saved]);
    rerender(panel(api, { onFeedback, refreshKey: 1 }));
    await waitFor(() => expect(api.listViolations).toHaveBeenCalledTimes(3));
    await act(async () => {});
    expect(crossing()).toHaveTextContent("3 / 3");
  });

  it("holds a live reload that answers while the save is in flight", async () => {
    const saved = entry({ id: 50, recorded_at: "2026-12-23T10:00:00Z" });
    const post = deferred<unknown>();
    const api = stubApi({ record: vi.fn().mockReturnValue(post.promise) });
    const { rerender } = render(panel(api));
    fireEvent.click(await ready());
    // The server committed and broadcast before the POST answered.
    api.listViolations.mockResolvedValue([...TWO_MINORS, saved]);
    rerender(panel(api, { refreshKey: 1 }));
    await waitFor(() => expect(api.listViolations).toHaveBeenCalledTimes(2));
    await act(async () => {});
    expect(crossing()).toHaveTextContent("3 / 3");
    await act(async () => post.resolve({ violation: saved, escalation: null }));
    await act(async () => {});
    expect(crossing()).toHaveTextContent("3 / 3");
  });

  it("rolls back a failed save and retries the same body exactly once", async () => {
    const onFeedback = vi.fn();
    const api = stubApi({ record: vi.fn().mockRejectedValue(Object.assign(new Error("offline"), { status: 0 })) });
    render(panel(api, { onFeedback }));
    fireEvent.click(await ready());
    await waitFor(() => expect(crossing()).toHaveTextContent("2 / 3"));
    const error = shown(onFeedback).find((m) => m.kind === "error");
    expect(error).toMatchObject({ kind: "error", what: "Crossing the line for 103C", reason: "no connection" });
    if (error?.kind !== "error") throw new Error("no error message");

    const post = deferred<unknown>();
    api.record.mockReturnValue(post.promise);
    act(() => error.retry());
    act(() => error.retry());
    expect(api.record).toHaveBeenCalledTimes(2);
    expect(api.record.mock.calls[1][0]).toEqual(api.record.mock.calls[0][0]);
    expect(crossing()).toHaveTextContent("3 / 3");
    await act(async () => post.resolve({ violation: entry({ id: 51 }), escalation: null }));
    expect(onFeedback).toHaveBeenCalledWith({ type: "clearError" });
    act(() => error.retry());
    expect(api.record).toHaveBeenCalledTimes(2);
  });

  it("asks about an escalation unless the referee kept this minor", async () => {
    const escalation = { type_id: 1, type_label: "Crossing the line", count: 3, threshold: 3 };
    const onEscalation = vi.fn();
    const api = stubApi({ record: vi.fn().mockResolvedValue({ violation: entry({ id: 50 }), escalation }) });
    render(panel(api, { onEscalation }));
    fireEvent.click(await ready());
    await waitFor(() => expect(onEscalation).toHaveBeenCalledWith({ teamId: 7, teamLabel: "103C", escalation }));

    cleanup();
    rememberKeptMinor(7, 1, 3);
    const quiet = vi.fn();
    render(panel(stubApi({ record: vi.fn().mockResolvedValue({ violation: entry({ id: 51 }), escalation }) }), { onEscalation: quiet }));
    fireEvent.click(await ready());
    await waitFor(() => expect(crossing()).not.toBeDisabled());
    expect(quiet).not.toHaveBeenCalled();
  });

  it("records a major in two taps from major mode", async () => {
    const onFeedback = vi.fn();
    const major = entry({ id: 60, level: "major", recorded_at: "2026-12-23T11:00:00Z" });
    const api = stubApi({ record: vi.fn().mockResolvedValue({ violation: major, escalation: null }) });
    render(panel(api, { onFeedback }));
    await ready();
    fireEvent.click(screen.getByRole("button", { name: "Major…" }));
    expect(screen.getByText("Tap the type for a major")).toBeInTheDocument();
    expect(crossing()).toHaveClass("violations-type--major");
    expect(screen.queryByRole("button", { name: "Yellow card…" })).toBeNull();
    expect(screen.getByRole("button", { name: "Cancel" })).toBeInTheDocument();
    api.listViolations.mockResolvedValue([...TWO_MINORS, major]);
    fireEvent.click(crossing());
    expect(api.record).toHaveBeenCalledWith({ team_id: 7, level: "major", type_id: 1, match_id: 4, escalated_from_count: 2 });
    await waitFor(() =>
      expect(shown(onFeedback)).toContainEqual({ kind: "major", entryId: 60, teamId: 7, teamLabel: "103C", typeLabel: "Crossing the line" }),
    );
    expect(crossing()).toHaveTextContent("0 / 3 · 1 major");
    expect(screen.getByRole("button", { name: "Major…" })).toBeInTheDocument();
  });

  it("sends no escalated_from_count for a major at a count of 0", async () => {
    const api = stubApi({ listViolations: vi.fn().mockResolvedValue([]) });
    render(panel(api));
    await screen.findByRole("button", { name: "Crossing the line 0 of 3" });
    fireEvent.click(screen.getByRole("button", { name: "Major…" }));
    fireEvent.click(crossing());
    expect(api.record).toHaveBeenCalledWith({ team_id: 7, level: "major", type_id: 1, match_id: 4 });
    await waitFor(() => expect(crossing()).not.toBeDisabled());
  });

  it("shows Already made a major on a 409", async () => {
    const onFeedback = vi.fn();
    const api = stubApi({ record: vi.fn().mockRejectedValue(Object.assign(new Error("dup"), { status: 409, body: { detail: "x" } })) });
    render(panel(api, { onFeedback }));
    await ready();
    fireEvent.click(screen.getByRole("button", { name: "Major…" }));
    fireEvent.click(crossing());
    await waitFor(() => expect(shown(onFeedback)).toContainEqual({ kind: "already" }));
    expect(shown(onFeedback).some((m) => m.kind === "error")).toBe(false);
  });

  it("writes compact history rows and reveals Edit and Delete only for the caller's rows", async () => {
    const api = stubApi({
      listViolations: vi.fn().mockResolvedValue([
        entry({ id: 10, recorded_at: "2026-12-23T10:03:00Z" }),
        entry({ id: 11, recorded_at: "2026-12-23T09:00:00Z", can_edit: false, match_id: null, recorded_by: "Ref Two" }),
      ]),
      listNotes: vi.fn().mockResolvedValue([
        { id: 3, team_id: 7, match_id: 4, text: "Coach asked", recorded_by: "Ref One", recorded_at: "2026-12-23T08:00:00Z", updated_at: "2026-12-23T08:00:00Z", can_edit: false },
      ]),
    });
    render(panel(api));
    const list = await screen.findByRole("list", { name: "History" });
    const rows = within(list).getAllByRole("listitem");
    expect(rows.map((r) => r.textContent)).toEqual([
      "Q4 · 10:03 · Minor · Crossing the line · Ref One",
      "10:03 · Minor · Crossing the line · Ref Two",
      "Q4 · 10:03 · Note · Coach asked · Ref One",
    ]);
    expect(screen.getByText("Note: Coach asked")).toBeInTheDocument();

    fireEvent.click(within(rows[0]).getByRole("button"));
    expect(within(rows[0]).getByRole("button", { name: "Edit" })).toBeInTheDocument();
    expect(within(rows[0]).getByRole("button", { name: "Delete" })).toBeInTheDocument();
    expect(within(rows[1]).queryByRole("button")).toBeNull();
    expect(screen.getAllByRole("button", { name: "Edit" })).toHaveLength(1);

    fireEvent.click(within(rows[0]).getByRole("button", { name: "Delete" }));
    fireEvent.click(screen.getByRole("button", { name: "Yes, delete" }));
    await waitFor(() => expect(api.remove).toHaveBeenCalledWith(10));
  });

  it("records a yellow card with its reason from a focused form", async () => {
    const onFeedback = vi.fn();
    const api = stubApi({ record: vi.fn().mockResolvedValue({ violation: entry({ id: 70, level: "yellow_card", type_id: null, type_label: null }), escalation: null }) });
    render(panel(api, { onFeedback }));
    await ready();
    fireEvent.click(screen.getByRole("button", { name: "Yellow card…" }));
    const reason = screen.getByLabelText("Reason");
    expect(reason).toHaveFocus();
    fireEvent.change(reason, { target: { value: "Unsafe" } });
    fireEvent.click(screen.getByRole("button", { name: "Save" }));
    expect(api.record).toHaveBeenCalledWith({ team_id: 7, level: "yellow_card", match_id: 4, note: "Unsafe" });
    await waitFor(() => expect(shown(onFeedback)).toContainEqual({ kind: "recorded", entryId: 70, teamId: 7, teamLabel: "103C", typeLabel: "Yellow card" }));
  });

  it("creates a new type with its threshold and records a minor of it", async () => {
    const created: ViolationType = { id: 9, label: "Delay", threshold: 4, source: "custom", archived: false, use_count: 0 };
    const delay = entry({ id: 80, type_id: 9, type_label: "Delay", recorded_at: "2026-12-23T11:00:00Z" });
    const api = stubApi({
      createType: vi.fn().mockResolvedValue(created),
      record: vi.fn().mockResolvedValue({ violation: delay, escalation: null }),
    });
    render(panel(api));
    await ready();
    fireEvent.click(screen.getByRole("button", { name: "+ New type" }));
    const name = screen.getByLabelText("Name");
    expect(name).toHaveFocus();
    fireEvent.change(name, { target: { value: "Delay" } });
    fireEvent.change(screen.getByLabelText("Threshold"), { target: { value: "4" } });
    api.listTypes.mockResolvedValue([...TYPES, created]);
    api.listViolations.mockResolvedValue([...TWO_MINORS, delay]);
    fireEvent.click(screen.getByRole("button", { name: "Save" }));
    await waitFor(() => expect(api.record).toHaveBeenCalledWith({ team_id: 7, level: "minor", type_id: 9, match_id: 4 }));
    expect(api.createType).toHaveBeenCalledWith({ label: "Delay", threshold: 4 });
    await waitFor(() => expect(screen.getAllByTestId("violation-type-button").at(-1)).toHaveAttribute("aria-label", "Delay 1 of 4"));
  });

  it("adds a note from a focused form", async () => {
    const api = stubApi();
    render(panel(api));
    await ready();
    fireEvent.click(screen.getByRole("button", { name: "Note" }));
    const box = screen.getByLabelText("Note");
    expect(box).toHaveFocus();
    fireEvent.change(box, { target: { value: "Coach asked" } });
    fireEvent.click(screen.getByRole("button", { name: "Save" }));
    await waitFor(() => expect(api.addNote).toHaveBeenCalledWith(7, { text: "Coach asked", match_id: 4 }));
  });

  it("on 'That type is archived.' says so in the bar and drops the type's button", async () => {
    const onFeedback = vi.fn();
    const api = stubApi({ record: vi.fn().mockRejectedValue({ status: 422, body: { detail: "That type is archived." } }) });
    render(panel(api, { onFeedback }));
    await ready();
    api.listTypes.mockResolvedValue(TYPES.filter((type) => type.id !== 2));
    fireEvent.click(screen.getByRole("button", { name: /^Contact/ }));
    await waitFor(() =>
      expect(shown(onFeedback)).toContainEqual(expect.objectContaining({ kind: "error", reason: "That type is archived." })),
    );
    await waitFor(() => expect(screen.queryByRole("button", { name: /^Contact/ })).toBeNull());
  });

  it("steps back one level at a time through backRef: a form, major mode, the inspection view", async () => {
    const backRef: { current: TeamPanelHandle | null } = { current: null };
    const api = stubApi({
      teamInspection: vi.fn().mockResolvedValue({ status: "partial", checked_keys: [], notes: "", updated_at: null, updated_by: null }),
      inspectionSettings: vi.fn().mockResolvedValue({ mode: "custom", game_items: null, items: [{ key: "a", text: "Size" }] }),
    });
    render(<TeamPanelWithBack api={api} backRef={backRef} />);
    const back = () => {
      let stepped = false;
      act(() => {
        stepped = backRef.current!.stepBack();
      });
      return stepped;
    };
    await ready();
    expect(back()).toBe(false);

    fireEvent.click(screen.getByRole("button", { name: "Note" }));
    expect(screen.getByLabelText("Note")).toBeInTheDocument();
    expect(back()).toBe(true);
    expect(screen.queryByLabelText("Note")).toBeNull();

    fireEvent.click(screen.getByRole("button", { name: "Major…" }));
    expect(screen.getByText("Tap the type for a major")).toBeInTheDocument();
    expect(back()).toBe(true);
    expect(screen.getByRole("button", { name: "Major…" })).toBeInTheDocument();

    fireEvent.click(screen.getByRole("button", { name: "Inspection: Partial ›" }));
    expect(await screen.findByText("Size")).toBeInTheDocument();
    expect(back()).toBe(true);
    expect(await ready()).toBeInTheDocument();
    expect(back()).toBe(false);
  });

  it("shows a scorer the history without the pad or row actions", async () => {
    render(panel(stubApi(), { canRecord: false }));
    const list = await screen.findByRole("list", { name: "History" });
    expect(screen.queryByTestId("violation-type-button")).toBeNull();
    expect(screen.queryByRole("button", { name: "Major…" })).toBeNull();
    expect(within(list).queryByRole("button")).toBeNull();
    expect(screen.getByRole("button", { name: "Inspection: Partial ›" })).toBeInTheDocument();
  });

  it("opens the inspection view in the panel with a back button", async () => {
    const api = stubApi({
      teamInspection: vi.fn().mockResolvedValue({ status: "partial", checked_keys: ["a"], notes: "", updated_at: null, updated_by: null }),
      inspectionSettings: vi.fn().mockResolvedValue({ mode: "custom", game_items: null, items: [{ key: "a", text: "Size" }] }),
    });
    render(panel(api));
    await ready();
    fireEvent.click(screen.getByRole("button", { name: "Inspection: Partial ›" }));
    expect(await screen.findByText("Size")).toBeInTheDocument();
    expect(screen.queryByTestId("violation-type-button")).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "← 103C" }));
    expect(await ready()).toBeInTheDocument();
  });

  it("heads the inspection view with one row: the back button, then the status; the team is not repeated", async () => {
    const api = stubApi({
      teamInspection: vi.fn().mockResolvedValue({ status: "partial", checked_keys: ["a"], notes: "", updated_at: null, updated_by: null }),
      inspectionSettings: vi.fn().mockResolvedValue({ mode: "custom", game_items: null, items: [{ key: "a", text: "Size" }] }),
    });
    const { container } = render(panel(api));
    await ready();
    fireEvent.click(screen.getByRole("button", { name: "Inspection: Partial ›" }));
    await screen.findByText("Size");
    const header = container.querySelector(".violations-inspection-view__header") as HTMLElement;
    expect(header).not.toBeNull();
    expect(header.firstElementChild).toHaveTextContent("← 103C");
    expect(header).toHaveTextContent("Inspection: Partial");
    expect(container.querySelectorAll(".violations-inspection-view__header")).toHaveLength(1);
    expect(container.querySelector(".violations-inspection__team")).toBeNull();
    expect(container.querySelectorAll(".violations-inspection__number")).toHaveLength(0);
    expect(screen.getAllByRole("button", { name: "← 103C" })).toHaveLength(1);
  });
  it("keeps a team switched to mid-save free of the earlier team's data", async () => {
    const other = { id: 8, number: "101A", name: "Gearheads" };
    const otherEntries = [entry({ id: 20, team_id: 8 })];
    const otherNotes: TeamNote[] = [
      { id: 5, team_id: 8, match_id: 4, text: "Gearheads note", recorded_by: "Ref One", recorded_at: "2026-12-23T08:00:00Z", updated_at: "2026-12-23T08:00:00Z", can_edit: true },
    ];
    const sevenNotes: TeamNote[] = [
      { id: 4, team_id: 7, match_id: 4, text: "Torque note", recorded_by: "Ref One", recorded_at: "2026-12-23T08:00:00Z", updated_at: "2026-12-23T08:00:00Z", can_edit: true },
    ];
    const post = deferred<unknown>();
    const api = stubApi({
      record: vi.fn().mockReturnValue(post.promise),
      listViolations: vi.fn(async ({ team_id }: { team_id: number }) => (team_id === 8 ? otherEntries : TWO_MINORS)),
      listNotes: vi.fn(async (teamId: number) => (teamId === 8 ? otherNotes : sevenNotes)),
    });
    const { rerender } = render(panel(api));
    fireEvent.click(await ready());
    rerender(panel(api, { team: other }));
    await screen.findByRole("button", { name: "Crossing the line 1 of 3" });
    await act(async () => post.resolve({ violation: entry({ id: 50 }), escalation: null }));
    await act(async () => {});
    expect(screen.getByRole("button", { name: "Crossing the line 1 of 3" })).toBeInTheDocument();
    expect(screen.getByText("Note: Gearheads note")).toBeInTheDocument();
    expect(screen.queryByText(/Torque note/)).toBeNull();
    expect(api.listViolations).not.toHaveBeenLastCalledWith({ team_id: 7 });
  });

  it("opens Yellow card… in place of the pad, focused, and Cancel brings the pad back in the same slot", async () => {
    const { container } = render(panel(stubApi()));
    await ready();
    const slot = container.querySelector(".violations-panel__pad-slot") as HTMLElement;
    expect(slot).not.toBeNull();
    expect(slot.querySelector(".violations-pad")).not.toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "Yellow card…" }));
    expect(container.querySelector(".violations-pad")).toBeNull();
    expect(screen.queryAllByTestId("violation-type-button")).toHaveLength(0);
    const form = container.querySelector(".violations-panel__pad-slot .violations-form") as HTMLElement;
    expect(form).not.toBeNull();
    expect(screen.getByLabelText("Reason")).toHaveFocus();
    // Save and Cancel come first, in the actions row at the top of the form.
    const actions = form.firstElementChild as HTMLElement;
    expect(actions).toHaveClass("violations-form__actions");
    expect(within(actions).getByRole("button", { name: "Save" })).toBeInTheDocument();
    // The secondary row stays where it is.
    expect(container.querySelector(".violations-secondary")).not.toBeNull();
    fireEvent.click(within(actions).getByRole("button", { name: "Cancel" }));
    expect(container.querySelector(".violations-form")).toBeNull();
    expect(container.querySelector(".violations-panel__pad-slot .violations-pad")).not.toBeNull();
    expect(crossing()).toBeInTheDocument();
  });

  it("opens the New type form from the pad's tile in the pad's slot", async () => {
    const { container } = render(panel(stubApi()));
    await ready();
    fireEvent.click(screen.getByRole("button", { name: "+ New type" }));
    expect(container.querySelector(".violations-pad")).toBeNull();
    expect(container.querySelector(".violations-panel__pad-slot .violations-form")).not.toBeNull();
    expect(screen.getByLabelText("Name")).toHaveFocus();
    fireEvent.click(screen.getByRole("button", { name: "Cancel" }));
    expect(screen.getByRole("button", { name: "+ New type" })).toBeInTheDocument();
  });

  it("scrolls the pad's slot into view with revealPad, instantly under reduced motion", async () => {
    const scroll = vi.fn();
    const original = Element.prototype.scrollIntoView;
    Element.prototype.scrollIntoView = scroll;
    vi.stubGlobal("matchMedia", (query: string) => ({ matches: query === "(prefers-reduced-motion: reduce)" }));
    try {
      const backRef: { current: TeamPanelHandle | null } = { current: null };
      render(<TeamPanelWithBack api={stubApi()} backRef={backRef} />);
      await ready();
      scroll.mockClear();
      act(() => backRef.current!.revealPad());
      expect(scroll).toHaveBeenCalledWith({ block: "nearest", behavior: "auto" });
      expect(scroll.mock.contexts[0]).toHaveClass("violations-panel__pad-slot");
    } finally {
      Element.prototype.scrollIntoView = original;
      vi.unstubAllGlobals();
    }
  });

  it("keeps the focused field and Save in view when the on-screen keyboard resizes the viewport", async () => {
    const scroll = vi.fn();
    const original = Element.prototype.scrollIntoView;
    Element.prototype.scrollIntoView = scroll;
    const viewport = new EventTarget();
    vi.stubGlobal("visualViewport", viewport);
    try {
      render(panel(stubApi()));
      await ready();
      fireEvent.click(screen.getByRole("button", { name: "Note" }));
      const box = screen.getByLabelText("Note");
      expect(box).toHaveFocus();
      scroll.mockClear();
      act(() => {
        viewport.dispatchEvent(new Event("resize"));
      });
      expect(scroll.mock.contexts).toContain(box);
      expect(scroll.mock.contexts).toContain(screen.getByRole("button", { name: "Save" }));
      expect(scroll).toHaveBeenCalledWith({ block: "nearest" });
      // Closed, the form stops listening.
      fireEvent.click(screen.getByRole("button", { name: "Cancel" }));
      scroll.mockClear();
      act(() => {
        viewport.dispatchEvent(new Event("resize"));
      });
      expect(scroll).not.toHaveBeenCalled();
    } finally {
      Element.prototype.scrollIntoView = original;
      vi.unstubAllGlobals();
    }
  });

  it("Cancel puts focus back on the control that opened the form", async () => {
    render(panel(stubApi()));
    await ready();
    fireEvent.click(screen.getByRole("button", { name: "Yellow card…" }));
    fireEvent.click(screen.getByRole("button", { name: "Cancel" }));
    expect(screen.getByRole("button", { name: "Yellow card…" })).toHaveFocus();
    fireEvent.click(screen.getByRole("button", { name: "+ New type" }));
    fireEvent.click(screen.getByRole("button", { name: "Cancel" }));
    expect(screen.getByRole("button", { name: "+ New type" })).toHaveFocus();
  });

  it("a first note saved from the panel does not add the note line or move the pad", async () => {
    const saved = { id: 3, team_id: 7, match_id: 4, text: "Coach asked", recorded_by: "Ref One", recorded_at: "2026-12-23T08:00:00Z", updated_at: "2026-12-23T08:00:00Z", can_edit: true };
    const api = stubApi({ addNote: vi.fn().mockResolvedValue(saved) });
    const { container } = render(panel(api));
    await ready();
    // The pad is rebuilt when the form closes, so compare what sits above it, not the element.
    const above = () => {
      const slot = container.querySelector(".violations-panel__pad-slot") as HTMLElement;
      const out: string[] = [];
      for (let el = slot.parentElement?.previousElementSibling; el; el = el.previousElementSibling) out.push(el.className);
      return out;
    };
    const before = above();
    expect(container.querySelector(".violations-panel__latest-note")).toBeNull();
    api.listNotes.mockResolvedValue([saved]);
    fireEvent.click(screen.getByRole("button", { name: "Note" }));
    fireEvent.change(screen.getByLabelText("Note"), { target: { value: "Coach asked" } });
    fireEvent.click(screen.getByRole("button", { name: "Save" }));
    await waitFor(() => expect(api.addNote).toHaveBeenCalled());
    await waitFor(() => expect(screen.getByRole("button", { name: "Note" })).toHaveFocus());
    await act(async () => {});
    expect(container.querySelector(".violations-panel__latest-note")).toBeNull();
    expect(above()).toEqual(before);
  });

  it("keeps the note line, empty, when the only note is deleted", async () => {
    const note = { id: 3, team_id: 7, match_id: 4, text: "Coach asked", recorded_by: "Ref One", recorded_at: "2026-12-23T08:00:00Z", updated_at: "2026-12-23T08:00:00Z", can_edit: true };
    const api = stubApi({ listNotes: vi.fn().mockResolvedValue([note]) });
    const { container, rerender } = render(panel(api));
    await ready();
    expect(container.querySelector(".violations-panel__latest-note")).toHaveTextContent("Note: Coach asked");
    api.listNotes.mockResolvedValue([]);
    rerender(panel(api, { refreshKey: 1 }));
    await waitFor(() => expect(container.querySelector(".violations-panel__latest-note")?.textContent).toBe("\u00A0"));
  });

  it("a successful Save puts focus back on the control that opened the form", async () => {
    const api = stubApi();
    render(panel(api));
    await ready();
    fireEvent.click(screen.getByRole("button", { name: "Note" }));
    fireEvent.change(screen.getByLabelText("Note"), { target: { value: "Coach asked" } });
    fireEvent.click(screen.getByRole("button", { name: "Save" }));
    await waitFor(() => expect(api.addNote).toHaveBeenCalled());
    await waitFor(() => expect(screen.getByRole("button", { name: "Note" })).toHaveFocus());
  });

  it("a successful New type Save puts focus back on the New type tile", async () => {
    const created: ViolationType = { id: 9, label: "Delay", threshold: 3, source: "custom", archived: false, use_count: 0 };
    const api = stubApi({
      createType: vi.fn().mockResolvedValue(created),
      record: vi.fn().mockResolvedValue({ violation: entry({ id: 81, type_id: 9, type_label: "Delay" }), escalation: null }),
    });
    render(panel(api));
    await ready();
    fireEvent.click(screen.getByRole("button", { name: "+ New type" }));
    fireEvent.change(screen.getByLabelText("Name"), { target: { value: "Delay" } });
    api.listTypes.mockResolvedValue([...TYPES, created]);
    fireEvent.click(screen.getByRole("button", { name: "Save" }));
    await waitFor(() => expect(api.record).toHaveBeenCalled());
    await waitFor(() => expect(screen.getByRole("button", { name: "+ New type" })).toHaveFocus());
  });

  it("shows the note line only when the team has a note, and always keeps the pad caption", async () => {
    const { container } = render(panel(stubApi()));
    await ready();
    expect(container.querySelector(".violations-panel__latest-note")).toBeNull();
    const caption = container.querySelector(".violations-pad__caption");
    expect(caption?.textContent).toBe("\u00A0");
    cleanup();
    const withNote = render(
      panel(
        stubApi({
          listNotes: vi.fn().mockResolvedValue([
            { id: 3, team_id: 7, match_id: 4, text: "Coach asked", recorded_by: "Ref One", recorded_at: "2026-12-23T08:00:00Z", updated_at: "2026-12-23T08:00:00Z", can_edit: false },
          ]),
        }),
      ),
    );
    await ready();
    expect(withNote.container.querySelector(".violations-panel__latest-note")).toHaveTextContent("Note: Coach asked");
  });
});

function TeamPanelWithBack({ api, backRef }: { api: ReturnType<typeof stubApi>; backRef: { current: TeamPanelHandle | null } }) {
  return (
    <TeamPanel
      team={TEAM}
      matchId={4}
      sessionId={1}
      canRecord
      api={api as unknown as ViolationsApi}
      t={t}
      formatTime={() => "10:03"}
      matchLabels={{ 4: "Q4" }}
      inspectionStatus="partial"
      onFeedback={vi.fn()}
      onEscalation={vi.fn()}
      onChanged={vi.fn()}
      backRef={backRef}
    />
  );
}
