import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { act, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { ApiError, type ApiRequestOptions } from "../src/api-client";
import type { LiveMatch } from "../src/display/types";
import type { RealtimeEvent } from "../src/realtime";
import type { ScoresheetField } from "../src/scoresheet";
import {
  ClockControls,
  LiveScoringPage,
  submitWaitReason,
  createScoringHub,
  type AllianceDraft,
  type LiveScoringPageProps,
  type ScoringAlliance,
  type ScoringMatchFormat,
  type ScoringRequest,
} from "../src/scoring";
import { t } from "./scoringT";

const AT = "2026-10-19T10:00:00Z";
const BALLS: ScoresheetField = {
  name: "balls", label: "Balls", data_type: "integer", widget: "counter", min: 0, max: 10, step: 1,
  options: null, icon: null, scope: "alliance", default: 0,
};
const HEAD_TO_HEAD: ScoringMatchFormat = { game_model: "head_to_head", autonomous_seconds: 15, driver_seconds: 105 };
const ALLIANCES: ScoringAlliance[] = [
  { alliance_id: 11, station: "red", teams: [{ id: 1, number: "101A", name: "Rockets" }] },
  { alliance_id: 12, station: "blue", teams: [{ id: 2, number: "102B", name: "Gears" }] },
];

function liveMatch(overrides: Partial<LiveMatch> = {}): LiveMatch {
  return {
    id: 1, session_id: 5, division_id: null, round_type: "qualification", match_number: 1, label: "Q1",
    field_id: 3, scheduled_time: null, status: "scheduled", phase: "ended",
    phase_deadline: null, paused: false, remaining_seconds_at_pause: null, ended_early: false,
    is_finals: false,
    alliances: [
      { id: 11, station: "red", team_ids: [1] },
      { id: 12, station: "blue", team_ids: [2] },
    ],
    ...overrides,
  };
}

function draft(overrides: Partial<AllianceDraft>): AllianceDraft {
  return { alliance_id: 11, data: {}, teams: [], item_meta: {}, version: 0, score: 0, done: false, done_by: null, ...overrides };
}

let drafts: AllianceDraft[];
let scores: unknown[];
let refuse: Record<string, unknown>;
let submitted: boolean;
let request: ReturnType<typeof vi.fn>;
let hub: ReturnType<typeof createScoringHub>;

beforeEach(() => {
  drafts = [draft({ data: { balls: 2 }, version: 2, score: 2 }), draft({ alliance_id: 12 })];
  scores = [];
  refuse = {};
  submitted = false;
  hub = createScoringHub();
  request = vi.fn(async (path: string, options?: ApiRequestOptions) => {
    const key = `${options?.method ?? "GET"} ${path}`;
    if (key in refuse) throw refuse[key];
    if (key === "GET /api/matches/1/draft") return { match_id: 1, submitted: false, alliances: drafts };
    if (key === "GET /api/scores?session_id=5") return scores;
    if (key === "POST /api/matches/1/submit") {
      if (drafts.some((entry) => entry.version === 0)) {
        const missing = drafts.find((entry) => entry.version === 0)?.alliance_id;
        throw new ApiError(409, `Alliance ${missing} has no draft score.`);
      }
      submitted = true;
      return { match_id: 1, submitted: true, alliances: [] };
    }
    const patch = /^PATCH \/api\/matches\/1\/alliances\/(\d+)\/draft$/.exec(key);
    if (patch) {
      const id = Number(patch[1]);
      const held = drafts.find((entry) => entry.alliance_id === id) ?? draft({ alliance_id: id });
      const body = options?.body as { changes: Record<string, number>; done?: boolean };
      const next = {
        ...held,
        data: { ...held.data, ...body.changes },
        version: held.version + 1,
        done: body.done === true,
        done_by: body.done === true ? "Admin" : null,
      };
      drafts = drafts.map((entry) => (entry.alliance_id === id ? next : entry));
      return next;
    }
    return {};
  });
});

afterEach(() => {
  vi.unstubAllGlobals();
});

function renderPage(
  overrides: {
    match?: LiveMatch;
    format?: ScoringMatchFormat;
    alliances?: ScoringAlliance[];
    schema?: ScoresheetField[];
    extra?: Partial<LiveScoringPageProps>;
  } = {}
) {
  return render(
    <LiveScoringPage
      matchId={1}
      sessionId={5}
      t={t}
      myDeviceName="Admin"
      match={overrides.match ?? liveMatch()}
      alliances={overrides.alliances ?? ALLIANCES}
      schema={overrides.schema ?? [BALLS]}
      matchFormat={overrides.format ?? HEAD_TO_HEAD}
      socketEvents={{ connected: true, subscribe: hub.subscribe }}
      request={request as unknown as ScoringRequest}
      {...overrides.extra}
    />
  );
}

const emit = (event: RealtimeEvent) => act(() => hub.emit(event));

describe("LiveScoringPage", () => {
  it("shows a column per alliance with its teams and score so far, and sends each change at once", async () => {
    renderPage();
    const red = await screen.findByRole("region", { name: "Red" });
    expect(within(red).getByText("101A Rockets")).toBeInTheDocument();
    expect(within(red).getByText("Score so far: 2")).toBeInTheDocument();
    expect(within(screen.getByRole("region", { name: "Blue" })).getByText("102B Gears")).toBeInTheDocument();

    fireEvent.click(within(red).getByRole("button", { name: "Increase Balls" }));
    expect(within(red).getByLabelText("Balls")).toHaveValue("3");
    await waitFor(() =>
      expect(request).toHaveBeenCalledWith("/api/matches/1/alliances/11/draft", { method: "PATCH", body: { changes: { balls: 3 } } })
    );

    fireEvent.click(within(red).getByLabelText("DQ 101A"));
    await waitFor(() =>
      expect(request).toHaveBeenCalledWith("/api/matches/1/alliances/11/draft", {
        method: "PATCH",
        body: { changes: {}, teams: [{ team_id: 1, no_show: false, dq: true }] },
      })
    );
  });

  it("shows another device's change with Changed by", async () => {
    renderPage();
    const blue = await screen.findByRole("region", { name: "Blue" });
    emit({
      event: "score_draft_changed",
      data: {
        match_id: 1,
        ...draft({ alliance_id: 12, data: { balls: 4 }, item_meta: { balls: { device_name: "Tablet B", at: AT } }, version: 1, score: 4 }),
      },
    });
    expect(within(blue).getByLabelText("Balls")).toHaveValue("4");
    expect(within(blue).getByText("Changed by Tablet B")).toBeInTheDocument();
    expect(within(blue).getByText("Score so far: 4")).toBeInTheDocument();
  });

  it("shows the offline banner while a change can't reach the server and blocks Submit", async () => {
    refuse["PATCH /api/matches/1/alliances/11/draft"] = new TypeError("Failed to fetch");
    renderPage();
    const red = await screen.findByRole("region", { name: "Red" });
    fireEvent.click(within(red).getByRole("button", { name: "Increase Balls" }));
    expect(await screen.findByText("Offline, changes not saved yet")).toBeInTheDocument();
    expect(within(red).getByLabelText("Balls")).toHaveValue("3");
    expect(screen.getByRole("button", { name: "Submit" })).toBeDisabled();
  });

  it("lists the plugin's problems per alliance and submits anyway", async () => {
    drafts = [draft({ data: { balls: 2 }, version: 2 }), draft({ alliance_id: 12, data: { balls: 1 }, version: 1 })];
    refuse["POST /api/matches/1/submit"] = new ApiError(422, "", {
      detail: { violations: [{ alliance_id: 12, messages: ["Too many balls"] }] },
    });
    renderPage();
    fireEvent.click(await screen.findByRole("button", { name: "Submit" }));
    const problems = await screen.findByRole("alert");
    expect(problems).toHaveTextContent("Blue: Too many balls");
    delete refuse["POST /api/matches/1/submit"];
    scores = [
      { match_id: 1, alliance_id: 11, score: 2, data: {}, teams: [], saved_at: AT },
      { match_id: 1, alliance_id: 12, score: 1, data: {}, teams: [], saved_at: AT },
    ];
    fireEvent.click(within(problems).getByRole("button", { name: "Submit anyway" }));
    await waitFor(() => expect(request).toHaveBeenCalledWith("/api/matches/1/submit", { method: "POST", body: { force: true } }));
    const saved = await screen.findByRole("region", { name: "Saved" });
    await waitFor(() => expect(saved).toHaveTextContent("Red 101A: 2"));
    expect(saved).toHaveTextContent("Blue 102B: 1");
  });

  it("asks before saving an unscored alliance at zero; Cancel saves nothing, confirming submits", async () => {
    renderPage();
    fireEvent.click(await screen.findByRole("button", { name: "Submit" }));
    const question = await screen.findByRole("alertdialog", { name: "Missing scores" });
    expect(question).toHaveTextContent("Blue 102B has no score. Save it with zero points?");

    fireEvent.click(within(question).getByRole("button", { name: "Cancel" }));
    expect(screen.queryByRole("alertdialog")).not.toBeInTheDocument();
    expect(request).not.toHaveBeenCalledWith("/api/matches/1/alliances/12/draft", expect.anything());
    expect(submitted).toBe(false);
    expect(screen.getByRole("region", { name: "Blue" })).toBeInTheDocument();

    fireEvent.click(screen.getByRole("button", { name: "Submit" }));
    fireEvent.click(
      within(await screen.findByRole("alertdialog", { name: "Missing scores" })).getByRole("button", {
        name: "Save with zero points and submit",
      })
    );
    await waitFor(() =>
      expect(request).toHaveBeenCalledWith("/api/matches/1/alliances/12/draft", { method: "PATCH", body: { changes: { balls: 0 } } })
    );
    expect(await screen.findByRole("region", { name: "Saved" })).toBeInTheDocument();
    expect(submitted).toBe(true);
  });

  it("names every unscored alliance in one question", async () => {
    drafts = [draft({ alliance_id: 11 }), draft({ alliance_id: 12 })];
    renderPage();
    fireEvent.click(await screen.findByRole("button", { name: "Submit" }));
    expect(await screen.findByRole("alertdialog", { name: "Missing scores" })).toHaveTextContent(
      "Red 101A, Blue 102B have no score. Save them with zero points?"
    );
  });

  it("shows Saved with the official scores when another device submits", async () => {
    scores = [
      { match_id: 1, alliance_id: 11, score: 7, data: {}, teams: [], saved_at: AT },
      { match_id: 1, alliance_id: 12, score: 5, data: {}, teams: [], saved_at: AT },
    ];
    renderPage();
    await screen.findByRole("region", { name: "Red" });
    emit({ event: "match_submitted", data: { match_id: 1 } });
    const saved = await screen.findByRole("region", { name: "Saved" });
    await waitFor(() => expect(saved).toHaveTextContent("Red 101A: 7"));
    expect(screen.queryByRole("button", { name: "Submit" })).not.toBeInTheDocument();
  });

  it("says the match is no longer available when it was marked not played", async () => {
    renderPage({ match: liveMatch({ status: "not_played" }) });
    expect(await screen.findByText("This match is no longer available.")).toBeInTheDocument();
  });

  it("scores one shared sheet for a cooperative game, with every team's flags", async () => {
    renderPage({ format: { game_model: "cooperative_score", autonomous_seconds: 0, driver_seconds: 60 } });
    const shared = await screen.findByRole("region", { name: "Shared score" });
    expect(within(shared).getByLabelText("No-show 101A")).toBeInTheDocument();
    expect(within(shared).getByLabelText("No-show 102B")).toBeInTheDocument();
    expect(screen.queryByRole("region", { name: "Red" })).not.toBeInTheDocument();
    fireEvent.click(within(shared).getByLabelText("No-show 102B"));
    await waitFor(() =>
      expect(request).toHaveBeenCalledWith("/api/matches/1/alliances/12/draft", {
        method: "PATCH",
        body: { changes: {}, teams: [{ team_id: 2, no_show: true, dq: false }] },
      })
    );
  });

  it("shows the alliances as tabs on a narrow screen", async () => {
    vi.stubGlobal("matchMedia", (query: string) => ({
      matches: true, media: query, addEventListener: () => {}, removeEventListener: () => {},
    }));
    renderPage();
    expect(await screen.findByRole("region", { name: "Red" })).toBeInTheDocument();
    expect(screen.queryByRole("region", { name: "Blue" })).not.toBeInTheDocument();
    fireEvent.click(screen.getByRole("tab", { name: "Blue" }));
    expect(screen.getByRole("region", { name: "Blue" })).toBeInTheDocument();
  });

  it("names an unknown station readably", async () => {
    renderPage({ alliances: [{ alliance_id: 11, station: "green_team", teams: [{ id: 1, number: "101A", name: "Rockets" }] }] });
    expect(await screen.findByRole("region", { name: "Green team" })).toBeInTheDocument();
  });

  it("posts clock actions for the match", async () => {
    renderPage({ match: liveMatch({ phase: "awaiting_driver", phase_deadline: null }) });
    const clock = await screen.findByRole("region", { name: "Timer" });
    fireEvent.click(within(clock).getByRole("button", { name: "Start driver" }));
    await waitFor(() => expect(request).toHaveBeenCalledWith("/api/matches/1/start-driver", { method: "POST" }));
  });
});

describe("LiveScoringPage review, split view and done marks", () => {
  it("reviews every alliance before submitting; Back returns to editing", async () => {
    renderPage({ extra: { reviewStep: true } });
    await screen.findByRole("region", { name: "Red" });
    expect(screen.queryByRole("button", { name: "Submit" })).not.toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "Review with teams →" }));

    const red = screen.getByRole("region", { name: "Red" });
    expect(within(red).getByText("Balls").nextSibling).toHaveTextContent("2");
    expect(within(red).getByText("Total: 2")).toBeInTheDocument();
    expect(within(screen.getByRole("region", { name: "Blue" })).getByText("102B")).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Increase Balls" })).not.toBeInTheDocument();

    fireEvent.click(screen.getByRole("button", { name: "← Back to edit" }));
    expect(within(screen.getByRole("region", { name: "Red" })).getByRole("button", { name: "Increase Balls" })).toBeInTheDocument();
  });

  it("reports the review opening and closing through onReviewingChange", async () => {
    const onReviewingChange = vi.fn();
    renderPage({ extra: { reviewStep: true, onReviewingChange } });
    fireEvent.click(await screen.findByRole("button", { name: "Review with teams →" }));
    expect(onReviewingChange).toHaveBeenLastCalledWith(true);
    fireEvent.click(screen.getByRole("button", { name: "← Back to edit" }));
    expect(onReviewingChange).toHaveBeenLastCalledWith(false);
  });

  it("submits from the review with Teams agree and asks about an unscored alliance there", async () => {
    renderPage({ extra: { reviewStep: true } });
    fireEvent.click(await screen.findByRole("button", { name: "Review with teams →" }));
    fireEvent.click(screen.getByRole("button", { name: "Teams agree: Submit" }));
    const question = await screen.findByRole("alertdialog", { name: "Missing scores" });
    fireEvent.click(within(question).getByRole("button", { name: "Save with zero points and submit" }));
    expect(await screen.findByRole("region", { name: "Saved" })).toBeInTheDocument();
    expect(request).toHaveBeenCalledWith("/api/matches/1/submit", { method: "POST", body: { force: false } });
  });

  it("shows the stopped-early time on the review", async () => {
    renderPage({
      extra: { reviewStep: true },
      match: liveMatch({ phase: "ended", phase_deadline: null, ended_early: true, remaining_seconds_at_end: 7 }),
    });
    fireEvent.click(await screen.findByRole("button", { name: "Review with teams →" }));
    expect(screen.getByText("Stopped early: 0:07 left")).toBeInTheDocument();
  });

  it("renders only the visible alliances but still merges the hidden one", async () => {
    renderPage({ extra: { visibleAllianceIds: [11], reviewStep: true } });
    await screen.findByRole("region", { name: "Red" });
    expect(screen.queryByRole("region", { name: "Blue" })).not.toBeInTheDocument();
    emit({ event: "score_draft_changed", data: { match_id: 1, ...draft({ alliance_id: 12, data: { balls: 5 }, version: 1, score: 5 }) } });
    fireEvent.click(screen.getByRole("button", { name: "Review with teams →" }));
    expect(within(screen.getByRole("region", { name: "Blue" })).getByText("Total: 5")).toBeInTheDocument();
  });

  it("marks a visible alliance done with an empty change", async () => {
    renderPage({ extra: { visibleAllianceIds: [11], doneMarks: true } });
    await screen.findByRole("region", { name: "Red" });
    expect(screen.getByText("Red: scoring…")).toBeInTheDocument();
    expect(screen.getByText("Blue: scoring…")).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Blue done" })).not.toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "Red done" }));
    await waitFor(() =>
      expect(request).toHaveBeenCalledWith("/api/matches/1/alliances/11/draft", { method: "PATCH", body: { changes: {}, done: true } })
    );
    expect(await screen.findByText("Red done ✓")).toBeInTheDocument();
  });

  it("follows another device's done mark from the live event", async () => {
    drafts = [draft({ data: { balls: 2 }, version: 2 }), draft({ alliance_id: 12, data: { balls: 1 }, version: 3, done: true, done_by: "Tablet B" })];
    renderPage({ extra: { visibleAllianceIds: [11], doneMarks: true } });
    expect(await screen.findByText("Blue done ✓")).toBeInTheDocument();
    emit({
      event: "score_draft_changed",
      data: { match_id: 1, ...draft({ alliance_id: 12, data: { balls: 2 }, version: 4, done: false, done_by: null }) },
    });
    expect(screen.getByText("Blue: scoring…")).toBeInTheDocument();
    expect(screen.queryByText("Blue done ✓")).not.toBeInTheDocument();
  });

  it("asks before submitting while an alliance isn't marked done", async () => {
    drafts = [draft({ data: { balls: 2 }, version: 2, done: true, done_by: "Admin" }), draft({ alliance_id: 12, data: { balls: 1 }, version: 1 })];
    renderPage({ extra: { visibleAllianceIds: [11], doneMarks: true, reviewStep: true } });
    fireEvent.click(await screen.findByRole("button", { name: "Review with teams →" }));
    fireEvent.click(screen.getByRole("button", { name: "Teams agree: Submit" }));
    const warning = screen.getByRole("alertdialog", { name: "Not marked done" });
    expect(warning).toHaveTextContent("Blue isn't marked done. Submit anyway?");
    expect(request).not.toHaveBeenCalledWith("/api/matches/1/submit", expect.anything());

    fireEvent.click(within(warning).getByRole("button", { name: "Cancel" }));
    expect(screen.queryByRole("alertdialog")).not.toBeInTheDocument();

    fireEvent.click(screen.getByRole("button", { name: "Teams agree: Submit" }));
    fireEvent.click(within(screen.getByRole("alertdialog", { name: "Not marked done" })).getByRole("button", { name: "Submit anyway" }));
    expect(await screen.findByRole("region", { name: "Saved" })).toBeInTheDocument();
  });

  it("calls onSubmitted once when another device submits", async () => {
    const onSubmitted = vi.fn();
    renderPage({ extra: { onSubmitted } });
    await screen.findByRole("region", { name: "Red" });
    emit({ event: "match_submitted", data: { match_id: 1 } });
    await screen.findByRole("region", { name: "Saved" });
    emit({ event: "match_submitted", data: { match_id: 1 } });
    await waitFor(() => expect(request).toHaveBeenCalledWith("/api/scores?session_id=5", undefined));
    expect(onSubmitted).toHaveBeenCalledTimes(1);
  });
});

