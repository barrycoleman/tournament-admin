import { afterEach, describe, expect, it, vi } from "vitest";
import { act, cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import {
  InspectionReadOnly,
  MatchViolationsView,
  TeamViolationsSheet,
  ViolationMarker,
  createViolationsApi,
  orderTypesByUse,
  type MatchViolationsSummary,
  type ViolationEntry,
  type ViolationType,
  type ViolationsApi,
} from "../src/violations";
import { t } from "./violationsT";

afterEach(cleanup);

const TYPES: ViolationType[] = [
  { id: 1, label: "Crossing the line", threshold: 3, source: "game", archived: false, use_count: 0 },
  { id: 2, label: "Contact", threshold: 2, source: "custom", archived: false, use_count: 0 },
  { id: 3, label: "Delay", threshold: 3, source: "custom", archived: false, use_count: 0 },
];
const TEAM = { id: 7, number: "101A", name: "Rockets" };

function entry(over: Partial<ViolationEntry>): ViolationEntry {
  return {
    id: 1, team_id: 7, level: "minor", type_id: 1, type_label: "Crossing the line", match_id: 5, session_id: 1,
    note: null, recorded_by: "Ref", recorded_at: "2026-12-22T10:00:00Z", can_edit: true, ...over,
  };
}

function stubApi(over: Partial<Record<keyof ViolationsApi, unknown>> = {}): ViolationsApi {
  const api = {
    listTypes: vi.fn().mockResolvedValue(TYPES),
    createType: vi.fn(),
    matchSummary: vi.fn(),
    teamSummaries: vi.fn(),
    listViolations: vi.fn().mockResolvedValue([]),
    record: vi.fn().mockResolvedValue({ violation: entry({ id: 50 }), escalation: null }),
    update: vi.fn().mockResolvedValue(entry({})),
    remove: vi.fn().mockResolvedValue(undefined),
    listNotes: vi.fn().mockResolvedValue([]),
    addNote: vi.fn().mockResolvedValue({}),
    updateNote: vi.fn(),
    removeNote: vi.fn(),
    teamInspection: vi.fn(),
    inspectionSettings: vi.fn(),
    ...over,
  };
  return api as unknown as ViolationsApi;
}

function renderSheet(api: ViolationsApi, extra: { canRecord?: boolean; sessionId?: number | null; onChanged?: () => void } = {}) {
  const onChanged = extra.onChanged ?? vi.fn();
  render(
    <TeamViolationsSheet
      team={TEAM}
      matchId={5}
      sessionId={extra.sessionId === undefined ? 1 : extra.sessionId}
      canRecord={extra.canRecord ?? true}
      api={api}
      onChanged={onChanged}
      onClose={vi.fn()}
      t={t}
      formatTime={(iso) => `at:${iso}`}
    />,
  );
  return { onChanged };
}

describe("ViolationMarker", () => {
  it("renders nothing for all zeros", () => {
    const { container } = render(<ViolationMarker summary={{ yellow_cards: 0, majors: 0, current_minors: 0 }} t={t} />);
    expect(container).toBeEmptyDOMElement();
  });
  it("shows a yellow card glyph when there is a yellow card", () => {
    render(<ViolationMarker summary={{ yellow_cards: 1, majors: 2, current_minors: 3 }} t={t} />);
    expect(screen.getByLabelText("Yellow card")).toBeInTheDocument();
  });
  it("shows a dot with the count otherwise", () => {
    render(<ViolationMarker summary={{ yellow_cards: 0, majors: 1, current_minors: 2 }} t={t} />);
    expect(screen.getByLabelText("3 violations")).toBeInTheDocument();
  });
});

describe("createViolationsApi", () => {
  it("builds the routes", async () => {
    const request = vi.fn().mockResolvedValue([]);
    const api = createViolationsApi(request);
    await api.listViolations({ team_id: 3, level: "minor" });
    await api.teamSummaries([1, 2]);
    await api.teamSummaries();
    await api.record({ team_id: 1, level: "minor", type_id: 2 });
    await api.removeNote(4);
    expect(request.mock.calls.map((c) => [c[0], c[1]])).toEqual([
      ["GET", "/api/violations?team_id=3&level=minor"],
      ["GET", "/api/violations/summary?team_ids=1%2C2"],
      ["GET", "/api/violations/summary"],
      ["POST", "/api/violations"],
      ["DELETE", "/api/team-notes/4"],
    ]);
  });
});

describe("orderTypesByUse", () => {
  it("orders by minor and major entries of the type, then label, ignoring yellow cards", () => {
    const entries = [
      entry({ id: 1, type_id: 3 }),
      entry({ id: 2, type_id: 3, level: "major" }),
      entry({ id: 3, type_id: 2 }),
      entry({ id: 4, type_id: 1, level: "yellow_card" }),
    ];
    expect(orderTypesByUse(TYPES, entries).map((ty) => ty.label)).toEqual(["Delay", "Contact", "Crossing the line"]);
  });
  it("breaks ties by label", () => {
    expect(orderTypesByUse(TYPES, []).map((ty) => ty.label)).toEqual(["Contact", "Crossing the line", "Delay"]);
  });
});

const SUMMARY: MatchViolationsSummary = {
  match_id: 5,
  teams: ["101A", "102B", "103C", "104D"].map((_, i) => ({
    alliance_id: i < 2 ? 1 : 2,
    team_id: 10 + i,
    summary: {
      team_id: 10 + i,
      minors: i === 0 ? [{ type_id: 1, label: "Crossing the line", count: 2, total: 2, threshold: 3 }] : [],
      majors: i === 1 ? [{ type_id: 2, label: "Contact", count: 1 }] : [],
      yellow_cards: i === 2 ? 1 : 0,
      latest_note: i === 0 ? { id: 1, team_id: 10, match_id: 5, text: "Pushed the wall", recorded_by: "Ref", recorded_at: "", updated_at: "", can_edit: true } : null,
      note_count: i === 0 ? 2 : 0,
    },
  })),
};

describe("MatchViolationsView", () => {
  function renderView(canRecord: boolean, onOpenTeam = vi.fn()) {
    render(
      <MatchViolationsView
        matchLabel="Q5" fieldName="Field 1" data={SUMMARY} canRecord={canRecord}
        teamLabels={{ 10: "101A", 11: "102B", 12: "103C", 13: "104D" }}
        onOpenTeam={onOpenTeam} onClose={vi.fn()} t={t}
      />,
    );
    return onOpenTeam;
  }
  it("lists all four teams with counts, majors, notes and a yellow card", () => {
    renderView(true);
    for (const n of ["101A", "102B", "103C", "104D"]) expect(screen.getByText(n)).toBeInTheDocument();
    expect(screen.getByText("Crossing the line 2/3")).toBeInTheDocument();
    expect(screen.getByText("Major Contact x1")).toBeInTheDocument();
    expect(screen.getByText("Pushed the wall")).toBeInTheDocument();
    expect(screen.getByText("(2 notes)")).toBeInTheDocument();
    expect(screen.getByLabelText("Yellow card")).toBeInTheDocument();
  });
  it("labels each alliance group when allianceLabels are given", () => {
    const alliances = [...new Set(SUMMARY.teams.map((row) => row.alliance_id))];
    render(
      <MatchViolationsView
        matchLabel="Q5" fieldName="Field 1" data={SUMMARY} canRecord
        teamLabels={{ 10: "101A", 11: "102B", 12: "103C", 13: "104D" }}
        allianceLabels={{ [alliances[0]]: "RED", [alliances[1]]: "BLUE" }}
        onOpenTeam={vi.fn()} onClose={vi.fn()} t={t}
      />,
    );
    expect(screen.getByText("RED")).toBeInTheDocument();
    expect(screen.getByText("BLUE")).toBeInTheDocument();
  });
  it("shows the add button only when canRecord and opens the team", () => {
    const open = renderView(true);
    fireEvent.click(screen.getByRole("button", { name: "Record for 102B" }));
    expect(open).toHaveBeenCalledWith(11);
  });
  it("hides the add button when canRecord is false", () => {
    renderView(false);
    expect(screen.queryByRole("button", { name: /Record for/ })).toBeNull();
  });
});

describe("TeamViolationsSheet", () => {
  it("records a minor on tap, shows Undo, and Undo removes it", async () => {
    const api = stubApi();
    const { onChanged } = renderSheet(api);
    fireEvent.click(await screen.findByRole("button", { name: /^Crossing the line/ }));
    await waitFor(() => expect(api.record).toHaveBeenCalledWith({ team_id: 7, level: "minor", type_id: 1, match_id: 5 }));
    expect(onChanged).toHaveBeenCalled();
    fireEvent.click(await screen.findByRole("button", { name: "Undo" }));
    await waitFor(() => expect(api.remove).toHaveBeenCalledWith(50));
  });

  it("drops the Undo toast after 5 seconds", async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    try {
      renderSheet(stubApi());
      fireEvent.click(await screen.findByRole("button", { name: /^Crossing the line/ }));
      await screen.findByRole("button", { name: "Undo" });
      await act(async () => { await vi.advanceTimersByTimeAsync(5100); });
      expect(screen.queryByRole("button", { name: "Undo" })).toBeNull();
    } finally {
      vi.useRealTimers();
    }
  });

  it("shows the team's count against the threshold on each type button", async () => {
    const api = stubApi({
      listViolations: vi.fn().mockResolvedValue([
        entry({ id: 5, type_id: 1, recorded_at: "2026-12-22T10:05:00Z" }),
        entry({ id: 4, type_id: 1, recorded_at: "2026-12-22T10:04:00Z" }),
        entry({ id: 3, type_id: 1, level: "major", recorded_at: "2026-12-22T10:03:00Z" }),
        entry({ id: 2, type_id: 1, recorded_at: "2026-12-22T10:02:00Z" }),
        entry({ id: 1, type_id: 2, team_id: 99 }),
      ]),
    });
    renderSheet(api);
    expect(await screen.findByRole("button", { name: "Crossing the line 2/3" })).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Contact 0/2" })).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Delay 0/3" })).toBeInTheDocument();
  });

  it("orders the type buttons by use this event", async () => {
    const api = stubApi({ listViolations: vi.fn().mockResolvedValue([entry({ id: 9, type_id: 3, team_id: 99 })]) });
    renderSheet(api);
    await screen.findByRole("button", { name: /^Delay/ });
    const names = screen.getAllByTestId("violation-type-button").map((b) => b.textContent);
    expect(names).toEqual(["Delay 0/3", "Contact 0/2", "Crossing the line 0/3"]);
  });

  it("prompts on escalation and Make it a major posts the count", async () => {
    const record = vi.fn()
      .mockResolvedValueOnce({ violation: entry({ id: 51 }), escalation: { type_id: 1, type_label: "Crossing the line", count: 3, threshold: 3 } })
      .mockResolvedValueOnce({ violation: entry({ id: 52, level: "major" }), escalation: null });
    const api = stubApi({ record });
    renderSheet(api);
    fireEvent.click(await screen.findByRole("button", { name: /^Crossing the line/ }));
    expect(await screen.findByText("3rd Crossing the line for 101A. Make it a major?")).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "Make it a major" }));
    await waitFor(() =>
      expect(record).toHaveBeenLastCalledWith({ team_id: 7, level: "major", type_id: 1, match_id: 5, escalated_from_count: 3 }),
    );
    await waitFor(() => expect(screen.queryByText(/Make it a major\?/)).toBeNull());
  });

  it("Keep as minor closes the prompt without a write", async () => {
    const record = vi.fn().mockResolvedValue({
      violation: entry({ id: 51 }), escalation: { type_id: 1, type_label: "Crossing the line", count: 3, threshold: 3 },
    });
    renderSheet(stubApi({ record }));
    fireEvent.click(await screen.findByRole("button", { name: /^Crossing the line/ }));
    fireEvent.click(await screen.findByRole("button", { name: "Keep as minor" }));
    expect(screen.queryByText(/Make it a major\?/)).toBeNull();
    expect(record).toHaveBeenCalledTimes(1);
  });

  it("Undo of the escalating minor closes the prompt", async () => {
    const record = vi.fn().mockResolvedValue({
      violation: entry({ id: 51 }), escalation: { type_id: 1, type_label: "Crossing the line", count: 3, threshold: 3 },
    });
    const api = stubApi({ record });
    renderSheet(api);
    fireEvent.click(await screen.findByRole("button", { name: /^Crossing the line/ }));
    await screen.findByText(/Make it a major\?/);
    fireEvent.click(screen.getByRole("button", { name: "Undo" }));
    await waitFor(() => expect(screen.queryByText(/Make it a major\?/)).toBeNull());
    expect(api.remove).toHaveBeenCalledWith(51);
  });

  it("a 409 on Make it a major closes the prompt quietly and refreshes", async () => {
    const conflict = Object.assign(new Error("Already made a major."), { status: 409, body: { detail: "Already made a major." } });
    const record = vi.fn()
      .mockResolvedValueOnce({ violation: entry({ id: 51 }), escalation: { type_id: 1, type_label: "Crossing the line", count: 3, threshold: 3 } })
      .mockRejectedValueOnce(conflict);
    const { onChanged } = renderSheet(stubApi({ record }));
    fireEvent.click(await screen.findByRole("button", { name: /^Crossing the line/ }));
    fireEvent.click(await screen.findByRole("button", { name: "Make it a major" }));
    await waitFor(() => expect(screen.queryByText(/Make it a major\?/)).toBeNull());
    expect(screen.queryByRole("alert")).toBeNull();
    expect(onChanged).toHaveBeenCalledTimes(2);
  });

  it("New type on a 409 records against the returned existing type", async () => {
    const dup = Object.assign(new Error("exists"), { status: 409, body: { detail: "exists", type: TYPES[1] } });
    const api = stubApi({ createType: vi.fn().mockRejectedValue(dup) });
    renderSheet(api);
    fireEvent.click(await screen.findByRole("button", { name: "New type" }));
    fireEvent.change(screen.getByLabelText("Label"), { target: { value: "contact" } });
    fireEvent.click(screen.getByRole("button", { name: "Save" }));
    await waitFor(() => expect(api.record).toHaveBeenCalledWith({ team_id: 7, level: "minor", type_id: 2, match_id: 5 }));
  });

  it("New type saves the type then records a minor", async () => {
    const created: ViolationType = { id: 9, label: "Spinning", threshold: 3, source: "custom", archived: false, use_count: 0 };
    const api = stubApi({ createType: vi.fn().mockResolvedValue(created) });
    renderSheet(api);
    fireEvent.click(await screen.findByRole("button", { name: "New type" }));
    fireEvent.change(screen.getByLabelText("Label"), { target: { value: "Spinning" } });
    fireEvent.click(screen.getByRole("button", { name: "Save" }));
    await waitFor(() => expect(api.createType).toHaveBeenCalledWith({ label: "Spinning" }));
    await waitFor(() => expect(api.record).toHaveBeenCalledWith({ team_id: 7, level: "minor", type_id: 9, match_id: 5 }));
  });

  it("keeps the note when saving fails", async () => {
    const api = stubApi({ record: vi.fn().mockRejectedValue(new Error("offline")) });
    renderSheet(api);
    fireEvent.click(await screen.findByRole("button", { name: "Yellow card..." }));
    fireEvent.change(screen.getByLabelText("Note"), { target: { value: "Argued with the ref" } });
    fireEvent.click(screen.getByRole("button", { name: "Save" }));
    expect(await screen.findByText("Not saved. Try again.")).toBeInTheDocument();
    expect(screen.getByLabelText("Note")).toHaveValue("Argued with the ref");
  });

  it("records a yellow card without a type and a major with one", async () => {
    const api = stubApi();
    renderSheet(api);
    fireEvent.click(await screen.findByRole("button", { name: "Yellow card..." }));
    fireEvent.change(screen.getByLabelText("Note"), { target: { value: "Rude" } });
    fireEvent.click(screen.getByRole("button", { name: "Save" }));
    await waitFor(() => expect(api.record).toHaveBeenCalledWith({ team_id: 7, level: "yellow_card", type_id: null, match_id: 5, note: "Rude" }));
    fireEvent.click(await screen.findByRole("button", { name: "Major..." }));
    fireEvent.change(screen.getByLabelText("Type"), { target: { value: "2" } });
    fireEvent.click(screen.getByRole("button", { name: "Save" }));
    await waitFor(() => expect(api.record).toHaveBeenLastCalledWith({ team_id: 7, level: "major", type_id: 2, match_id: 5, note: null }));
  });

  it("adds a team note", async () => {
    const api = stubApi();
    renderSheet(api);
    fireEvent.click(await screen.findByRole("button", { name: "Add note" }));
    fireEvent.change(screen.getByLabelText("Note"), { target: { value: "Wheel wobbles" } });
    fireEvent.click(screen.getByRole("button", { name: "Save" }));
    await waitFor(() => expect(api.addNote).toHaveBeenCalledWith(7, { text: "Wheel wobbles", match_id: 5 }));
  });

  it("lists the team's history newest first with Edit and Delete only where can_edit", async () => {
    const api = stubApi({
      listViolations: vi.fn().mockResolvedValue([
        entry({ id: 2, type_label: "Contact", type_id: 2, can_edit: true }),
        entry({ id: 1, can_edit: false }),
        entry({ id: 3, team_id: 99, type_label: "Other team" }),
      ]),
    });
    renderSheet(api);
    const history = await screen.findByRole("list", { name: "History" });
    const rows = within(history).getAllByRole("listitem");
    expect(rows).toHaveLength(2);
    expect(rows[0]).toHaveTextContent("Contact");
    expect(within(rows[0]).getByRole("button", { name: "Delete" })).toBeInTheDocument();
    expect(within(rows[1]).queryByRole("button", { name: "Delete" })).toBeNull();
  });

  it("deletes after confirming", async () => {
    const api = stubApi({ listViolations: vi.fn().mockResolvedValue([entry({ id: 2 })]) });
    renderSheet(api);
    fireEvent.click(await screen.findByRole("button", { name: "Delete" }));
    fireEvent.click(screen.getByRole("button", { name: "Yes, delete" }));
    await waitFor(() => expect(api.remove).toHaveBeenCalledWith(2));
  });

  it("read-only sheet has no record buttons or edit controls", async () => {
    const api = stubApi({ listViolations: vi.fn().mockResolvedValue([entry({ id: 2 })]) });
    renderSheet(api, { canRecord: false });
    await screen.findByRole("list", { name: "History" });
    for (const name of [/^Crossing the line/, "Major...", "Yellow card...", "New type", "Add note", "Edit", "Delete"]) {
      expect(screen.queryByRole("button", { name })).toBeNull();
    }
    expect(screen.getByRole("button", { name: "Inspection" })).toBeInTheDocument();
  });

  it("hides Inspection without a session", async () => {
    renderSheet(stubApi(), { sessionId: null });
    await screen.findByRole("button", { name: /^Crossing the line/ });
    expect(screen.queryByRole("button", { name: "Inspection" })).toBeNull();
  });

  it("shows the inspection read-only, or that it is off", async () => {
    const items = [{ key: "a", text: "Fits the box" }, { key: "b", text: "No sharp edges" }];
    const api = stubApi({
      teamInspection: vi.fn().mockResolvedValue({ status: "partial", checked_keys: ["a"], notes: "Check wheels", updated_at: "T1", updated_by: "Ian" }),
      inspectionSettings: vi.fn().mockResolvedValue({ mode: "custom", game_items: null, items }),
    });
    renderSheet(api);
    fireEvent.click(await screen.findByRole("button", { name: "Inspection" }));
    expect(await screen.findByText("Fits the box")).toBeInTheDocument();
    expect(screen.getByText("Check wheels")).toBeInTheDocument();
    expect(api.teamInspection).toHaveBeenCalledWith(1, 7);
  });

  it("says inspection is off", async () => {
    const api = stubApi({
      teamInspection: vi.fn().mockResolvedValue({ status: "not_started", checked_keys: [], notes: "", updated_at: null, updated_by: null }),
      inspectionSettings: vi.fn().mockResolvedValue({ mode: "off", game_items: null, items: [] }),
    });
    renderSheet(api);
    fireEvent.click(await screen.findByRole("button", { name: "Inspection" }));
    expect(await screen.findByText("Inspection is off.")).toBeInTheDocument();
  });
});

