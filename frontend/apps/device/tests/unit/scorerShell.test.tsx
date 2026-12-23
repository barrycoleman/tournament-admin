import { act, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import i18n from "i18next";
import "../../src/i18nSetup";
import type { FinalsBracket } from "../../src/display/api";
import { createEventBus } from "../../src/display/events";
import { ScorerApp } from "../../src/scorer/ScorerApp";
import { applyStoredLanguage } from "../../src/language";

// A stand-in teamwork flow that reports busy or idle on demand, so the shell's
// "wait until idle" rule can be driven from the test, and counts its mounts.
const flowMounts = vi.hoisted(() => ({ count: 0 }));
// A stand-in open violations view: its handle holds the leave it was asked for.
const heldLeave = vi.hoisted(() => ({ leave: null as (() => void) | null }));
vi.mock("../../src/scorer/TeamworkFlow", async () => {
  const { useEffect, useState } = await import("react");
  const { useWorkspaceLeaveRef } = await import("../../src/scorer/violationsLeave");
  return { TeamworkFlow: FakeFlow };
  function FakeWorkspace() {
    const ref = useWorkspaceLeaveRef();
    const [asking, setAsking] = useState(false);
    useEffect(
      () =>
        ref({
          requestLeave: (leave) => {
            heldLeave.leave = leave;
            setAsking(true);
          },
          stepBack: () => false,
        }) ?? undefined,
      [ref]
    );
    return <p>{asking ? "leave question" : "violations open"}</p>;
  }
  function FakeFlow({
    sessionId,
    field,
    onIdleChange,
    onUnsavedChange,
  }: {
    sessionId: number;
    field: { name: string } | null;
    onIdleChange: (idle: boolean) => void;
    onUnsavedChange?: (unsaved: boolean) => void;
  }) {
    useEffect(() => {
      flowMounts.count += 1;
    }, []);
    const [violations, setViolations] = useState(false);
    return (
      <div data-testid="teamwork-flow">
        <button type="button" onClick={() => setViolations(true)}>
          violations
        </button>
        {violations && <FakeWorkspace />}
        <span data-testid="flow-session">{sessionId}</span>
        <span data-testid="flow-field">{field?.name ?? "roaming"}</span>
        <button type="button" onClick={() => onIdleChange(false)}>
          busy
        </button>
        <button type="button" onClick={() => onIdleChange(true)}>
          free
        </button>
        <button type="button" onClick={() => onUnsavedChange?.(true)}>
          unsaved
        </button>
      </div>
    );
  }
});

beforeEach(() => localStorage.clear());
afterEach(async () => {
  vi.restoreAllMocks();
  localStorage.clear();
  await i18n.changeLanguage("en");
});

const FIELDS: Record<number, { id: number; field_set_id: number; name: string }[]> = {
  1: [
    { id: 12, field_set_id: 1, name: "Field 2" },
    { id: 11, field_set_id: 1, name: "Field 1" },
    { id: 21, field_set_id: 2, name: "Skills A" },
    { id: 13, field_set_id: 3, name: "Field 3" },
  ],
  2: [{ id: 31, field_set_id: 4, name: "Field 9" }],
};
const SETS: Record<number, { id: number; session_id: number; name: string; division_id: null; purpose: string }[]> = {
  1: [
    { id: 1, session_id: 1, name: "Main arena", division_id: null, purpose: "teamwork" },
    { id: 2, session_id: 1, name: "Skills corner", division_id: null, purpose: "skills" },
    { id: 3, session_id: 1, name: "Side arena", division_id: null, purpose: "teamwork" },
  ],
  2: [{ id: 4, session_id: 2, name: "Hall", division_id: null, purpose: "teamwork" }],
};

const team = (id: number, number: string) => ({
  id, number, name: `Team ${number}`, division_id: null, city: null, state: null, country: null,
});

function selectingBracket(): FinalsBracket {
  return {
    id: 5, session_id: 1, division_id: null, field_set_id: 1, format: "single_elimination", bracket_size: 4,
    status: "selecting_alliances", alliance_selection: "captain_pick", alliances: [], runs: [], results: [], matchups: [],
    selection: {
      captain_team_id: 1, invitable_team_ids: [2], declined_team_ids: [], pending_team_id: null,
      alliances_formed: 0, alliances_target: 2, last_step: null,
    },
  };
}

type Binding = { field_id: number; field_name: string } | null;

function serve(opts: { session?: number | null; binding?: Binding; finals?: FinalsBracket[]; failDelete?: boolean } = {}) {
  const state = {
    session: opts.session === undefined ? 1 : opts.session,
    binding: (opts.binding ?? null) as Binding,
    finals: opts.finals ?? [],
  };
  const writes: { method: string; url: string; body: unknown }[] = [];
  const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status });
  const spy = vi.spyOn(globalThis, "fetch").mockImplementation(async (input, init) => {
    const url = String(input);
    const method = init?.method ?? "GET";
    if (url === "/api/devices/me/binding") {
      if (method === "PUT") {
        const body = JSON.parse(String(init!.body)) as { field_id: number };
        writes.push({ method, url, body });
        const field = Object.values(FIELDS).flat().find((f) => f.id === body.field_id)!;
        state.binding = { field_id: field.id, field_name: field.name };
        return json(state.binding);
      }
      if (method === "DELETE") {
        writes.push({ method, url, body: undefined });
        if (opts.failDelete) return json({ detail: "Not now" }, 409);
        state.binding = null;
        return new Response(null, { status: 204 });
      }
      return json(state.binding);
    }
    if (url === "/api/event") return json({ id: 1, name: "E", active_session_id: state.session, game_plugin_name: null });
    const fieldsMatch = /^\/api\/fields\?session_id=(\d+)$/.exec(url);
    if (fieldsMatch) return json(FIELDS[Number(fieldsMatch[1])] ?? []);
    const setsMatch = /^\/api\/field-sets\?session_id=(\d+)$/.exec(url);
    if (setsMatch) return json(SETS[Number(setsMatch[1])] ?? []);
    if (url.startsWith("/api/finals?")) return json(state.finals);
    if (url === "/api/teams") return json([team(1, "101A"), team(2, "102B")]);
    if (url === "/api/divisions") return json([]);
    if (url.startsWith("/api/rankings?")) return json([]);
    return json({ detail: "Not found" }, 404);
  });
  return { state, writes, spy };
}