describe("LiveScoringPage station classes and done tags", () => {
  it("gives red and blue columns a station class, and a cooperative sheet none", async () => {
    renderPage();
    expect(await screen.findByRole("region", { name: "Red" })).toHaveClass("scoring__column", "scoring__column--red");
    expect(screen.getByRole("region", { name: "Blue" })).toHaveClass("scoring__column--blue");
    expect(screen.getByRole("region", { name: "Red" }).querySelector("header.scoring__column-head h2")).not.toBeNull();
    expect(screen.getByRole("region", { name: "Red" }).querySelector("header.scoring__column-head .scoring__total")).not.toBeNull();
  });

  it("a cooperative shared sheet has no station class and no tag", async () => {
    renderPage({
      format: { game_model: "cooperative_score", autonomous_seconds: 0, driver_seconds: 60 },
      extra: { doneMarks: true },
    });
    const sheet = await screen.findByRole("region", { name: "Shared score" });
    expect(sheet.className).toBe("panel scoring__column");
    expect(document.querySelector(".scoring__done-tag")).toBeNull();
  });

  it("split view puts the visible alliance's tag in its column and lists only the hidden alliance", async () => {
    renderPage({ extra: { visibleAllianceIds: [11], doneMarks: true } });
    const red = await screen.findByRole("region", { name: "Red" });
    expect(red.querySelector(".scoring__column-head .scoring__done-tag")).toHaveTextContent("Red: scoring…");
    const list = document.querySelector(".scoring__done-states") as HTMLElement;
    expect(within(list).getByText("Blue: scoring…")).toBeInTheDocument();
    expect(within(list).queryByText(/Red/)).toBeNull();
  });

  it("the admin default render has no tags and no list", async () => {
    renderPage();
    await screen.findByRole("region", { name: "Red" });
    expect(document.querySelector(".scoring__done-tag")).toBeNull();
    expect(document.querySelector(".scoring__done-states")).toBeNull();
  });

  it("the review keeps the full list of both alliances", async () => {
    renderPage({ extra: { visibleAllianceIds: [11], doneMarks: true, reviewStep: true } });
    fireEvent.click(await screen.findByRole("button", { name: "Review with teams →" }));
    const list = document.querySelector(".scoring__done-states") as HTMLElement;
    expect(within(list).getByText("Red: scoring…")).toBeInTheDocument();
    expect(within(list).getByText("Blue: scoring…")).toBeInTheDocument();
  });
});