describe("InspectionReadOnly", () => {
  it("shows status, ticked and unticked items, notes and who", () => {
    render(
      <InspectionReadOnly
        team={TEAM}
        items={[{ key: "a", text: "Fits the box" }, { key: "b", text: "No sharp edges" }]}
        detail={{ status: "partial", checked_keys: ["a"], notes: "Check wheels", updated_at: "T1", updated_by: "Ian" }}
        t={t}
        formatTime={(iso) => `at:${iso}`}
      />,
    );
    expect(screen.getByText("Partial")).toBeInTheDocument();
    expect(within(screen.getByText("Fits the box").closest("li")!).getByText("Ticked")).toBeInTheDocument();
    expect(within(screen.getByText("No sharp edges").closest("li")!).getByText("Not ticked")).toBeInTheDocument();
    expect(screen.getByText("Check wheels")).toBeInTheDocument();
    expect(screen.getByText("Last saved by Ian at at:T1")).toBeInTheDocument();
  });
});

describe("final review fixes", () => {
  it("a double tap on a type button records once", async () => {
    let finish: (value: unknown) => void = () => {};
    const record = vi.fn().mockImplementation(
      () => new Promise((resolve) => { finish = resolve; }),
    );
    const api = stubApi({ record });
    renderSheet(api);
    const button = await screen.findByRole("button", { name: /^Delay/ });
    fireEvent.click(button);
    fireEvent.click(button);
    expect(record).toHaveBeenCalledTimes(1);
    expect(button).toBeDisabled();
    await act(async () => { finish({ violation: entry({ id: 60 }), escalation: null }); });
    await waitFor(() => expect(screen.getByRole("button", { name: /^Delay/ })).not.toBeDisabled());
  });

  it("disables a form's Save while it saves", async () => {
    let finish: (value: unknown) => void = () => {};
    const record = vi.fn().mockImplementation(() => new Promise((resolve) => { finish = resolve; }));
    const api = stubApi({ record });
    renderSheet(api);
    fireEvent.click(await screen.findByRole("button", { name: "Yellow card..." }));
    const save = screen.getByRole("button", { name: "Save" });
    fireEvent.click(save);
    fireEvent.click(save);
    expect(record).toHaveBeenCalledTimes(1);
    expect(save).toBeDisabled();
    await act(async () => { finish({ violation: entry({ id: 61, level: "yellow_card" }), escalation: null }); });
  });

  it("keeps the type buttons in place after a record changes the ranking", async () => {
    const listViolations = vi.fn()
      .mockResolvedValueOnce([])
      .mockResolvedValue([entry({ id: 70, type_id: 3, type_label: "Delay" })]);
    const api = stubApi({ listViolations });
    renderSheet(api);
    await screen.findByRole("button", { name: /^Delay/ });
    const before = screen.getAllByTestId("violation-type-button").map((b) => b.textContent);
    expect(before).toEqual(["Contact 0/2", "Crossing the line 0/3", "Delay 0/3"]);
    fireEvent.click(screen.getByRole("button", { name: /^Delay/ }));
    await screen.findByRole("button", { name: "Delay 1/3" });
    expect(screen.getAllByTestId("violation-type-button").map((b) => b.textContent)).toEqual([
      "Contact 0/2", "Crossing the line 0/3", "Delay 1/3",
    ]);
  });

  it("appends a new type at the end", async () => {
    const created: ViolationType = { id: 9, label: "Abc", threshold: 3, source: "custom", archived: false, use_count: 0 };
    const listTypes = vi.fn().mockResolvedValueOnce(TYPES).mockResolvedValue([...TYPES, created]);
    const api = stubApi({ listTypes, createType: vi.fn().mockResolvedValue(created) });
    renderSheet(api);
    fireEvent.click(await screen.findByRole("button", { name: "New type" }));
    fireEvent.change(screen.getByLabelText("Label"), { target: { value: "Abc" } });
    fireEvent.click(screen.getByRole("button", { name: "Save" }));
    await screen.findByRole("button", { name: /^Abc/ });
    expect(screen.getAllByTestId("violation-type-button").map((b) => b.textContent?.split(" ")[0])).toEqual([
      "Contact", "Crossing", "Delay", "Abc",
    ]);
  });

  it("on 'That type is archived.' shows the server's words and drops the button", async () => {
    const listTypes = vi.fn().mockResolvedValueOnce(TYPES).mockResolvedValue(TYPES.filter((ty) => ty.id !== 3));
    const record = vi.fn().mockRejectedValue({ status: 422, body: { detail: "That type is archived." } });
    const api = stubApi({ listTypes, record });
    renderSheet(api);
    fireEvent.click(await screen.findByRole("button", { name: /^Delay/ }));
    expect(await screen.findByText("That type is archived.")).toBeInTheDocument();
    expect(screen.queryByText("Not saved. Try again.")).toBeNull();
    await waitFor(() => expect(screen.queryByRole("button", { name: /^Delay/ })).toBeNull());
    expect(screen.getAllByTestId("violation-type-button")).toHaveLength(2);
  });
});

describe("ViolationMarker showCount", () => {
  it("shows the number beside the dot when showCount", () => {
    render(<ViolationMarker summary={{ yellow_cards: 0, majors: 1, current_minors: 2 }} t={t} showCount />);
    expect(screen.getByLabelText("3 violations")).toHaveTextContent("3");
  });
  it("stays a plain dot without showCount", () => {
    render(<ViolationMarker summary={{ yellow_cards: 0, majors: 1, current_minors: 2 }} t={t} />);
    expect(screen.getByLabelText("3 violations")).toHaveTextContent("");
  });
});