function renderScorer() {
  const bus = createEventBus();
  const view = render(
    <ScorerApp accessToken="tok" device={{ id: 7, name: "Tablet 1", role: "scorer", status: "active" }} bus={bus} unreachable={false} />
  );
  return { bus, ...view };
}

const fieldButton = () => screen.getByTestId("scorer-field-button");
const reads = (spy: { mock: { calls: unknown[][] } }, url: string) =>
  spy.mock.calls.filter(([u, i]) => String(u) === url && ((i as RequestInit | undefined)?.method ?? "GET") === "GET").length;
/** Lets settled reads render. */
const flush = () => act(async () => {});

describe("Scorer shell: the field question", () => {
  it("lists teamwork fields by set, then skills fields, then I move around", async () => {
    serve();
    renderScorer();
    const question = await screen.findByTestId("field-question");
    expect(within(question).getByRole("heading", { level: 1 })).toHaveTextContent("Which field are you on?");
    const headings = within(question)
      .getAllByRole("heading")
      .map((h) => h.textContent);
    expect(headings).toEqual(["Which field are you on?", "Teamwork fields", "Main arena", "Side arena", "Skills fields", "Skills corner"]);
    const buttons = within(question)
      .getAllByRole("button")
      .map((b) => b.textContent);
    expect(buttons).toEqual(["Field 1", "Field 2", "Field 3", "Skills A", "I move around (no field)"]);
    expect(screen.queryByTestId("scorer-field-button")).not.toBeInTheDocument();
  });

  it("picking a field binds it and shows its name in the top bar", async () => {
    const { writes } = serve();
    renderScorer();
    fireEvent.click(await screen.findByRole("button", { name: "Field 2" }));
    expect(await screen.findByTestId("teamwork-flow")).toBeInTheDocument();
    expect(writes).toEqual([{ method: "PUT", url: "/api/devices/me/binding", body: { field_id: 12 } }]);
    expect(fieldButton()).toHaveTextContent("Field 2 ▾");
    expect(screen.getByTestId("flow-field")).toHaveTextContent("Field 2");
    expect(screen.queryByTestId("field-question")).not.toBeInTheDocument();
  });

  it("a skills field opens the skills flow", async () => {
    serve();
    renderScorer();
    fireEvent.click(await screen.findByRole("button", { name: "Skills A" }));
    expect(await screen.findByTestId("skills-flow")).toBeInTheDocument();
    expect(fieldButton()).toHaveTextContent("Skills A ▾");
  });

  it("I move around sets the session's flag, and a reload goes straight to All fields", async () => {
    const { writes } = serve();
    const first = renderScorer();
    fireEvent.click(await screen.findByRole("button", { name: "I move around (no field)" }));
    expect(await screen.findByTestId("teamwork-flow")).toBeInTheDocument();
    expect(fieldButton()).toHaveTextContent("All fields ▾");
    expect(screen.getByTestId("flow-field")).toHaveTextContent("roaming");
    expect(localStorage.getItem("scorer.roaming.1")).not.toBeNull();
    expect(writes).toEqual([]);
    first.unmount();

    renderScorer();
    expect(await screen.findByTestId("scorer-field-button")).toHaveTextContent("All fields ▾");
    expect(screen.queryByTestId("field-question")).not.toBeInTheDocument();
  });

  it("choosing a field after roaming clears the flag; roaming with a binding clears the binding", async () => {
    localStorage.setItem("scorer.roaming.1", "1");
    const { writes } = serve();
    renderScorer();
    fireEvent.click(await screen.findByTestId("scorer-field-button"));
    fireEvent.click(await screen.findByRole("button", { name: "Field 1" }));
    await waitFor(() => expect(fieldButton()).toHaveTextContent("Field 1 ▾"));
    expect(localStorage.getItem("scorer.roaming.1")).toBeNull();

    fireEvent.click(fieldButton());
    fireEvent.click(await screen.findByRole("button", { name: "I move around (no field)" }));
    await waitFor(() => expect(fieldButton()).toHaveTextContent("All fields ▾"));
    expect(writes.map((w) => w.method)).toEqual(["PUT", "DELETE"]);
  });

  it("keeps no roaming flag when clearing the binding fails", async () => {
    serve({ binding: { field_id: 11, field_name: "Field 1" }, failDelete: true });
    renderScorer();
    fireEvent.click(await screen.findByTestId("scorer-field-button"));
    fireEvent.click(await screen.findByRole("button", { name: "I move around (no field)" }));
    expect(await screen.findByText("That did not go through. Try again.")).toBeInTheDocument();
    expect(localStorage.getItem("scorer.roaming.1")).toBeNull();
    expect(screen.getByTestId("field-question")).toBeInTheDocument();
  });

  it("a bound tablet skips the question", async () => {
    serve({ binding: { field_id: 13, field_name: "Field 3" } });
    renderScorer();
    expect(await screen.findByTestId("teamwork-flow")).toBeInTheDocument();
    expect(fieldButton()).toHaveTextContent("Field 3 ▾");
  });

  it("starts the flow afresh when the binding moves to another field while idle", async () => {
    const { state } = serve({ binding: { field_id: 11, field_name: "Field 1" } });
    const { bus } = renderScorer();
    await screen.findByTestId("teamwork-flow");
    const mounted = flowMounts.count;
    state.binding = { field_id: 12, field_name: "Field 2" };
    act(() => bus.emit({ event: "scorer_binding_changed", data: { device_id: 7 } }));
    await waitFor(() => expect(screen.getByTestId("flow-field")).toHaveTextContent("Field 2"));
    expect(flowMounts.count).toBe(mounted + 1);
  });

  it("asks again when the binding is cleared while the flow is idle", async () => {
    const { state } = serve({ binding: { field_id: 11, field_name: "Field 1" } });
    const { bus } = renderScorer();
    await screen.findByTestId("teamwork-flow");
    state.binding = null;
    act(() => bus.emit({ event: "scorer_binding_changed", data: { device_id: 7 } }));
    expect(await screen.findByTestId("field-question")).toBeInTheDocument();
    expect(screen.queryByTestId("teamwork-flow")).not.toBeInTheDocument();
  });

  it("waits for the flow to be idle before asking after the binding is cleared", async () => {
    const { state, spy } = serve({ binding: { field_id: 11, field_name: "Field 1" } });
    const { bus } = renderScorer();
    await screen.findByTestId("teamwork-flow");
    fireEvent.click(screen.getByRole("button", { name: "busy" }));
    state.binding = null;
    const bindingReads = () => spy.mock.calls.filter(([u, i]) => String(u) === "/api/devices/me/binding" && (i?.method ?? "GET") === "GET").length;
    const before = bindingReads();
    act(() => bus.emit({ event: "scorer_binding_changed", data: { device_id: 7 } }));
    await waitFor(() => expect(bindingReads()).toBeGreaterThan(before));
    await flush();
    expect(screen.getByTestId("teamwork-flow")).toBeInTheDocument();
    expect(fieldButton()).toHaveTextContent("Field 1 ▾");
    expect(screen.queryByTestId("field-question")).not.toBeInTheDocument();

    fireEvent.click(screen.getByRole("button", { name: "free" }));
    expect(await screen.findByTestId("field-question")).toBeInTheDocument();
    expect(screen.queryByTestId("teamwork-flow")).not.toBeInTheDocument();
  });

  it("waits for the flow to be idle before asking for the new session's field", async () => {
    const { state, spy } = serve({ binding: { field_id: 11, field_name: "Field 1" } });
    const { bus } = renderScorer();
    await screen.findByTestId("teamwork-flow");
    fireEvent.click(screen.getByRole("button", { name: "busy" }));
    state.session = 2;
    state.binding = null;
    const eventReads = reads(spy, "/api/event");
    act(() => bus.emit({ event: "active_session_changed", data: { session_id: 2 } }));
    await waitFor(() => expect(reads(spy, "/api/event")).toBeGreaterThan(eventReads));
    await waitFor(() => expect(reads(spy, "/api/fields?session_id=2")).toBe(1));
    await waitFor(() => expect(reads(spy, "/api/field-sets?session_id=2")).toBe(1));
    await flush();
    expect(screen.getByTestId("teamwork-flow")).toBeInTheDocument();
    expect(screen.getByTestId("flow-session")).toHaveTextContent("1");
    expect(screen.queryByTestId("field-question")).not.toBeInTheDocument();

    fireEvent.click(screen.getByRole("button", { name: "free" }));
    const question = await screen.findByTestId("field-question");
    expect(within(question).getByRole("button", { name: "Field 9" })).toBeInTheDocument();
  });

  it("waits for the flow to be idle before showing the waiting screen when the session ends", async () => {
    const { state, spy } = serve({ binding: { field_id: 11, field_name: "Field 1" } });
    const { bus } = renderScorer();
    await screen.findByTestId("teamwork-flow");
    fireEvent.click(screen.getByRole("button", { name: "busy" }));
    state.session = null;
    const eventReads = reads(spy, "/api/event");
    act(() => bus.emit({ event: "active_session_changed", data: { session_id: null } }));
    await waitFor(() => expect(reads(spy, "/api/event")).toBeGreaterThan(eventReads));
    await flush();
    expect(screen.getByTestId("teamwork-flow")).toBeInTheDocument();
    expect(screen.queryByText("Waiting for the organiser to start a session")).not.toBeInTheDocument();

    fireEvent.click(screen.getByRole("button", { name: "free" }));
    expect(await screen.findByText("Waiting for the organiser to start a session")).toBeInTheDocument();
  });

  it("waits for the organiser when there is no active session", async () => {
    serve({ session: null });
    renderScorer();
    expect(await screen.findByText("Waiting for the organiser to start a session")).toBeInTheDocument();
    expect(screen.queryByTestId("field-question")).not.toBeInTheDocument();
  });

  it("keeps the picking screen first while a bracket is selecting", async () => {
    serve({ binding: { field_id: 11, field_name: "Field 1" }, finals: [selectingBracket()] });
    renderScorer();
    expect(await screen.findByTestId("picking-screen")).toBeInTheDocument();
    expect(screen.queryByTestId("teamwork-flow")).not.toBeInTheDocument();
    expect(screen.queryByTestId("field-question")).not.toBeInTheDocument();
  });
});