describe("LiveScoringPage done marks, fix round", () => {
  it("doneHeader alone shows no done tags until an alliance is done, then tags every column, with no done button and no Submit check", async () => {
    drafts = [draft({ data: { balls: 2 }, version: 2 }), draft({ alliance_id: 12, data: { balls: 1 }, version: 1 })];
    renderPage({ extra: { doneHeader: true } });
    await screen.findByRole("region", { name: "Blue" });
    expect(document.querySelector(".scoring__done-tag")).toBeNull();
    expect(document.querySelector(".scoring__done-states")).toBeNull();
    emit({
      event: "score_draft_changed",
      data: { match_id: 1, ...draft({ alliance_id: 12, data: { balls: 1 }, version: 2, done: true, done_by: "Tablet B" }) },
    });
    const red = screen.getByRole("region", { name: "Red" });
    const blue = screen.getByRole("region", { name: "Blue" });
    expect(red.querySelector(".scoring__column-head .scoring__done-tag")).toHaveTextContent("Red: scoring…");
    expect(red.querySelector(".scoring__done-tag")).toHaveAttribute("data-done", "false");
    expect(blue.querySelector(".scoring__column-head .scoring__done-tag")).toHaveTextContent("Blue done ✓");
    expect(blue.querySelector(".scoring__done-tag")).toHaveAttribute("data-done", "true");
    expect(document.querySelector(".scoring__done-states")).toBeNull();
    expect(screen.queryByRole("button", { name: /done/ })).not.toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "Submit" }));
    expect(screen.queryByRole("alertdialog", { name: "Not marked done" })).not.toBeInTheDocument();
    expect(await screen.findByRole("region", { name: "Saved" })).toBeInTheDocument();
  });

  it("drops the not-done question on Back to edit", async () => {
    drafts = [draft({ data: { balls: 2 }, version: 2, done: true }), draft({ alliance_id: 12, data: { balls: 1 }, version: 1 })];
    renderPage({ extra: { visibleAllianceIds: [11], doneMarks: true, reviewStep: true } });
    fireEvent.click(await screen.findByRole("button", { name: "Review with teams →" }));
    fireEvent.click(screen.getByRole("button", { name: "Teams agree: Submit" }));
    expect(screen.getByRole("alertdialog", { name: "Not marked done" })).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "← Back to edit" }));
    expect(screen.queryByRole("alertdialog", { name: "Not marked done" })).not.toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "Review with teams →" }));
    expect(screen.queryByRole("alertdialog", { name: "Not marked done" })).not.toBeInTheDocument();
  });

  it("drops the not-done question when the other tablet marks that alliance done", async () => {
    drafts = [draft({ data: { balls: 2 }, version: 2, done: true }), draft({ alliance_id: 12, data: { balls: 1 }, version: 1 })];
    renderPage({ extra: { visibleAllianceIds: [11], doneMarks: true } });
    fireEvent.click(await screen.findByRole("button", { name: "Submit" }));
    expect(screen.getByRole("alertdialog", { name: "Not marked done" })).toHaveTextContent("Blue isn't marked done.");
    emit({
      event: "score_draft_changed",
      data: { match_id: 1, ...draft({ alliance_id: 12, data: { balls: 1 }, version: 2, done: true, done_by: "Tablet B" }) },
    });
    expect(screen.queryByRole("alertdialog", { name: "Not marked done" })).not.toBeInTheDocument();
    // A later unmark doesn't bring back a question nobody asked again.
    emit({
      event: "score_draft_changed",
      data: { match_id: 1, ...draft({ alliance_id: 12, data: { balls: 2 }, version: 3, done: false }) },
    });
    expect(screen.queryByRole("alertdialog", { name: "Not marked done" })).not.toBeInTheDocument();
    expect(request).not.toHaveBeenCalledWith("/api/matches/1/submit", expect.anything());
  });

  it("names every alliance still not done while the question is open", async () => {
    drafts = [draft({ data: { balls: 2 }, version: 2 }), draft({ alliance_id: 12, data: { balls: 1 }, version: 1 })];
    renderPage({ extra: { visibleAllianceIds: [11], doneMarks: true } });
    fireEvent.click(await screen.findByRole("button", { name: "Submit" }));
    expect(screen.getByRole("alertdialog", { name: "Not marked done" })).toHaveTextContent("Red, Blue aren't marked done. Submit anyway?");
    emit({
      event: "score_draft_changed",
      data: { match_id: 1, ...draft({ alliance_id: 12, data: { balls: 1 }, version: 2, done: true, done_by: "Tablet B" }) },
    });
    expect(screen.getByRole("alertdialog", { name: "Not marked done" })).toHaveTextContent("Red isn't marked done.");
  });

  it("clears an alliance's done mark at once when one of its items changes", async () => {
    drafts = [draft({ data: { balls: 2 }, version: 2, done: true, done_by: "Admin" }), draft({ alliance_id: 12 })];
    refuse["PATCH /api/matches/1/alliances/11/draft"] = new TypeError("Failed to fetch");
    renderPage({ extra: { visibleAllianceIds: [11], doneMarks: true } });
    expect(await screen.findByText("Red done ✓")).toBeInTheDocument();
    fireEvent.click(within(screen.getByRole("region", { name: "Red" })).getByRole("button", { name: "Increase Balls" }));
    expect(screen.getByText("Red: scoring…")).toBeInTheDocument();
    expect(screen.queryByText("Red done ✓")).not.toBeInTheDocument();
    expect(await screen.findByText("Offline, changes not saved yet")).toBeInTheDocument();
    expect(screen.getByText("Red: scoring…")).toBeInTheDocument();
  });

  it("starts fresh for a new match id: review closed and onSubmitted fires again", async () => {
    const onSubmitted = vi.fn();
    const props = (matchId: number) => (
      <LiveScoringPage
        matchId={matchId}
        sessionId={5}
        t={t}
        myDeviceName="Admin"
        match={liveMatch({ id: matchId })}
        alliances={ALLIANCES}
        schema={[BALLS]}
        matchFormat={HEAD_TO_HEAD}
        socketEvents={{ connected: true, subscribe: hub.subscribe }}
        request={request as unknown as ScoringRequest}
        reviewStep
        onSubmitted={onSubmitted}
      />
    );
    const view = render(props(1));
    emit({ event: "match_submitted", data: { match_id: 1 } });
    await screen.findByRole("region", { name: "Saved" });
    expect(onSubmitted).toHaveBeenCalledTimes(1);

    const realRequest = request.getMockImplementation()!;
    request.mockImplementation(async (path: string, options?: ApiRequestOptions) => {
      const other = /^\/api\/matches\/(\d+)\/draft$/.exec(path);
      if (other && other[1] !== "1" && !options) return { match_id: Number(other[1]), submitted: false, alliances: drafts };
      return realRequest(path, options);
    });
    view.rerender(props(2));
    fireEvent.click(await screen.findByRole("button", { name: "Review with teams →" }));
    expect(screen.getByRole("button", { name: "Teams agree: Submit" })).toBeInTheDocument();

    view.rerender(props(3));
    expect(await screen.findByRole("button", { name: "Review with teams →" })).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Teams agree: Submit" })).not.toBeInTheDocument();

    emit({ event: "match_submitted", data: { match_id: 3 } });
    await screen.findByRole("region", { name: "Saved" });
    expect(onSubmitted).toHaveBeenCalledTimes(2);
  });
});

