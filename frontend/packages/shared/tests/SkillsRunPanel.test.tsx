import { beforeEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { ApiError, type ApiRequestOptions } from "../src/api-client";
import type { ScoresheetField } from "../src/scoresheet";
import { TimerButtons, timerSeconds } from "../src/scoring/SkillsRunPanel";
import { SkillsRunPanel, createScoringHub, type ScoringRequest, type SkillsRun, type SkillsSet } from "../src/scoring";
import { t } from "./scoringT";

const AT = "2026-10-19T10:00:00Z";
const SCORE: ScoresheetField = {
  name: "score", label: "Score", data_type: "integer", widget: "counter", min: 0, max: 999, step: 1,
  options: null, icon: null, scope: "team", default: 0,
};
const RUN: SkillsRun = {
  id: 40, field_id: 3, field_set_id: 9, team_id: 7, team_number: "101A", team_name: "Rockets", skills_type: "driver",
  data: { score: 4 }, item_meta: { score: { device_name: "Admin", at: AT } }, version: 1, score: 4,
  follows_set: true, phase: "ended", deadline: null, paused: false, remaining_seconds: 0, count_in_until: null, count_in_remaining: null, ended_early: false,
};

let run: SkillsRun | null;
let setTimer: Partial<SkillsSet["timer"]> = {};
let refuse: Record<string, unknown>;
let request: ReturnType<typeof vi.fn>;

function skillsSet(): SkillsSet {
  return {
    timer: { field_set_id: 9, skills_type: "driver", phase: "ended", deadline: null, paused: false, remaining_seconds: 0, count_in_until: null, count_in_remaining: null, run_seconds: 60, ended_early: false, ...setTimer },
    fields: [{ field_id: 3, name: "Skills 1", run }],
  };
}

beforeEach(() => {
  run = RUN;
  setTimer = {};
  refuse = {};
  request = vi.fn(async (path: string, options?: ApiRequestOptions) => {
    const key = `${options?.method ?? "GET"} ${path}`;
    if (key in refuse) throw refuse[key];
    if (key === "GET /api/field-sets/9/skills") return skillsSet();
    if (key === "GET /api/skills/types/driver/schema") return [SCORE];
    if (key === "PATCH /api/fields/3/skills-run/draft" && run) {
      const changes = (options?.body as { changes: Record<string, number> }).changes;
      run = { ...run, data: { ...run.data, ...changes }, version: run.version + 1 };
      return run;
    }
    if (key === "POST /api/fields/3/skills-run/submit" || key === "DELETE /api/fields/3/skills-run") {
      run = null;
      return undefined;
    }
    return {};
  });
});

function renderPanel() {
  const hub = createScoringHub();
  render(
    <SkillsRunPanel
      fieldId={3}
      fieldSetId={9}
      t={t}
      myDeviceName="Admin"
      socketEvents={{ connected: true, subscribe: hub.subscribe }}
      request={request as unknown as ScoringRequest}
      typeLabel={(key) => (key === "driver" ? "Driver" : key)}
    />
  );
}

describe("SkillsRunPanel", () => {
  it("shows the team, type and timers and sends a change to the run's draft", async () => {
    renderPanel();
    const panel = await screen.findByRole("region", { name: "Skills 1" });
    expect(within(panel).getByText("101A Rockets · Driver")).toBeInTheDocument();
    expect(within(panel).getByText(/Run over · Following the set timer/)).toBeInTheDocument();
    expect(within(panel).getByRole("group", { name: "Field timer" })).toBeInTheDocument();
    fireEvent.click(within(screen.getByRole("group", { name: "Set timer" })).getByRole("button", { name: "Reset timer" }));
    const confirm = screen.getByRole("group", { name: "Reset the set timer? Entries are kept." });
    expect(confirm).toHaveTextContent("Fields affected: 1");
    expect(request).not.toHaveBeenCalledWith("/api/field-sets/9/skills-timer/reset", { method: "POST" });
    fireEvent.click(within(confirm).getByRole("button", { name: "Reset timer" }));
    await waitFor(() => expect(request).toHaveBeenCalledWith("/api/field-sets/9/skills-timer/reset", { method: "POST" }));
    expect(screen.queryByRole("group", { name: "Reset the set timer? Entries are kept." })).not.toBeInTheDocument();
    fireEvent.click(await within(panel).findByRole("button", { name: "Increase Score" }));
    await waitFor(() =>
      expect(request).toHaveBeenCalledWith("/api/fields/3/skills-run/draft", { method: "PATCH", body: { changes: { score: 5 } } })
    );
  });

  it("lists the problems, submits anyway and shows the saved score", async () => {
    refuse["POST /api/fields/3/skills-run/submit"] = new ApiError(422, "", {
      violations: [{ field: "score", message: "Too high." }],
    });
    renderPanel();
    fireEvent.click(await screen.findByRole("button", { name: "Submit" }));
    const problems = await screen.findByRole("alert");
    expect(problems).toHaveTextContent("score: Too high.");
    delete refuse["POST /api/fields/3/skills-run/submit"];
    fireEvent.click(within(problems).getByRole("button", { name: "Submit anyway" }));
    await waitFor(() =>
      expect(request).toHaveBeenCalledWith("/api/fields/3/skills-run/submit", { method: "POST", body: { force: true } })
    );
    expect(await screen.findByText("Saved: 101A Rockets · Driver · 4")).toBeInTheDocument();
    expect(screen.getByText("No run on this field.")).toBeInTheDocument();
  });

  it("asks before ending or resetting the field's own timer", async () => {
    run = { ...RUN, follows_set: false, phase: "running", deadline: "2999-01-01T00:00:00Z" };
    renderPanel();
    const fieldTimer = await screen.findByRole("group", { name: "Field timer" });
    fireEvent.click(within(fieldTimer).getByRole("button", { name: "End" }));
    let confirm = screen.getByRole("group", { name: "End this field's timer?" });
    fireEvent.click(within(confirm).getByRole("button", { name: "Cancel" }));
    expect(screen.queryByRole("group", { name: "End this field's timer?" })).not.toBeInTheDocument();
    expect(request).not.toHaveBeenCalledWith("/api/fields/3/skills-run/end", { method: "POST" });

    fireEvent.click(within(fieldTimer).getByRole("button", { name: "End" }));
    confirm = screen.getByRole("group", { name: "End this field's timer?" });
    fireEvent.click(within(confirm).getByRole("button", { name: "End now" }));
    await waitFor(() => expect(request).toHaveBeenCalledWith("/api/fields/3/skills-run/end", { method: "POST" }));

    fireEvent.click(within(fieldTimer).getByRole("button", { name: "Reset timer" }));
    confirm = screen.getByRole("group", { name: "Reset this field's timer? Entries are kept." });
    fireEvent.click(within(confirm).getByRole("button", { name: "Reset timer" }));
    await waitFor(() => expect(request).toHaveBeenCalledWith("/api/fields/3/skills-run/reset", { method: "POST" }));
  });

  it("shows a readable phase even for one with no translation", async () => {
    run = { ...RUN, phase: "paused_by_ref" as unknown as SkillsRun["phase"] };
    renderPanel();
    expect(await screen.findByText(/Paused by ref · Following the set timer/)).toBeInTheDocument();
  });

  it("discards the run after asking", async () => {
    renderPanel();
    fireEvent.click(await screen.findByRole("button", { name: "Discard" }));
    fireEvent.click(within(screen.getByRole("group", { name: "Discard this run? No attempt is used." })).getByRole("button", { name: "Discard run" }));
    await waitFor(() => expect(request).toHaveBeenCalledWith("/api/fields/3/skills-run", { method: "DELETE" }));
    expect(await screen.findByText("No run on this field.")).toBeInTheDocument();
    expect(screen.queryByText(/^Saved:/)).not.toBeInTheDocument();
  });
});

describe("skills timer in the count-in", () => {
  it("shows the full run length through the count-in", () => {
    const counting = { phase: "countdown" as const, deadline: "2026-10-19T10:01:03Z", paused: false, remaining_seconds: 60, count_in_until: "2026-10-19T10:00:03Z" };
    expect(timerSeconds(counting, null, Date.parse(AT) + 1_000)).toBe(60);
    expect(timerSeconds({ ...counting, paused: true, remaining_seconds: null }, 45, Date.parse(AT))).toBe(45);
  });

  it("counts the run down once count_in_until has passed, without a new read", () => {
    const counting = {
      phase: "countdown" as const,
      deadline: "2026-10-19T10:01:03Z",
      paused: false,
      remaining_seconds: 60,
      count_in_until: "2026-10-19T10:00:03Z",
    };
    expect(timerSeconds(counting, null, Date.parse(AT) + 2_900)).toBe(60);
    expect(timerSeconds(counting, null, Date.parse(AT) + 3_100)).toBeCloseTo(59.9, 5);
    expect(timerSeconds(counting, null, Date.parse("2026-10-19T10:01:04Z"))).toBe(0);
  });

  it("stops showing the count-in on the panel's label and buttons once it has ended", async () => {
    const until = new Date(Date.now() - 500).toISOString();
    const deadline = new Date(Date.now() + 57_500).toISOString();
    const counting = { phase: "countdown" as const, deadline, count_in_until: until, remaining_seconds: 60 };
    run = { ...RUN, ...counting };
    setTimer = { ...counting, paused: false };
    renderPanel();
    const panel = await screen.findByRole("region", { name: "Skills 1" });
    expect(within(panel).getByText(/^Running/)).toBeInTheDocument();
    expect(within(panel).queryByText(/Countdown/i)).not.toBeInTheDocument();
    expect(within(panel).getByTestId("skills-clock").textContent).not.toBe("1:00");
  });

  it("reads Starting with the seconds left in the count-in, and Paused when paused", async () => {
    const counting = { phase: "countdown" as const, deadline: new Date(Date.now() + 62_900).toISOString(), count_in_until: new Date(Date.now() + 2_900).toISOString(), remaining_seconds: 60 };
    run = { ...RUN, ...counting };
    setTimer = { ...counting, paused: false };
    renderPanel();
    const panel = await screen.findByRole("region", { name: "Skills 1" });
    expect(within(panel).getByText(/^Starting… 3/)).toBeInTheDocument();
    cleanup();
    run = { ...RUN, ...counting, paused: true, deadline: null, count_in_until: null, count_in_remaining: 1.5 };
    renderPanel();
    expect(within(await screen.findByRole("region", { name: "Skills 1" })).getByText(/^Paused/)).toBeInTheDocument();
  });

  it("offers Pause or Resume, End and Reset in the count-in, as while running", () => {
    const heads = { end: "End?", reset: "Reset?" };
    const { rerender } = render(<TimerButtons label="Timer" phase="countdown" paused={false} t={t} confirmHeadings={heads} onAction={() => {}} />);
    const names = () => screen.getAllByRole("button").map((b) => b.textContent);
    expect(names()).toEqual(["Pause", "End run", "Reset timer"].map((n) => expect.stringContaining(n.split(" ")[0])));
    rerender(<TimerButtons label="Timer" phase="countdown" paused t={t} confirmHeadings={heads} onAction={() => {}} />);
    expect(screen.getByRole("button", { name: "Resume" })).toBeInTheDocument();
  });
});