describe("Scorer shell: the gear menu", () => {
  it("holds My field, the language switch and the device name", async () => {
    serve({ binding: { field_id: 11, field_name: "Field 1" } });
    renderScorer();
    await screen.findByTestId("teamwork-flow");
    const gear = screen.getByRole("button", { name: "Settings" });
    expect(gear).toHaveAttribute("aria-expanded", "false");
    fireEvent.click(gear);
    expect(gear).toHaveAttribute("aria-expanded", "true");
    const menu = screen.getByTestId("scorer-menu");
    expect(within(menu).getByText("Tablet 1")).toBeVisible();
    expect(within(menu).getByText("Scorer")).toBeVisible();

    fireEvent.click(within(menu).getByRole("button", { name: "中文" }));
    await waitFor(() => expect(screen.getByRole("button", { name: "设置" })).toBeInTheDocument());

    fireEvent.click(within(screen.getByTestId("scorer-menu")).getByRole("button", { name: "我的场地" }));
    expect(await screen.findByTestId("field-question")).toBeInTheDocument();
    expect(screen.getByText("你在哪个场地？")).toBeInTheDocument();
  });

  it("keeps the chosen language after a reload", async () => {
    serve({ binding: { field_id: 11, field_name: "Field 1" } });
    const first = renderScorer();
    await screen.findByTestId("teamwork-flow");
    fireEvent.click(screen.getByRole("button", { name: "Settings" }));
    fireEvent.click(within(screen.getByTestId("scorer-menu")).getByRole("button", { name: "中文" }));
    await waitFor(() => expect(screen.getByRole("button", { name: "设置" })).toBeInTheDocument());
    expect(localStorage.getItem("device.language")).toBe("zh");
    first.unmount();

    // A reload starts i18n afresh in English, then applies the stored choice.
    await i18n.changeLanguage("en");
    await applyStoredLanguage();
    renderScorer();
    expect(await screen.findByRole("button", { name: "设置" })).toBeInTheDocument();
  });

  it("closes the menu on a tap outside it and on Escape, but not on a tap inside", async () => {
    serve({ binding: { field_id: 11, field_name: "Field 1" } });
    renderScorer();
    await screen.findByTestId("teamwork-flow");
    const gear = screen.getByRole("button", { name: "Settings" });
    fireEvent.click(gear);
    fireEvent.pointerDown(within(screen.getByTestId("scorer-menu")).getByText("Tablet 1"));
    expect(gear).toHaveAttribute("aria-expanded", "true");
    fireEvent.pointerDown(screen.getByTestId("teamwork-flow"));
    expect(gear).toHaveAttribute("aria-expanded", "false");
    expect(screen.getByTestId("scorer-menu")).not.toBeVisible();

    fireEvent.click(gear);
    expect(gear).toHaveAttribute("aria-expanded", "true");
    fireEvent.keyDown(document, { key: "Escape" });
    expect(gear).toHaveAttribute("aria-expanded", "false");
  });

  it("Skills… asks for a skills field only, and picking one binds it and opens the skills flow", async () => {
    const { writes } = serve();
    renderScorer();
    fireEvent.click(await screen.findByRole("button", { name: "I move around (no field)" }));
    await screen.findByTestId("teamwork-flow");
    fireEvent.click(screen.getByRole("button", { name: "busy" }));
    fireEvent.click(screen.getByRole("button", { name: "Settings" }));
    fireEvent.click(within(screen.getByTestId("scorer-menu")).getByRole("button", { name: "Skills…" }));
    const question = await screen.findByTestId("field-question");
    expect(within(question).getByRole("heading", { level: 1 })).toHaveTextContent("Which skills field are you on?");
    expect(within(question).getAllByRole("button").map((b) => b.textContent)).toEqual(["Skills A", "I move around (no field)"]);
    fireEvent.click(within(question).getByRole("button", { name: "Skills A" }));
    expect(await screen.findByTestId("skills-flow")).toBeInTheDocument();
    expect(writes).toContainEqual({ method: "PUT", url: "/api/devices/me/binding", body: { field_id: 21 } });
    expect(fieldButton()).toHaveTextContent("Skills A ▾");

    // On a skills field the entry is gone; My field asks with every field again.
    fireEvent.click(screen.getByRole("button", { name: "Settings" }));
    const menu = screen.getByTestId("scorer-menu");
    expect(within(menu).queryByRole("button", { name: "Skills…" })).not.toBeInTheDocument();
    fireEvent.click(within(menu).getByRole("button", { name: "My field" }));
    expect(await screen.findByRole("heading", { name: "Which field are you on?" })).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Field 1" })).toBeInTheDocument();
  });

  it("has no Skills… entry when the session has no skills field", async () => {
    serve({ session: 2 });
    renderScorer();
    await screen.findByTestId("field-question");
    fireEvent.click(screen.getByRole("button", { name: "Settings" }));
    expect(within(screen.getByTestId("scorer-menu")).queryByRole("button", { name: "Skills…" })).not.toBeInTheDocument();
  });

  it("My field opens the question even while the flow is busy", async () => {
    serve({ binding: { field_id: 11, field_name: "Field 1" } });
    renderScorer();
    await screen.findByTestId("teamwork-flow");
    fireEvent.click(screen.getByRole("button", { name: "busy" }));
    fireEvent.click(screen.getByRole("button", { name: "Settings" }));
    fireEvent.click(within(screen.getByTestId("scorer-menu")).getByRole("button", { name: "My field" }));
    expect(await screen.findByTestId("field-question")).toBeInTheDocument();
    // The menu closes once an item is chosen.
    expect(screen.getByRole("button", { name: "Settings" })).toHaveAttribute("aria-expanded", "false");
  });

  it("asks an open violations view before changing field, and changes only once it lets go", async () => {
    heldLeave.leave = null;
    serve({ binding: { field_id: 11, field_name: "Field 1" } });
    renderScorer();
    await screen.findByTestId("teamwork-flow");
    fireEvent.click(screen.getByRole("button", { name: "violations" }));
    fireEvent.click(fieldButton());
    expect(heldLeave.leave).not.toBeNull();
    expect(screen.queryByTestId("field-question")).not.toBeInTheDocument();
    act(() => heldLeave.leave!());
    expect(await screen.findByTestId("field-question")).toBeInTheDocument();
  });

  it("a field change with Teams… open closes Teams… first, so the match view's leave question shows", async () => {
    heldLeave.leave = null;
    serve({ binding: { field_id: 11, field_name: "Field 1" } });
    const { container } = renderScorer();
    await screen.findByTestId("teamwork-flow");
    fireEvent.click(screen.getByRole("button", { name: "violations" }));
    fireEvent.click(screen.getByRole("button", { name: "Settings" }));
    fireEvent.click(within(screen.getByTestId("scorer-menu")).getByRole("button", { name: "Teams…" }));
    await screen.findByTestId("teams-violations");
    expect(container.querySelector(".scorer-body--covered")).not.toBeNull();
    fireEvent.click(fieldButton());
    expect(await screen.findByText("leave question")).toBeInTheDocument();
    expect(screen.queryByTestId("teams-violations")).not.toBeInTheDocument();
    expect(container.querySelector(".scorer-body--covered")).toBeNull();
    act(() => heldLeave.leave!());
    expect(await screen.findByTestId("field-question")).toBeInTheDocument();
  });

  it("with Teams… open, unsaved changes are asked about with Teams… closed", async () => {
    serve({ binding: { field_id: 11, field_name: "Field 1" } });
    const { container } = renderScorer();
    await screen.findByTestId("teamwork-flow");
    fireEvent.click(screen.getByRole("button", { name: "busy" }));
    fireEvent.click(screen.getByRole("button", { name: "unsaved" }));
    fireEvent.click(screen.getByRole("button", { name: "Settings" }));
    fireEvent.click(within(screen.getByTestId("scorer-menu")).getByRole("button", { name: "Teams…" }));
    await screen.findByTestId("teams-violations");
    fireEvent.click(fieldButton());
    expect(await screen.findByRole("alertdialog", { name: "Changes not saved yet — leave anyway?" })).toBeInTheDocument();
    expect(screen.queryByTestId("teams-violations")).not.toBeInTheDocument();
    expect(container.querySelector(".scorer-body--covered")).toBeNull();
  });

  it("asks before changing field while the open match has changes not sent yet", async () => {
    serve({ binding: { field_id: 11, field_name: "Field 1" } });
    renderScorer();
    await screen.findByTestId("teamwork-flow");
    fireEvent.click(screen.getByRole("button", { name: "busy" }));
    fireEvent.click(screen.getByRole("button", { name: "unsaved" }));
    fireEvent.click(fieldButton());
    const ask = screen.getByRole("alertdialog", { name: "Changes not saved yet — leave anyway?" });
    fireEvent.click(within(ask).getByRole("button", { name: "Stay" }));
    expect(screen.queryByRole("alertdialog")).not.toBeInTheDocument();
    expect(screen.getByTestId("teamwork-flow")).toBeInTheDocument();
    expect(screen.queryByTestId("field-question")).not.toBeInTheDocument();

    fireEvent.click(screen.getByRole("button", { name: "Settings" }));
    fireEvent.click(within(screen.getByTestId("scorer-menu")).getByRole("button", { name: "My field" }));
    fireEvent.click(within(screen.getByRole("alertdialog")).getByRole("button", { name: "Leave anyway" }));
    expect(await screen.findByTestId("field-question")).toBeInTheDocument();
    expect(screen.queryByRole("alertdialog")).not.toBeInTheDocument();
  });
});