const WINNER: ScoresheetField = {
  name: "auto_winner", label: "Autonomous Winner", data_type: "enum", widget: "radio", min: null, max: null, step: null,
  options: ["red", "blue", "tie"], icon: null, scope: "match", default: "tie",
};
const AWP: ScoresheetField = {
  name: "awp", label: "Autonomous Win Point", data_type: "boolean", widget: "toggle", min: null, max: null, step: null,
  options: null, icon: null, scope: "alliance", default: false,
};
const AUTONOMOUS_FORMAT: ScoringMatchFormat = {
  ...HEAD_TO_HEAD,
  autonomous: { winner_field: "auto_winner", win_point_field: "awp" },
};

describe("LiveScoringPage match strip", () => {
  const renderStrip = (overrides: Parameters<typeof renderPage>[0] = {}) =>
    renderPage({ schema: [BALLS, WINNER, AWP], format: AUTONOMOUS_FORMAT, ...overrides });

  it.each([
    ["Both", undefined],
    ["Red only", [11]],
    ["Blue only", [12]],
  ])("shows one Match strip with one Autonomous Winner control in the %s view", async (_name, visible) => {
    renderStrip({ extra: { visibleAllianceIds: visible } });
    const strip = await screen.findByRole("region", { name: "Match" });
    expect(within(strip).getByRole("group", { name: "Autonomous Winner" })).toBeInTheDocument();
    expect(screen.getAllByRole("group", { name: "Autonomous Winner" })).toHaveLength(1);
    for (const side of screen.getAllByRole("region").filter((region) => region !== strip)) {
      expect(within(side).queryByRole("group", { name: "Autonomous Winner" })).not.toBeInTheDocument();
    }
  });

  it("shows the winner's options as Red, Blue and Tie, and other radio fields raw", async () => {
    const OTHER: ScoresheetField = { ...WINNER, name: "zone", label: "Zone", scope: "alliance", options: ["red", "far"], default: "far" };
    renderStrip({ schema: [BALLS, WINNER, OTHER, AWP] });
    const strip = await screen.findByRole("region", { name: "Match" });
    for (const name of ["Red", "Blue", "Tie"]) expect(within(strip).getByRole("radio", { name })).toBeInTheDocument();
    expect(within(screen.getByRole("region", { name: "Red" })).getByRole("radio", { name: "red" })).toBeInTheDocument();
  });

  it("writes the strip through the red alliance's draft, from the Blue only view too", async () => {
    renderStrip({ extra: { visibleAllianceIds: [12] } });
    const strip = await screen.findByRole("region", { name: "Match" });
    fireEvent.click(within(strip).getByRole("radio", { name: "Blue" }));
    await waitFor(() =>
      expect(request).toHaveBeenCalledWith("/api/matches/1/alliances/11/draft", {
        method: "PATCH",
        body: { changes: { auto_winner: "blue" } },
      })
    );
    expect(within(strip).getByRole("radio", { name: "Blue" })).toBeChecked();
  });

  it("shows the strip value the red draft holds, updated from another device", async () => {
    renderStrip();
    const strip = await screen.findByRole("region", { name: "Match" });
    expect(within(strip).getByRole("radio", { name: "Tie" })).toBeChecked();
    emit({ event: "score_draft_changed", data: { match_id: 1, ...draft({ alliance_id: 11, data: { auto_winner: "red" }, version: 5 }) } });
    expect(within(strip).getByRole("radio", { name: "Red" })).toBeChecked();
  });

  it("keeps the Autonomous Win Point on each side outside finals", async () => {
    renderStrip();
    await screen.findByRole("region", { name: "Match" });
    expect(within(screen.getByRole("region", { name: "Red" })).getByRole("switch", { name: "Autonomous Win Point" })).toBeInTheDocument();
    expect(within(screen.getByRole("region", { name: "Blue" })).getByRole("switch", { name: "Autonomous Win Point" })).toBeInTheDocument();
  });

  it("hides the Autonomous Win Point in a finals match but keeps the winner", async () => {
    renderStrip({ match: liveMatch({ is_finals: true }), extra: { reviewStep: true } });
    const strip = await screen.findByRole("region", { name: "Match" });
    expect(within(strip).getByRole("group", { name: "Autonomous Winner" })).toBeInTheDocument();
    expect(screen.queryByRole("switch", { name: "Autonomous Win Point" })).not.toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "Review with teams →" }));
    expect(screen.queryByText("Autonomous Win Point")).not.toBeInTheDocument();
  });

  it("shows no strip for a match with one side", async () => {
    renderStrip({
      match: liveMatch({ alliances: [{ id: 11, station: "solo", team_ids: [1] }] }),
      alliances: [{ alliance_id: 11, station: "solo", teams: [{ id: 1, number: "101A", name: "Rockets" }] }],
    });
    await screen.findByText("101A Rockets");
    expect(screen.queryByRole("region", { name: "Match" })).not.toBeInTheDocument();
    expect(screen.queryByRole("group", { name: "Autonomous Winner" })).not.toBeInTheDocument();
  });

  it("lists the winner once on the review, before the sides", async () => {
    drafts = [draft({ data: { balls: 2, auto_winner: "red" }, version: 2, score: 2 }), draft({ alliance_id: 12, data: { auto_winner: "red" }, version: 1 })];
    renderStrip({ extra: { reviewStep: true } });
    fireEvent.click(await screen.findByRole("button", { name: "Review with teams →" }));
    const strip = screen.getByRole("region", { name: "Match" });
    expect(within(strip).getByText("Autonomous Winner").nextSibling).toHaveTextContent("Red");
    expect(screen.getAllByText("Autonomous Winner")).toHaveLength(1);
    expect(strip.compareDocumentPosition(screen.getByRole("region", { name: "Red" })) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
  });

  it("saves an alliance holding only the copied match item at zero, keeping the match items, then submits again", async () => {
    // The server copied red's strip change into blue's draft: version 1, the match item and nothing of its own.
    drafts = [
      draft({ data: { balls: 2, auto_winner: "red" }, version: 2, score: 2 }),
      draft({ alliance_id: 12, data: { auto_winner: "red" }, item_meta: { auto_winner: { device_name: "Admin", at: AT } }, version: 1 }),
    ];
    const held = request.getMockImplementation()!;
    request.mockImplementation(async (path: string, options?: ApiRequestOptions) => {
      // As the server does: a draft with only match items is no draft.
      if (path === "/api/matches/1/submit" && drafts.some((entry) => Object.keys(entry.data).every((key) => key === "auto_winner"))) {
        throw new ApiError(409, "Alliance 12 has no draft score.");
      }
      return held(path, options);
    });
    renderStrip();
    fireEvent.click(await screen.findByRole("button", { name: "Submit" }));
    const question = await screen.findByRole("alertdialog", { name: "Missing scores" });
    expect(question).toHaveTextContent("Blue 102B has no score.");
    fireEvent.click(within(question).getByRole("button", { name: "Save with zero points and submit" }));
    expect(await screen.findByRole("region", { name: "Saved" })).toBeInTheDocument();
    expect(request).toHaveBeenCalledWith("/api/matches/1/alliances/12/draft", {
      method: "PATCH",
      body: { changes: { balls: 0, awp: false } },
    });
    const submits = request.mock.calls.filter(([path]) => path === "/api/matches/1/submit");
    expect(submits).toHaveLength(2);
    expect(screen.queryByRole("alertdialog", { name: "Missing scores" })).not.toBeInTheDocument();
  });

  it("does not show a done alliance as not done while a strip change is pending", async () => {
    drafts = [draft({ data: { balls: 2 }, version: 2, score: 2, done: true, done_by: "Admin" }), draft({ alliance_id: 12 })];
    let release: () => void = () => {};
    const held = request.getMockImplementation()!;
    request.mockImplementation(async (path: string, options?: ApiRequestOptions) => {
      if (options?.method === "PATCH") await new Promise<void>((resolve) => (release = resolve));
      const answer = await held(path, options);
      if (options?.method === "PATCH") return { ...answer, done: true, done_by: "Admin" };
      return answer;
    });
    renderStrip({ extra: { doneMarks: true } });
    const strip = await screen.findByRole("region", { name: "Match" });
    expect(screen.getByText("Red done ✓")).toBeInTheDocument();
    fireEvent.click(within(strip).getByRole("radio", { name: "Blue" }));
    await waitFor(() => expect(request).toHaveBeenCalledWith("/api/matches/1/alliances/11/draft", expect.anything()));
    expect(screen.getByText("Red done ✓")).toBeInTheDocument();
    const patch = request.mock.calls.find(([path]) => path === "/api/matches/1/alliances/11/draft");
    expect((patch?.[1] as { body: { done?: boolean } }).body.done).toBeUndefined();
    await act(async () => release());
  });
});

