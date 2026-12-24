import { createRef } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { act, cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import {
  ViolationsWorkspace,
  resetKeptMinors,
  type MatchViolationsSummary,
  type TeamSummary,
  type ViolationCreate,
  type ViolationEntry,
  type ViolationRecorded,
  type ViolationTeam,
  type ViolationType,
  type ViolationsApi,
  type ViolationsWorkspaceHandle,
  type WorkspaceSource,
} from "../src/violations";
import { t } from "./violationsT";

afterEach(async () => {
  // Let the last reads answer inside act before unmounting.
  await act(async () => {});
  cleanup();
  vi.useRealTimers();
});
beforeEach(resetKeptMinors);

// jsdom has <dialog> but not showModal()/close(): stand in with the open state, and count the calls.
const showModal = vi.fn(function showModal(this: HTMLDialogElement) {
  this.setAttribute("open", "");
});
beforeEach(() => {
  showModal.mockClear();
  HTMLDialogElement.prototype.showModal = showModal;
  HTMLDialogElement.prototype.close = function close(this: HTMLDialogElement) {
    this.removeAttribute("open");
  };
});

const TYPES: ViolationType[] = [
  { id: 1, label: "Crossing the line", threshold: 3, source: "game", archived: false, use_count: 5 },
  { id: 2, label: "Contact", threshold: 2, source: "custom", archived: false, use_count: 1 },
];

const TEAMS: ViolationTeam[] = [
  { id: 101, number: "101A", name: "Gearheads" },
  { id: 102, number: "102B", name: "Circuit Breakers" },
  { id: 103, number: "103C", name: "Torque Squad" },
  { id: 104, number: "104D", name: "Byte Force" },
];
const TEAM_MAP = new Map(TEAMS.map((team) => [team.id, team]));

function entry(over: Partial<ViolationEntry>): ViolationEntry {
  return {
    id: 1, team_id: 103, level: "minor", type_id: 1, type_label: "Crossing the line", match_id: 4, session_id: 1,
    note: null, recorded_by: "Ref One", recorded_at: "2026-12-23T10:03:00Z", can_edit: true, ...over,
  };
}

const empty = (teamId: number): TeamSummary => ({
  team_id: teamId, minors: [], majors: [], yellow_cards: 0, latest_note: null, note_count: 0,
});

const SUMMARY: MatchViolationsSummary = {
  match_id: 4,
  teams: [
    { alliance_id: 1, team_id: 101, summary: empty(101) },
    { alliance_id: 1, team_id: 102, summary: empty(102) },
    {
      alliance_id: 2,
      team_id: 103,
      summary: {
        ...empty(103),
        minors: [{ type_id: 1, label: "Crossing the line", count: 2, total: 2, threshold: 3 }],
        latest_note: {
          id: 1, team_id: 103, match_id: 4, text: "Coach asked", recorded_by: "Ref One",
          recorded_at: "2026-12-23T09:00:00Z", updated_at: "2026-12-23T09:00:00Z", can_edit: false,
        },
        note_count: 1,
      },
    },
    { alliance_id: 2, team_id: 104, summary: { ...empty(104), yellow_cards: 1 } },
  ],
};

const MATCH: WorkspaceSource = {
  kind: "match", matchId: 4, matchLabel: "Q4", fieldName: "Field 1", summary: SUMMARY, stations: { 1: "red", 2: "blue" },
};

const CROSSING_3 = { type_id: 1, type_label: "Crossing the line", count: 3, threshold: 3 };

function stubApi() {
  let nextId = 50;
  return {
    listTypes: vi.fn().mockResolvedValue(TYPES),
    createType: vi.fn(),
    matchSummary: vi.fn(),
    teamSummaries: vi.fn(),
    listViolations: vi.fn(async ({ team_id }: { team_id: number }) =>
      team_id === 103 ? [entry({ id: 10 }), entry({ id: 11, recorded_at: "2026-12-23T10:04:00Z" })] : [],
    ),
    record: vi.fn(async (body: ViolationCreate): Promise<ViolationRecorded> => ({
      violation: entry({ id: nextId++, team_id: body.team_id, level: body.level, type_id: body.type_id ?? null }),
      escalation: null,
    })),
    update: vi.fn(),
    remove: vi.fn().mockResolvedValue(undefined),
    listNotes: vi.fn().mockResolvedValue([]),
    addNote: vi.fn().mockResolvedValue({}),
    updateNote: vi.fn(),
    removeNote: vi.fn(),
    teamInspection: vi.fn(),
    inspectionSettings: vi.fn(),
  };
}

interface Extra {
  /** null: no override, so the workspace measures itself. */
  width?: number | null;
  canRecord?: boolean;
  initialTeamId?: number | null;
  source?: WorkspaceSource;
  onBack?: () => void;
  onChanged?: () => void;
  connected?: boolean;
}

async function workspace(stub: ReturnType<typeof stubApi>, extra: Extra = {}) {
  const ref = createRef<ViolationsWorkspaceHandle>();
  const element = (props: Extra) => (
    <ViolationsWorkspace
      ref={ref}
      source={props.source ?? MATCH}
      teams={TEAM_MAP}
      sessionId={1}
      canRecord={props.canRecord ?? true}
      api={stub as unknown as ViolationsApi}
      t={t}
      formatTime={() => "10:03"}
      matchLabels={{ 4: "Q4" }}
      inspection={null}
      initialTeamId={props.initialTeamId}
      backLabel="← Matches"
      onBack={props.onBack ?? vi.fn()}
      onChanged={props.onChanged ?? vi.fn()}
      connected={props.connected}
      widthOverride={props.width === null ? undefined : (props.width ?? 1024)}
    />
  );
  let utils!: ReturnType<typeof render>;
  await act(async () => {
    utils = render(element(extra));
  });
  let current = extra;
  /** Renders again with some props changed, as the host does when its data or socket changes. */
  async function update(changes: Extra) {
    current = { ...current, ...changes };
    await act(async () => {
      utils.rerender(element(current));
    });
  }
  return { ...utils, ref, update };
}

function row(number: string) {
  return screen.getByRole("button", { name: new RegExp(`^${number} `) });
}

function bar() {
  return document.querySelector(".violations-bar") as HTMLElement;
}

function statusRegion() {
  return document.querySelector(".violations-bar__status") as HTMLElement;
}

function alertRegion() {
  return document.querySelector(".violations-bar__alert") as HTMLElement;
}

/** A tap, with the reads and writes it starts allowed to answer inside act. */
async function click(element: HTMLElement) {
  await act(async () => {
    fireEvent.click(element);
  });
}

async function tapType(name: RegExp) {
  await click(await screen.findByRole("button", { name }));
}

describe("ViolationsWorkspace", () => {
  it("shows rows and panel side by side when wide; one tap selects and focuses the panel", async () => {
    const { container } = await workspace(stubApi(), { width: 1024 });
    expect(container.firstChild).toHaveClass("violations-workspace", "violations-workspace--wide");
    expect(screen.getByRole("heading", { level: 3, name: "Red" })).toBeInTheDocument();
    expect(container.querySelector(".violations-alliance--blue")).not.toBeNull();
    expect(row("103C")).toHaveAccessibleName("103C Torque Squad, Crossing the line 2/3, note");
    expect(row("104D")).toHaveAccessibleName("104D Byte Force, Yellow card");
    expect(screen.getByText("· Coach asked")).toBeInTheDocument();
    // The right pane says what to do; the bar stays quiet.
    expect(screen.getByText("Tap a team to record.")).toHaveClass("violations-workspace__empty");
    expect(statusRegion()).toBeEmptyDOMElement();

    await click(row("104D"));
    expect(row("104D")).toHaveAttribute("aria-pressed", "true");
    const heading = screen.getByRole("heading", { level: 2, name: "104D Byte Force" });
    expect(heading).toHaveFocus();
    expect(container.querySelector(".violations-workspace__teams")).toBeInTheDocument();
    expect(container.querySelector(".violations-workspace__panel")).toContainElement(heading);
    await screen.findByRole("button", { name: "Crossing the line 0 of 3" });
    expect(bar()).toHaveTextContent("Tap a type to record a minor for 104D.");
  });

  it("gives each match row one detail line holding the chips and the note, and keeps it when empty", async () => {
    const { container } = await workspace(stubApi(), { width: 1024 });
    const withNote = row("103C");
    const lines = withNote.querySelectorAll(".violations-team-row__line");
    expect(lines).toHaveLength(1);
    expect(lines[0].querySelectorAll(".violations-chip")).toHaveLength(1);
    expect(lines[0].querySelector(".violations-team-row__note")).toHaveTextContent("· Coach asked");
    const quiet = row("101A").querySelector(".violations-team-row__line") as HTMLElement;
    expect(quiet.textContent).toBe("\u00A0");
    expect(container.querySelectorAll(".violations-team-row__line")).toHaveLength(4);
  });

  it("puts the panel right after the selected row when narrow", async () => {
    const { container } = await workspace(stubApi(), { width: 768 });
    expect(container.firstChild).toHaveClass("violations-workspace--narrow");
    expect(container.querySelector(".violations-workspace__panel")).toBeNull();
    await click(row("102B"));
    const panel = row("102B").nextElementSibling;
    expect(panel).toHaveClass("violations-workspace__panel");
    expect(within(panel as HTMLElement).getByRole("heading", { level: 2 })).toHaveFocus();
    await click(row("103C"));
    expect(row("103C").nextElementSibling).toHaveClass("violations-workspace__panel");
    expect(row("102B").nextElementSibling?.classList.contains("violations-workspace__panel") ?? false).toBe(false);
    await screen.findByRole("button", { name: "Crossing the line 2 of 3" });
  });

  it("keeps the pad order fixed across team switches and reads the types once", async () => {
    const api = stubApi();
    await workspace(api);
    await click(row("103C"));
    await screen.findByRole("button", { name: "Crossing the line 2 of 3" });
    api.listTypes.mockResolvedValue(TYPES.map((type) => ({ ...type, use_count: type.id === 2 ? 99 : 0 })));
    await click(row("101A"));
    await screen.findByRole("button", { name: "Crossing the line 0 of 3" });
    expect(screen.getAllByTestId("violation-type-button").map((b) => b.getAttribute("aria-label"))).toEqual([
      "Crossing the line 0 of 3",
      "Contact 0 of 2",
    ]);
    expect(api.listTypes).toHaveBeenCalledTimes(1);
  });

  it("Undo after switching team removes the entry the message names", async () => {
    const api = stubApi();
    const onChanged = vi.fn();
    await workspace(api, { onChanged });
    await click(row("103C"));
    await tapType(/^Crossing the line 2 of 3$/);
    await waitFor(() => expect(bar()).toHaveTextContent("Recorded Crossing the line for 103C."));
    await click(row("101A"));
    await screen.findByRole("button", { name: "Crossing the line 0 of 3" });
    await click(within(bar()).getByRole("button", { name: "Undo for 103C" }));
    await waitFor(() => expect(api.remove).toHaveBeenCalledWith(50));
    expect(api.remove).toHaveBeenCalledTimes(1);
    await waitFor(() => expect(bar()).toHaveTextContent("Tap a type to record a minor for 101A."));
    expect(onChanged).toHaveBeenCalled();
  });

  it("keeps an open question while recording for another team, then brings it back", async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    const api = stubApi();
    api.record.mockImplementationOnce(async (body: ViolationCreate) => ({
      violation: entry({ id: 60, team_id: body.team_id }),
      escalation: CROSSING_3,
    }));
    await workspace(api);
    await click(row("103C"));
    await tapType(/^Crossing the line 2 of 3$/);
    await waitFor(() => expect(bar()).toHaveTextContent("3rd Crossing the line for 103C. Make it a major?"));
    expect(alertRegion()).toHaveTextContent("3rd Crossing the line for 103C. Make it a major?");
    expect(bar()).toHaveTextContent("A major is for the head referee. It doesn't change scores.");

    await click(row("101A"));
    await tapType(/^Crossing the line 0 of 3$/);
    await waitFor(() => expect(bar()).toHaveTextContent("Recorded Crossing the line for 101A."));
    expect(statusRegion()).toHaveTextContent("Recorded Crossing the line for 101A.");
    expect(alertRegion()).toBeEmptyDOMElement();
    act(() => {
      vi.advanceTimersByTime(5000);
    });
    expect(bar()).toHaveTextContent("3rd Crossing the line for 103C. Make it a major?");
  });

  it("Make it a major from the bar records with the count and shows the major message", async () => {
    const api = stubApi();
    api.record.mockImplementationOnce(async (body: ViolationCreate) => ({
      violation: entry({ id: 60, team_id: body.team_id }),
      escalation: CROSSING_3,
    }));
    await workspace(api);
    await click(row("103C"));
    await tapType(/^Crossing the line 2 of 3$/);
    await click(await within(bar()).findByRole("button", { name: "Make it a major" }));
    await waitFor(() => expect(bar()).toHaveTextContent("Major Crossing the line, 103C."));
    expect(api.record).toHaveBeenLastCalledWith({
      team_id: 103, level: "major", type_id: 1, match_id: 4, escalated_from_count: 3,
    });
    // Add note opens the note form for that team.
    await click(row("101A"));
    await click(within(bar()).getByRole("button", { name: "Add note for 103C" }));
    await waitFor(() => expect(row("103C")).toHaveAttribute("aria-pressed", "true"));
    expect(await screen.findByRole("textbox", { name: "Note" })).toBeInTheDocument();
  });

  it("a 409 on Make it a major says Already made a major and closes the question", async () => {
    const api = stubApi();
    api.record.mockImplementationOnce(async (body: ViolationCreate) => ({
      violation: entry({ id: 60, team_id: body.team_id }),
      escalation: CROSSING_3,
    }));
    await workspace(api);
    await click(row("103C"));
    await tapType(/^Crossing the line 2 of 3$/);
    api.record.mockRejectedValueOnce(Object.assign(new Error("conflict"), { status: 409 }));
    await click(await within(bar()).findByRole("button", { name: "Make it a major" }));
    await waitFor(() => expect(bar()).toHaveTextContent("Already made a major."));
    expect(within(bar()).queryByRole("button", { name: "Make it a major" })).toBeNull();
  });

  it("requestLeave asks about an open question: Stay keeps it, Keep as minor leaves and is remembered", async () => {
    const api = stubApi();
    const reply = async (body: ViolationCreate) => ({
      violation: entry({ id: 60, team_id: body.team_id }),
      escalation: CROSSING_3,
    });
    api.record.mockImplementationOnce(reply);
    const leave = vi.fn();
    const onBack = vi.fn();
    const { ref, unmount } = await workspace(api, { onBack });
    act(() => ref.current?.requestLeave(leave));
    expect(leave).toHaveBeenCalledTimes(1);
    leave.mockClear();

    await click(row("103C"));
    await tapType(/^Crossing the line 2 of 3$/);
    await within(bar()).findByRole("button", { name: "Make it a major" });
    act(() => ref.current?.requestLeave(leave));
    const dialog = screen.getByRole("alertdialog");
    expect(dialog).toHaveTextContent("Crossing the line for 103C is at 3/3. Make it a major?");
    // A real modal: the browser blocks the page behind it.
    expect(dialog.tagName).toBe("DIALOG");
    expect(showModal).toHaveBeenCalledTimes(1);
    expect(within(dialog).getByRole("button", { name: "Stay" })).toHaveFocus();
    // Escape (the dialog's cancel) is Stay.
    act(() => void dialog.dispatchEvent(new Event("cancel", { cancelable: true })));
    expect(screen.queryByRole("alertdialog")).toBeNull();
    expect(leave).not.toHaveBeenCalled();
    act(() => ref.current?.requestLeave(leave));
    const reopened = screen.getByRole("alertdialog");
    await click(within(reopened).getByRole("button", { name: "Stay" }));
    expect(screen.queryByRole("alertdialog")).toBeNull();
    expect(leave).not.toHaveBeenCalled();
    expect(screen.getByRole("button", { name: "← Matches" })).toBeInTheDocument();

    // The header's back button goes through the same guard.
    await click(screen.getByRole("button", { name: "← Matches" }));
    expect(onBack).not.toHaveBeenCalled();
    await click(within(screen.getByRole("alertdialog")).getByRole("button", { name: "Keep as minor" }));
    expect(screen.queryByRole("alertdialog")).toBeNull();
    expect(onBack).toHaveBeenCalledTimes(1);
    expect(leave).not.toHaveBeenCalled();
    unmount();

    // The same escalation is not asked again on this tablet.
    const again = stubApi();
    again.record.mockImplementationOnce(reply);
    await workspace(again);
    await click(row("103C"));
    await tapType(/^Crossing the line 2 of 3$/);
    await waitFor(() => expect(bar()).toHaveTextContent("Recorded Crossing the line for 103C."));
    expect(within(bar()).queryByRole("button", { name: "Make it a major" })).toBeNull();
  });

  it("the question offers Undo for the minor that raised it", async () => {
    const api = stubApi();
    api.record.mockImplementationOnce(async (body: ViolationCreate) => ({
      violation: entry({ id: 60, team_id: body.team_id }),
      escalation: CROSSING_3,
    }));
    const onChanged = vi.fn();
    await workspace(api, { onChanged });
    await click(row("103C"));
    await tapType(/^Crossing the line 2 of 3$/);
    await within(bar()).findByRole("button", { name: "Make it a major" });
    // (c) Undo first, quiet, then a gap, then Keep as minor and Make it a major.
    expect(within(bar()).getAllByRole("button").map((b) => b.textContent)).toEqual([
      "Undo",
      "Keep as minor",
      "Make it a major",
    ]);
    const undoButton = within(bar()).getByRole("button", { name: "Undo" });
    expect(undoButton).toHaveClass("violations-bar__btn--quiet");
    const gap = bar().querySelector(".violations-bar__gap");
    expect(undoButton.nextElementSibling).toBe(gap);
    expect(gap?.nextElementSibling).toBe(within(bar()).getByRole("button", { name: "Keep as minor" }));
    const reads = api.listViolations.mock.calls.length;
    await click(within(bar()).getByRole("button", { name: "Undo" }));
    expect(api.remove).toHaveBeenCalledWith(60);
    await waitFor(() => expect(bar()).toHaveTextContent("Tap a type to record a minor for 103C."));
    expect(within(bar()).queryByRole("button", { name: "Make it a major" })).toBeNull();
    expect(api.listViolations.mock.calls.length).toBeGreaterThan(reads);
    expect(onChanged).toHaveBeenCalled();
  });

  it("disables Retry from the tap until the retried save answers", async () => {
    const api = stubApi();
    api.record.mockRejectedValueOnce(Object.assign(new Error("offline"), { status: 0 }));
    await workspace(api);
    await click(row("103C"));
    await tapType(/^Crossing the line 2 of 3$/);
    await waitFor(() => expect(bar()).toHaveTextContent("Not saved: Crossing the line for 103C (no connection)."));
    expect(alertRegion()).toHaveTextContent("Not saved: Crossing the line for 103C (no connection).");
    expect(bar()).toHaveClass("violations-bar--error");
    let answer!: (value: ViolationRecorded) => void;
    api.record.mockReturnValueOnce(new Promise<ViolationRecorded>((resolve) => (answer = resolve)));
    const retry = within(bar()).getByRole("button", { name: "Retry" });
    expect(retry).toBeEnabled();
    await click(retry);
    expect(retry).toBeDisabled();
    await click(retry);
    expect(api.record).toHaveBeenCalledTimes(2);
    await act(async () => answer({ violation: entry({ id: 61 }), escalation: null }));
    await waitFor(() => expect(bar()).toHaveTextContent("Recorded Crossing the line for 103C."));
  });

  it("measures its width before mounting the panel, so a wide start reads the team once", async () => {
    const rect = vi.spyOn(HTMLElement.prototype, "getBoundingClientRect").mockReturnValue({
      x: 0, y: 0, top: 0, left: 0, right: 1024, bottom: 768, width: 1024, height: 768, toJSON: () => ({}),
    } as DOMRect);
    try {
      const api = stubApi();
      const { container } = await workspace(api, { width: null, initialTeamId: 103 });
      await screen.findByRole("button", { name: "Crossing the line 2 of 3" });
      expect(container.firstChild).toHaveClass("violations-workspace--wide");
      expect(api.listViolations).toHaveBeenCalledTimes(1);
      expect(api.listNotes).toHaveBeenCalledTimes(1);
    } finally {
      rect.mockRestore();
    }
  });

  it("the back button leaves at once with no open question", async () => {
    const onBack = vi.fn();
    await workspace(stubApi(), { onBack });
    await click(screen.getByRole("button", { name: "← Matches" }));
    expect(onBack).toHaveBeenCalledTimes(1);
  });

  it("Make it a major in the leave dialog records, then leaves", async () => {
    const api = stubApi();
    api.record.mockImplementationOnce(async (body: ViolationCreate) => ({
      violation: entry({ id: 60, team_id: body.team_id }),
      escalation: CROSSING_3,
    }));
    const leave = vi.fn();
    const { ref } = await workspace(api);
    await click(row("103C"));
    await tapType(/^Crossing the line 2 of 3$/);
    await within(bar()).findByRole("button", { name: "Make it a major" });
    act(() => ref.current?.requestLeave(leave));
    await click(within(screen.getByRole("alertdialog")).getByRole("button", { name: "Make it a major" }));
    await waitFor(() => expect(leave).toHaveBeenCalledTimes(1));
    expect(api.record).toHaveBeenLastCalledWith(expect.objectContaining({ level: "major", escalated_from_count: 3 }));
    // It left only after the major was posted.
    expect(api.record.mock.invocationCallOrder[1]).toBeLessThan(leave.mock.invocationCallOrder[0]);
  });

  it("stepBack closes the panel's open form and focuses its heading; false when nothing is open", async () => {
    const { ref } = await workspace(stubApi());
    expect(ref.current?.stepBack()).toBe(false);
    await click(row("103C"));
    await screen.findByRole("button", { name: /^Crossing the line 2 of 3$/ });
    await click(screen.getByRole("button", { name: "Note" }));
    expect(screen.getByLabelText("Note")).toHaveFocus();
    let stepped = false;
    act(() => {
      stepped = ref.current!.stepBack();
    });
    expect(stepped).toBe(true);
    expect(screen.queryByLabelText("Note")).toBeNull();
    expect(screen.getByRole("heading", { level: 2, name: "103C Torque Squad" })).toHaveFocus();
    expect(ref.current?.stepBack()).toBe(false);
  });

  it("gives a scorer no type pad, no feedback bar and no room kept for one", async () => {
    const { container } = await workspace(stubApi(), { canRecord: false });
    expect(container.firstChild).toHaveClass("violations-workspace--readonly");
    expect(document.querySelector(".violations-bar")).toBeNull();
    // The right pane still says what to do.
    expect(screen.getByText("Tap a team to see its history.")).toBeInTheDocument();
    await click(row("103C"));
    await screen.findByRole("heading", { level: 3, name: "History" });
    expect(screen.queryAllByTestId("violation-type-button")).toHaveLength(0);
    expect(document.querySelector(".violations-bar")).toBeNull();
  });

  it("keeps a referee's workspace free of the read-only class", async () => {
    const { container } = await workspace(stubApi());
    expect(container.firstChild).not.toHaveClass("violations-workspace--readonly");
    expect(bar()).not.toBeNull();
  });

  describe("scrolling the pad clear of the bar", () => {
    const scroll = vi.fn();
    let original: typeof Element.prototype.scrollIntoView;
    beforeEach(() => {
      scroll.mockReset();
      original = Element.prototype.scrollIntoView;
      Element.prototype.scrollIntoView = scroll;
    });
    afterEach(() => {
      Element.prototype.scrollIntoView = original;
      vi.unstubAllGlobals();
    });
    const slotScrolls = () =>
      scroll.mock.contexts.filter((element) => (element as Element).classList.contains("violations-panel__pad-slot"));

    it("selecting a team scrolls its pad's slot into view, smoothly without reduced motion", async () => {
      vi.stubGlobal("matchMedia", () => ({ matches: false }));
      await workspace(stubApi(), { width: 768 });
      await click(row("103C"));
      await screen.findByRole("button", { name: /^Crossing the line 2 of 3$/ });
      await waitFor(() => expect(slotScrolls().length).toBeGreaterThan(0));
      expect(scroll).toHaveBeenCalledWith({ block: "nearest", behavior: "smooth" });
      const before = slotScrolls().length;
      await click(row("101A"));
      await screen.findByRole("button", { name: /^Crossing the line 0 of 3$/ });
      await waitFor(() => expect(slotScrolls().length).toBeGreaterThan(before));
    });

    it("a team switch reveals the new team's pad only once its entries have loaded, and once", async () => {
      const api = stubApi();
      await workspace(api, { width: 768 });
      await click(row("103C"));
      await screen.findByRole("button", { name: /^Crossing the line 2 of 3$/ });
      await waitFor(() => expect(slotScrolls().length).toBeGreaterThan(0));
      let answer!: (entries: ViolationEntry[]) => void;
      api.listViolations.mockImplementationOnce(
        () => new Promise<ViolationEntry[]>((resolve) => { answer = resolve; }),
      );
      scroll.mockClear();
      await click(row("101A"));
      expect(slotScrolls()).toHaveLength(0);
      await act(async () => {
        answer([]);
      });
      await screen.findByRole("button", { name: /^Crossing the line 0 of 3$/ });
      await waitFor(() => expect(slotScrolls()).toHaveLength(1));
      await act(async () => {});
      expect(slotScrolls()).toHaveLength(1);
    });

    it("the question opening scrolls the selected pad's slot into view again", async () => {
      const api = stubApi();
      api.record.mockImplementationOnce(async (body: ViolationCreate) => ({
        violation: entry({ id: 60, team_id: body.team_id }),
        escalation: CROSSING_3,
      }));
      await workspace(api);
      await click(row("103C"));
      await screen.findByRole("button", { name: /^Crossing the line 2 of 3$/ });
      await waitFor(() => expect(slotScrolls().length).toBeGreaterThan(0));
      const before = slotScrolls().length;
      await tapType(/^Crossing the line 2 of 3$/);
      await waitFor(() => expect(alertRegion()).toHaveTextContent("Make it a major?"));
      expect(slotScrolls().length).toBeGreaterThan(before);
    });
  });

  it("opens with the initial team selected, and selects nothing for a team not in the match", async () => {
    await workspace(stubApi(), { initialTeamId: 104 });
    expect(row("104D")).toHaveAttribute("aria-pressed", "true");
    expect(screen.getByRole("heading", { level: 2, name: "104D Byte Force" })).toBeInTheDocument();
    cleanup();
    await workspace(stubApi(), { initialTeamId: 999 });
    for (const team of ["101A", "102B", "103C", "104D"]) expect(row(team)).toHaveAttribute("aria-pressed", "false");
    expect(screen.queryByRole("heading", { level: 2, name: /Byte Force/ })).toBeNull();
  });

  it("lists every team with a search box and markers when there is no match", async () => {
    const source: WorkspaceSource = {
      kind: "teams",
      teams: TEAMS,
      totals: new Map([[103, { team_id: 103, yellow_cards: 0, majors: 1, minors: 4, current_minors: 1, at_limit: false }]]),
    };
    const api = stubApi();
    await workspace(api, { source });
    expect(screen.getByRole("heading", { level: 2, name: "Teams" })).toBeInTheDocument();
    expect(screen.getByRole("img", { name: "1 major, 2 violations" })).toBeInTheDocument();
    fireEvent.change(screen.getByRole("searchbox", { name: "Search teams" }), { target: { value: "torque" } });
    expect(screen.getAllByRole("button", { pressed: false })).toHaveLength(1);
    await click(row("103C"));
    await tapType(/^Crossing the line 2 of 3$/);
    await waitFor(() => expect(api.record).toHaveBeenCalledWith({ team_id: 103, level: "minor", type_id: 1, match_id: null }));
  });
  it("reloads the selected team when the host's live data for it changes, with no write of its own", async () => {
    const api = stubApi();
    const { update } = await workspace(api, { initialTeamId: 103 });
    await screen.findByRole("button", { name: "Crossing the line 2 of 3" });
    // Another referee records a third minor: the host's summary refetches, and so does the panel.
    api.listViolations.mockImplementation(async ({ team_id }: { team_id: number }) =>
      team_id === 103
        ? [entry({ id: 10 }), entry({ id: 11, recorded_at: "2026-12-23T10:04:00Z" }), entry({ id: 12, recorded_at: "2026-12-23T10:05:00Z" })]
        : [],
    );
    const reads = api.listViolations.mock.calls.length;
    // A refetch that changes another team only reads nothing for this one.
    const other = { ...SUMMARY, teams: SUMMARY.teams.map((r) => (r.team_id === 101 ? { ...r, summary: { ...r.summary, yellow_cards: 1 } } : r)) };
    await update({ source: { ...MATCH, summary: other } as WorkspaceSource });
    expect(api.listViolations.mock.calls.length).toBe(reads);
    const live = {
      ...other,
      teams: other.teams.map((r) =>
        r.team_id === 103
          ? { ...r, summary: { ...r.summary, minors: [{ type_id: 1, label: "Crossing the line", count: 3, total: 3, threshold: 3 }] } }
          : r,
      ),
    };
    await update({ source: { ...MATCH, summary: live } as WorkspaceSource });
    expect(await screen.findByRole("button", { name: "Crossing the line 3 of 3" })).toBeInTheDocument();
    expect(api.record).not.toHaveBeenCalled();
  });

  it("lets Already made a major expire after 5 s, bringing back the open question", async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    const api = stubApi();
    api.listViolations.mockImplementation(async ({ team_id }: { team_id: number }) =>
      team_id === 103
        ? [entry({ id: 10 }), entry({ id: 11, recorded_at: "2026-12-23T10:04:00Z" })]
        : team_id === 102
          ? [entry({ id: 20, team_id: 102 })]
          : [],
    );
    api.record.mockImplementationOnce(async (body: ViolationCreate) => ({
      violation: entry({ id: 60, team_id: body.team_id }),
      escalation: CROSSING_3,
    }));
    await workspace(api);
    await click(row("103C"));
    await tapType(/^Crossing the line 2 of 3$/);
    await within(bar()).findByRole("button", { name: "Make it a major" });
    // A major for 102B that another referee already made.
    await click(row("102B"));
    await screen.findByRole("button", { name: "Crossing the line 1 of 3" });
    await click(screen.getByRole("button", { name: "Major…" }));
    api.record.mockRejectedValueOnce(Object.assign(new Error("conflict"), { status: 409 }));
    await tapType(/^Crossing the line 1 of 3$/);
    await waitFor(() => expect(bar()).toHaveTextContent("Already made a major."));
    act(() => {
      vi.advanceTimersByTime(5000);
    });
    expect(bar()).toHaveTextContent("3rd Crossing the line for 103C. Make it a major?");
  });

  it("deleting the question's minor from the history closes the question", async () => {
    const api = stubApi();
    let saved = false;
    api.listViolations.mockImplementation(async ({ team_id }: { team_id: number }) =>
      team_id === 103
        ? [
            entry({ id: 10 }),
            entry({ id: 11, recorded_at: "2026-12-23T10:04:00Z" }),
            ...(saved ? [entry({ id: 60, recorded_at: "2026-12-23T10:05:00Z" })] : []),
          ]
        : [],
    );
    api.record.mockImplementationOnce(async (body: ViolationCreate) => {
      saved = true;
      return { violation: entry({ id: 60, team_id: body.team_id, recorded_at: "2026-12-23T10:05:00Z" }), escalation: CROSSING_3 };
    });
    const leave = vi.fn();
    const { ref } = await workspace(api, { initialTeamId: 103 });
    await tapType(/^Crossing the line 2 of 3$/);
    await within(bar()).findByRole("button", { name: "Make it a major" });
    await screen.findByRole("button", { name: "Crossing the line 3 of 3" });
    act(() => ref.current?.requestLeave(leave));
    await click(within(screen.getByRole("alertdialog")).getByRole("button", { name: "Stay" }));
    const history = screen.getByRole("list", { name: "History" });
    await click(within(history).getAllByRole("button")[0]);
    await click(within(history).getByRole("button", { name: "Delete" }));
    saved = false;
    await click(within(history).getByRole("button", { name: "Yes, delete" }));
    expect(api.remove).toHaveBeenCalledWith(60);
    await waitFor(() => expect(bar()).toHaveTextContent("Tap a type to record a minor for 103C."));
    expect(within(bar()).queryByRole("button", { name: "Make it a major" })).toBeNull();
    // Nothing left to ask about on leaving.
    act(() => ref.current?.requestLeave(leave));
    expect(leave).toHaveBeenCalledTimes(1);
    expect(screen.queryByRole("alertdialog")).toBeNull();
  });

  it("clears a save error when the connection comes back", async () => {
    const api = stubApi();
    api.record.mockRejectedValueOnce(Object.assign(new Error("offline"), { status: 0 }));
    const { update } = await workspace(api, { connected: true, initialTeamId: 103 });
    await tapType(/^Crossing the line 2 of 3$/);
    await waitFor(() => expect(bar()).toHaveTextContent("Not saved: Crossing the line for 103C (no connection)."));
    await update({ connected: false });
    expect(bar()).toHaveTextContent("Not saved:");
    await update({ connected: true });
    expect(bar()).toHaveTextContent("Tap a type to record a minor for 103C.");
    expect(within(bar()).queryByRole("button", { name: "Retry" })).toBeNull();
  });

  it("shows a scorer the selected team's current counts where the pad would be", async () => {
    const api = stubApi();
    api.listViolations.mockImplementation(async ({ team_id }: { team_id: number }) =>
      team_id === 103
        ? [
            entry({ id: 10 }),
            entry({ id: 11, recorded_at: "2026-12-23T10:04:00Z" }),
            entry({ id: 12, type_id: 2, type_label: "Contact", level: "major", recorded_at: "2026-12-23T10:05:00Z" }),
            entry({ id: 13, type_id: null, type_label: null, level: "yellow_card", recorded_at: "2026-12-23T10:06:00Z" }),
          ]
        : [],
    );
    const { container } = await workspace(api, { canRecord: false });
    await click(row("103C"));
    await screen.findByRole("heading", { level: 3, name: "History" });
    const counts = container.querySelector(".violations-panel__counts") as HTMLElement;
    expect(counts).not.toBeNull();
    expect(counts).toHaveAccessibleName("Current counts");
    expect(Array.from(counts.querySelectorAll(".violations-chip")).map((chip) => chip.textContent)).toEqual([
      "Crossing the line 2/3",
      "Major: Contact",
      "Yellow card",
    ]);
    // Before the history, where the referee's pad sits.
    expect(counts.compareDocumentPosition(screen.getByRole("heading", { level: 3, name: "History" }))).toBe(
      Node.DOCUMENT_POSITION_FOLLOWING,
    );
    await click(row("101A"));
    await screen.findByRole("heading", { level: 3, name: "History" });
    expect(container.querySelector(".violations-panel__counts")).toHaveTextContent("No violations to warn about.");
  });

  it("reads the types once for a scorer's workspace across team switches", async () => {
    const api = stubApi();
    await workspace(api, { canRecord: false, width: 768 });
    for (const number of ["101A", "103C", "102B"]) {
      await click(row(number));
      await screen.findByRole("heading", { level: 3, name: "History" });
    }
    expect(api.listTypes).toHaveBeenCalledTimes(1);
  });

  it("keeps one panel when narrow: switching team moves it under the new row without remounting it", async () => {
    const api = stubApi();
    const { container } = await workspace(api, { width: 768 });
    await click(row("102B"));
    const panel = container.querySelector(".violations-panel");
    expect(panel).not.toBeNull();
    await click(row("103C"));
    expect(row("103C").nextElementSibling).toHaveClass("violations-workspace__panel");
    expect(container.querySelector(".violations-panel")).toBe(panel);
    expect(screen.getByRole("heading", { level: 2, name: "103C Torque Squad" })).toHaveFocus();
  });

  it("when narrow, a save still in flight after a team switch keeps the new team's pad busy", async () => {
    const api = stubApi();
    let answer!: (value: ViolationRecorded) => void;
    api.record.mockImplementationOnce(() => new Promise<ViolationRecorded>((resolve) => (answer = resolve)));
    await workspace(api, { width: 768 });
    await click(row("102B"));
    await tapType(/^Crossing the line 0 of 3/);
    await click(row("101A"));
    await screen.findByRole("heading", { level: 2, name: "101A Gearheads" });
    for (const button of screen.getAllByTestId("violation-type-button")) expect(button).toBeDisabled();
    await act(async () => answer({ violation: entry({ id: 60, team_id: 102 }), escalation: null }));
    await waitFor(() => expect(screen.getAllByTestId("violation-type-button")[0]).toBeEnabled());
  });

  it("when narrow, a search that hides the selected team hides its panel; clearing it brings the panel back", async () => {
    const source: WorkspaceSource = { kind: "teams", teams: TEAMS, totals: new Map() };
    const { container } = await workspace(stubApi(), { source, width: 768 });
    await click(row("102B"));
    expect(row("102B").nextElementSibling).toHaveClass("violations-workspace__panel");
    const search = screen.getByRole("searchbox", { name: "Search teams" });
    await act(async () => {
      fireEvent.change(search, { target: { value: "torque" } });
    });
    expect(container.querySelector(".violations-workspace__panel")).toBeNull();
    await act(async () => {
      fireEvent.change(search, { target: { value: "" } });
    });
    expect(row("102B").nextElementSibling).toHaveClass("violations-workspace__panel");
    await screen.findByRole("heading", { level: 2, name: "102B Circuit Breakers" });
  });
  it("(a) puts each message in its own live region, and neither region ever changes its role", async () => {
    const api = stubApi();
    await workspace(api, { initialTeamId: 103 });
    const status = statusRegion();
    const alert = alertRegion();
    expect(status).toHaveAttribute("role", "status");
    expect(alert).toHaveAttribute("role", "alert");
    await tapType(/^Crossing the line 2 of 3$/);
    await waitFor(() => expect(status).toHaveTextContent("Recorded Crossing the line for 103C."));
    expect(alert).toBeEmptyDOMElement();
    api.record.mockImplementationOnce(async (body: ViolationCreate) => ({
      violation: entry({ id: 61, team_id: body.team_id }),
      escalation: CROSSING_3,
    }));
    await tapType(/^Crossing the line \d of 3$/);
    await waitFor(() => expect(alert).toHaveTextContent("3rd Crossing the line for 103C. Make it a major?"));
    expect(status).toBeEmptyDOMElement();
    expect(statusRegion()).toBe(status);
    expect(alertRegion()).toBe(alert);
    expect(status).toHaveAttribute("role", "status");
    expect(alert).toHaveAttribute("role", "alert");
  });

  it("(b) names the team on the bar's buttons when it is not the selected one; Add note for selects it", async () => {
    const api = stubApi();
    await workspace(api);
    await click(row("102B"));
    await screen.findByRole("button", { name: "Crossing the line 0 of 3" });
    await click(screen.getByRole("button", { name: "Major…" }));
    await tapType(/^Crossing the line 0 of 3$/);
    await waitFor(() => expect(statusRegion()).toHaveTextContent("Major Crossing the line, 102B."));
    expect(within(bar()).getByRole("button", { name: "Undo" })).toBeInTheDocument();
    expect(within(bar()).getByRole("button", { name: "Add note" })).toBeInTheDocument();
    await click(row("104D"));
    await screen.findByRole("button", { name: "Crossing the line 0 of 3" });
    expect(within(bar()).getByRole("button", { name: "Undo for 102B" })).toBeInTheDocument();
    await click(within(bar()).getByRole("button", { name: "Add note for 102B" }));
    await waitFor(() => expect(row("102B")).toHaveAttribute("aria-pressed", "true"));
    expect(await screen.findByRole("textbox", { name: "Note" })).toBeInTheDocument();
  });

  it("(d) starts the question's sub line with how far over the limit the team is", async () => {
    const api = stubApi();
    api.record.mockImplementationOnce(async (body: ViolationCreate) => ({
      violation: entry({ id: 60, team_id: body.team_id, type_id: 2, type_label: "Contact" }),
      escalation: { type_id: 2, type_label: "Contact", count: 4, threshold: 2 },
    }));
    await workspace(api, { initialTeamId: 101 });
    await tapType(/^Contact 0 of 2$/);
    await within(bar()).findByRole("button", { name: "Make it a major" });
    const sub = bar().querySelector(".violations-bar__sub") as HTMLElement;
    expect(sub.textContent).toMatch(/^2 over the limit\. /);
  });

  it("(e) hints by layout and mode: nothing in landscape, choose a team when narrow, major mode, inspection", async () => {
    const api = stubApi();
    api.teamInspection.mockRejectedValue(new Error("offline"));
    api.inspectionSettings.mockRejectedValue(new Error("offline"));
    await workspace(api, { width: 1024 });
    expect(statusRegion()).toBeEmptyDOMElement();
    expect(screen.getByText("Tap a team to record.")).toHaveClass("violations-workspace__empty");
    await click(row("101A"));
    await screen.findByRole("button", { name: "Crossing the line 0 of 3" });
    expect(statusRegion()).toHaveTextContent("Tap a type to record a minor for 101A.");
    await click(screen.getByRole("button", { name: "Major…" }));
    expect(statusRegion()).toHaveTextContent("Tap a type to record a major for 101A.");
    await click(screen.getByRole("button", { name: "Cancel" }));
    await click(screen.getByRole("button", { name: /^Inspection/ }));
    await waitFor(() => expect(statusRegion()).toHaveTextContent("Inspection is read-only here."));
    cleanup();
    await workspace(stubApi(), { width: 768 });
    expect(statusRegion()).toHaveTextContent("Tap a team to record.");
  });

  it("(e) shows no hint while a form takes the pad's place, and the hint again once it closes", async () => {
    await workspace(stubApi(), { width: 1024, initialTeamId: 101 });
    await screen.findByRole("button", { name: "Crossing the line 0 of 3" });
    expect(statusRegion()).toHaveTextContent("Tap a type to record a minor for 101A.");
    await click(screen.getByRole("button", { name: "Yellow card…" }));
    expect(statusRegion()).toBeEmptyDOMElement();
    await click(screen.getByRole("button", { name: "Cancel" }));
    expect(statusRegion()).toHaveTextContent("Tap a type to record a minor for 101A.");
    await click(screen.getByRole("button", { name: "+ New type" }));
    expect(statusRegion()).toBeEmptyDOMElement();
    await click(screen.getByRole("button", { name: "Cancel" }));
    await click(screen.getByRole("button", { name: /^Note/ }));
    expect(statusRegion()).toBeEmptyDOMElement();
  });

  it("(f) titles the leave dialog, focuses Stay first and hides the bar's own question buttons meanwhile", async () => {
    const api = stubApi();
    api.record.mockImplementationOnce(async (body: ViolationCreate) => ({
      violation: entry({ id: 60, team_id: body.team_id }),
      escalation: CROSSING_3,
    }));
    const { ref } = await workspace(api, { source: { ...MATCH, matchLabel: "Q1" } as WorkspaceSource, initialTeamId: 103 });
    await tapType(/^Crossing the line 2 of 3$/);
    await within(bar()).findByRole("button", { name: "Make it a major" });
    act(() => ref.current?.requestLeave(vi.fn()));
    const dialog = screen.getByRole("alertdialog", { name: "Leave Q1?" });
    expect(within(dialog).getByRole("heading", { level: 2, name: "Leave Q1?" })).toHaveAttribute("id", "violations-leave-title");
    expect(dialog).toHaveAccessibleDescription("Crossing the line for 103C is at 3/3. Make it a major?");
    const buttons = within(dialog).getAllByRole("button");
    expect(buttons.map((b) => b.textContent)).toEqual(["Stay", "Keep as minor", "Make it a major"]);
    expect(buttons[0]).toHaveFocus();
    expect(buttons[0]).toHaveClass("violations-btn", "violations-btn--safe");
    expect(within(bar()).queryAllByRole("button")).toHaveLength(0);
    expect(alertRegion()).toHaveTextContent("3rd Crossing the line for 103C. Make it a major?");
    await click(buttons[0]);
    expect(within(bar()).getByRole("button", { name: "Make it a major" })).toBeInTheDocument();
  });

  it("(f) titles the leave dialog Leave? for the Teams view", async () => {
    const api = stubApi();
    api.record.mockImplementationOnce(async (body: ViolationCreate) => ({
      violation: entry({ id: 60, team_id: body.team_id }),
      escalation: CROSSING_3,
    }));
    const source: WorkspaceSource = { kind: "teams", teams: TEAMS, totals: new Map() };
    const { ref } = await workspace(api, { source, initialTeamId: 103 });
    await tapType(/^Crossing the line 2 of 3$/);
    await within(bar()).findByRole("button", { name: "Make it a major" });
    act(() => ref.current?.requestLeave(vi.fn()));
    expect(screen.getByRole("alertdialog", { name: "Leave?" })).toBeInTheDocument();
  });

  it("(g) clamps a long message to one line and keeps the full text in its title", async () => {
    const label = "A very long violation type label that goes on".padEnd(60, "!");
    const api = stubApi();
    api.listTypes.mockResolvedValue([{ ...TYPES[0], label }]);
    await workspace(api, { initialTeamId: 101 });
    await click(await screen.findByRole("button", { name: `${label} 0 of 3` }));
    await waitFor(() => expect(statusRegion()).toHaveTextContent("Recorded"));
    const text = statusRegion().querySelector(".violations-bar__text") as HTMLElement;
    expect(text).toHaveAttribute("title", `Recorded ${label} for 101A.`);
  });

  it("(h) Add note for a team no longer in the list does nothing", async () => {
    const api = stubApi();
    const source: WorkspaceSource = { kind: "teams", teams: TEAMS, totals: new Map() };
    const { update } = await workspace(api, { source });
    await click(row("102B"));
    await screen.findByRole("button", { name: "Crossing the line 0 of 3" });
    await click(screen.getByRole("button", { name: "Major…" }));
    await tapType(/^Crossing the line 0 of 3$/);
    await waitFor(() => expect(statusRegion()).toHaveTextContent("Major Crossing the line, 102B."));
    await click(row("104D"));
    await screen.findByRole("button", { name: "Crossing the line 0 of 3" });
    await update({ source: { ...source, teams: TEAMS.filter((team) => team.id !== 102) } });
    await click(within(bar()).getByRole("button", { name: "Add note for 102B" }));
    expect(row("104D")).toHaveAttribute("aria-pressed", "true");
    expect(screen.queryByRole("textbox", { name: "Note" })).toBeNull();
    expect(screen.getByRole("heading", { level: 2, name: "104D Byte Force" })).toBeInTheDocument();
  });
});