describe("ClockControls", () => {
  function renderClock(match: LiveMatch, format: ScoringMatchFormat) {
    const onAction = vi.fn();
    render(<ClockControls match={match} matchFormat={format} t={t} onAction={onAction} />);
    return onAction;
  }

  it("offers both resets on a two-part match and warns that the whole-match reset clears drafts", () => {
    const onAction = renderClock(liveMatch({ phase: "autonomous" }), HEAD_TO_HEAD);
    fireEvent.click(screen.getByRole("button", { name: "Reset timer" }));
    const choice = screen.getByRole("group", { name: "Reset the timer?" });
    expect(choice).toHaveTextContent("Resetting the entire match timer also clears the draft scores.");
    fireEvent.click(within(choice).getByRole("button", { name: "Reset current segment" }));
    expect(onAction).toHaveBeenLastCalledWith("reset", { scope: "section" });
    fireEvent.click(screen.getByRole("button", { name: "Reset timer" }));
    fireEvent.click(screen.getByRole("button", { name: "Reset entire match timer" }));
    expect(onAction).toHaveBeenLastCalledWith("reset", { scope: "full" });
  });

  it("offers only the whole-match reset on a one-part match", () => {
    renderClock(liveMatch({ phase: "driver" }), { game_model: "cooperative_score", autonomous_seconds: 0, driver_seconds: 60 });
    fireEvent.click(screen.getByRole("button", { name: "Reset timer" }));
    expect(screen.queryByRole("button", { name: "Reset current segment" })).not.toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Reset entire match timer" })).toBeInTheDocument();
  });

  it("pauses a running match, resumes a paused one and ends after asking", () => {
    const onAction = renderClock(liveMatch({ phase: "driver" }), HEAD_TO_HEAD);
    fireEvent.click(screen.getByRole("button", { name: "Pause" }));
    expect(onAction).toHaveBeenLastCalledWith("pause", undefined);
    fireEvent.click(screen.getByRole("button", { name: "End" }));
    fireEvent.click(within(screen.getByRole("group", { name: "End the match now?" })).getByRole("button", { name: "End now" }));
    expect(onAction).toHaveBeenLastCalledWith("end", undefined);
  });

  it("shows Resume and the frozen time while paused", () => {
    renderClock(liveMatch({ phase: "driver", paused: true, phase_deadline: null, remaining_seconds_at_pause: 42 }), HEAD_TO_HEAD);
    expect(screen.getByRole("button", { name: "Resume" })).toBeInTheDocument();
    expect(screen.getByTestId("scoring-clock")).toHaveTextContent("0:42");
    expect(screen.getByText("Paused")).toBeInTheDocument();
  });

  it.each([
    ["countdown_autonomous", "Starting autonomous"],
    ["countdown_driver", "Starting driver control"],
  ])("shows readable text for the %s phase", (phase, text) => {
    renderClock(liveMatch({ phase }), HEAD_TO_HEAD);
    expect(screen.getByText(text)).toBeInTheDocument();
    expect(screen.queryByText(/_/)).not.toBeInTheDocument();
  });

  it("starts a match that has not started", () => {
    const onAction = renderClock(liveMatch({ phase: "not_started", phase_deadline: null }), HEAD_TO_HEAD);
    expect(screen.getByTestId("scoring-clock")).toHaveTextContent("0:15");
    fireEvent.click(screen.getByRole("button", { name: "Start" }));
    expect(onAction).toHaveBeenLastCalledWith("start", undefined);
    expect(screen.queryByRole("button", { name: "Reset timer" })).not.toBeInTheDocument();
  });
});

describe("LiveScoringPage clock bar and save status", () => {
  it("default render shows the full controls and the offline alert, no Timer button", async () => {
    refuse["PATCH /api/matches/1/alliances/11/draft"] = new TypeError("Failed to fetch");
    renderPage({ match: liveMatch({ phase: "not_started", phase_deadline: null }) });
    const red = await screen.findByRole("region", { name: "Red" });
    expect(screen.getByRole("button", { name: "Start" })).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: /Timer/ })).toBeNull();
    fireEvent.click(within(red).getByRole("button", { name: "Increase Balls" }));
    expect(await screen.findByText("Offline, changes not saved yet")).toBeInTheDocument();
    expect(document.querySelector(".save-status")).toBeNull();
  });

  it("clock bar: the Timer button opens a dialog with the controls, Escape closes and returns focus", async () => {
    renderPage({ match: liveMatch({ phase: "not_started", phase_deadline: null }), extra: { clock: "bar" } });
    await screen.findByRole("region", { name: "Red" });
    expect(screen.queryByRole("button", { name: "Start" })).toBeNull();
    const timer = screen.getByRole("button", { name: "Timer ▾" });
    expect(timer).toHaveAttribute("aria-haspopup", "dialog");
    expect(timer).toHaveAttribute("aria-expanded", "false");
    fireEvent.click(timer);
    expect(timer).toHaveAttribute("aria-expanded", "true");
    const dialog = screen.getByRole("dialog");
    expect(dialog).toHaveAttribute("aria-modal", "true");
    expect(within(dialog).getByRole("button", { name: "Start" })).toBeInTheDocument();
    expect(dialog).toHaveFocus();
    fireEvent.keyDown(document, { key: "Escape" });
    expect(screen.queryByRole("dialog")).toBeNull();
    expect(timer).toHaveFocus();
    expect(timer).toHaveAttribute("aria-expanded", "false");
  });

  it("clock bar: Start driver shows on the bar and posts start-driver", async () => {
    renderPage({ match: liveMatch({ phase: "awaiting_driver", phase_deadline: null }), extra: { clock: "bar" } });
    await screen.findByRole("region", { name: "Red" });
    fireEvent.click(screen.getByRole("button", { name: "Start driver" }));
    await waitFor(() => expect(request).toHaveBeenCalledWith("/api/matches/1/start-driver", expect.anything()));
  });

  it("clock bar: an open sheet follows the match to ended and still closes", async () => {
    const view = renderPage({ extra: { clock: "bar" } });
    await screen.findByRole("region", { name: "Red" });
    fireEvent.click(screen.getByRole("button", { name: "Timer ▾" }));
    expect(screen.getByRole("dialog")).toBeInTheDocument();
    view.rerender(
      <LiveScoringPage
        matchId={1}
        sessionId={5}
        t={t}
        myDeviceName="Admin"
        match={liveMatch({ phase: "ended", phase_deadline: null })}
        alliances={ALLIANCES}
        schema={[BALLS]}
        matchFormat={HEAD_TO_HEAD}
        socketEvents={{ connected: true, subscribe: hub.subscribe }}
        request={request as unknown as ScoringRequest}
        clock="bar"
      />
    );
    expect(screen.getAllByTestId("scoring-clock")[0]).toHaveTextContent("0:00");
    fireEvent.click(screen.getByRole("button", { name: "Close" }));
    expect(screen.queryByRole("dialog")).toBeNull();
  });

  it("save status chip follows the queue and the offline alert is not rendered", async () => {
    renderPage({ extra: { saveStatus: true } });
    await screen.findByRole("region", { name: "Red" });
    const chip = () => document.querySelector(".save-status") as HTMLElement;
    expect(chip()).toHaveTextContent("All changes saved ✓");
    expect(chip()).toHaveAttribute("data-state", "saved");
    expect(document.querySelectorAll(".save-status")).toHaveLength(1);
    refuse["PATCH /api/matches/1/alliances/11/draft"] = new TypeError("Failed to fetch");
    fireEvent.click(within(screen.getByRole("region", { name: "Red" })).getByRole("button", { name: "Increase Balls" }));
    await waitFor(() => expect(chip()).toHaveAttribute("data-state", "offline"));
    expect(chip()).toHaveTextContent("Offline: 1 change waiting");
    expect(screen.queryByText("Offline, changes not saved yet")).toBeNull();
    expect(screen.getByRole("button", { name: "Submit" })).toBeDisabled();
    expect(document.querySelector(".submit-reason")).toHaveTextContent("Offline: changes will send when the connection is back");
  });

  it("with a clock bar the chip sits inside the sticky bar, once", async () => {
    renderPage({ extra: { saveStatus: true, clock: "bar" } });
    await screen.findByRole("region", { name: "Red" });
    expect(document.querySelectorAll(".save-status")).toHaveLength(1);
    expect(document.querySelector(".clock-bar .save-status")).toBeInTheDocument();
  });

  it("the review step shows the chip and the reason beside a disabled Teams agree", async () => {
    refuse["PATCH /api/matches/1/alliances/11/draft"] = new TypeError("Failed to fetch");
    renderPage({ extra: { saveStatus: true, reviewStep: true } });
    const red = await screen.findByRole("region", { name: "Red" });
    fireEvent.click(within(red).getByRole("button", { name: "Increase Balls" }));
    await waitFor(() => expect(document.querySelector(".save-status")).toHaveAttribute("data-state", "offline"));
    fireEvent.click(screen.getByRole("button", { name: "Review with teams →" }));
    expect(screen.getByRole("button", { name: "Teams agree: Submit" })).toBeDisabled();
    expect(document.querySelector(".save-status")).toBeInTheDocument();
    expect(document.querySelector(".form-actions .submit-reason")).toHaveAttribute("aria-live", "polite");
  });

  it("done tag is a polite live region", async () => {
    renderPage({ extra: { visibleAllianceIds: [11], doneMarks: true } });
    const red = await screen.findByRole("region", { name: "Red" });
    expect(red.querySelector(".scoring__done-tag")).toHaveAttribute("aria-live", "polite");
  });
});

describe("submitWaitReason", () => {
  it("prefers offline, then sending, and has no reason of its own for submitting (the button already says it)", () => {
    expect(submitWaitReason({ pending: 2, offline: true }, t)).toBe("Offline: changes will send when the connection is back");
    expect(submitWaitReason({ pending: 2, offline: false }, t)).toBe("Waiting for changes to send…");
    expect(submitWaitReason({ pending: 0, offline: false }, t)).toBeNull();
  });
});

describe("submitting while the clock runs", () => {
  const running = (overrides: Partial<LiveMatch> = {}) =>
    liveMatch({ phase: "driver", phase_deadline: new Date(Date.now() + 55_000).toISOString(), ...overrides });
  const submitCalls = () => request.mock.calls.filter(([path]) => path === "/api/matches/1/submit");

  it("blocks Submit while the driver period runs: no way to submit, focus on Keep scoring", async () => {
    renderPage({ match: running() });
    fireEvent.click(await screen.findByRole("button", { name: "Submit" }));
    const ask = screen.getByRole("alertdialog", { name: "Clock still running" });
    expect(ask).toHaveTextContent("The clock is still running (0:55). You can submit when the match ends.");
    expect(within(ask).getAllByRole("button")).toHaveLength(1);
    expect(screen.queryByRole("button", { name: "Submit now" })).not.toBeInTheDocument();
    expect(within(ask).getByRole("button", { name: "Keep scoring" })).toHaveFocus();
    expect(submitCalls()).toHaveLength(0);
  });

  it("with no clock deadline (waiting for the driver) the notice names no time", async () => {
    renderPage({ match: liveMatch({ phase: "awaiting_driver", phase_deadline: null }) });
    fireEvent.click(await screen.findByRole("button", { name: "Submit" }));
    const ask = screen.getByRole("alertdialog", { name: "Clock still running" });
    expect(ask).toHaveTextContent("The match is still running. You can submit when it ends.");
    expect(ask).not.toHaveTextContent("0:00");
    expect(submitCalls()).toHaveLength(0);
  });

  it("closes without submitting on Keep scoring", async () => {
    renderPage({ match: running() });
    fireEvent.click(await screen.findByRole("button", { name: "Submit" }));
    fireEvent.click(within(screen.getByRole("alertdialog", { name: "Clock still running" })).getByRole("button", { name: "Keep scoring" }));
    expect(screen.queryByRole("alertdialog")).not.toBeInTheDocument();
    expect(submitCalls()).toHaveLength(0);
  });

  it("still blocks while the clock is paused", async () => {
    renderPage({ match: running({ paused: true, remaining_seconds_at_pause: 41 }) });
    fireEvent.click(await screen.findByRole("button", { name: "Submit" }));
    expect(screen.getByRole("alertdialog", { name: "Clock still running" })).toHaveTextContent("(0:41)");
    expect(submitCalls()).toHaveLength(0);
  });

  it("submits without asking once the clock has ended", async () => {
    renderPage({ match: liveMatch({ phase: "ended", phase_deadline: null }) });
    fireEvent.click(await screen.findByRole("button", { name: "Submit" }));
    await waitFor(() => expect(submitCalls()).toHaveLength(1));
    expect(screen.queryByRole("alertdialog", { name: "Clock still running" })).not.toBeInTheDocument();
  });

  it("submits once the clock has ended, after the notice was dismissed", async () => {
    const props = (match: LiveMatch) => (
      <LiveScoringPage
        matchId={1}
        sessionId={5}
        t={t}
        myDeviceName="Admin"
        match={match}
        alliances={ALLIANCES}
        schema={[BALLS]}
        matchFormat={HEAD_TO_HEAD}
        socketEvents={{ connected: true, subscribe: hub.subscribe }}
        request={request as unknown as ScoringRequest}
      />
    );
    const view = render(props(running()));
    fireEvent.click(await screen.findByRole("button", { name: "Submit" }));
    fireEvent.click(within(screen.getByRole("alertdialog", { name: "Clock still running" })).getByRole("button", { name: "Keep scoring" }));
    expect(submitCalls()).toHaveLength(0);
    view.rerender(props(liveMatch({ phase: "ended", phase_deadline: null })));
    fireEvent.click(screen.getByRole("button", { name: "Submit" }));
    await waitFor(() => expect(submitCalls()).toHaveLength(1));
  });

  it("blocks on the review step's final submit too", async () => {
    renderPage({ match: running(), extra: { reviewStep: true } });
    fireEvent.click(await screen.findByRole("button", { name: "Review with teams →" }));
    fireEvent.click(screen.getByRole("button", { name: "Teams agree: Submit" }));
    expect(screen.getByRole("alertdialog", { name: "Clock still running" })).toBeInTheDocument();
    expect(submitCalls()).toHaveLength(0);
  });

  it("asks about not-done alliances first, then blocks on the clock", async () => {
    drafts = [draft({ data: { balls: 2 }, version: 2 }), draft({ alliance_id: 12, data: { balls: 1 }, version: 1 })];
    renderPage({ match: running(), extra: { doneMarks: true } });
    fireEvent.click(await screen.findByRole("button", { name: "Submit" }));
    fireEvent.click(within(screen.getByRole("alertdialog", { name: "Not marked done" })).getByRole("button", { name: "Submit anyway" }));
    expect(screen.queryByRole("alertdialog", { name: "Not marked done" })).not.toBeInTheDocument();
    expect(screen.getByRole("alertdialog", { name: "Clock still running" })).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Submit now" })).not.toBeInTheDocument();
    expect(submitCalls()).toHaveLength(0);
  });
});
