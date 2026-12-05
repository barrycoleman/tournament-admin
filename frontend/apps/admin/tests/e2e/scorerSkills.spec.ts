import fs from "node:fs";
import { test, expect, type APIRequestContext, type Browser, type Page } from "@playwright/test";
import { buildSampleCooperativePluginZip } from "./fixtures/buildPluginZip";
import { startIsolatedServer, type IsolatedServer } from "./fixtures/isolatedServer";

const PASSWORD = "scorer-skills-e2e-pw";

interface Attempt {
  team_id: number;
  skills_type: string;
  score: number;
  field_id: number | null;
  seconds_left: number | null;
}

/** The scorer tablet's skills flow end to end (scorer app spec §3.7–§3.11, §8):
 * the shipped sample game (Autonomous and Driver), one skills set with two
 * fields, three checked-in teams and three runs per type. */
test.describe.serial("scorer tablet: skills", () => {
  test.describe.configure({ timeout: 120_000 });

  let server: IsolatedServer;
  let token = "";
  let session = 0;
  const fields: Record<string, number> = {};
  const teams: Record<string, number> = {};
  let tablet: Page;
  const api = (route: string) => `${server.apiUrl}${route}`;

  async function call(request: APIRequestContext, method: "get" | "post" | "put" | "delete", route: string, data?: unknown) {
    const response = await request[method](api(route), { headers: { Authorization: `Bearer ${token}` }, data });
    const text = await response.text();
    expect(response.ok(), `${method.toUpperCase()} ${route}: ${text}`).toBeTruthy();
    return text ? JSON.parse(text) : null;
  }

  /** A browser on the device app, paired through the API as a scorer. */
  async function pairTablet(browser: Browser, request: APIRequestContext, name: string) {
    const page = await (await browser.newContext({ viewport: { width: 1024, height: 768 } })).newPage();
    await page.goto(`${server.baseUrl}/pair`);
    const code = (await page.getByTestId("pairing-code").textContent())!.replace(" ", "");
    await call(request, "post", "/api/devices/pair", { code, role: "scorer", name });
    return page;
  }

  const teamRow = (number: string) => tablet.getByTestId(`skills-team-${number}`);
  const attemptsOf = async (request: APIRequestContext, number: string) =>
    ((await call(request, "get", `/api/sessions/${session}/skills/attempts`)) as Attempt[]).filter((entry) => entry.team_id === teams[number]);

  test.beforeAll(async ({ request, browser }) => {
    server = await startIsolatedServer({ backendPort: 8233, frontendPort: 5294, devicePort: 5295 });
    expect((await request.post(api("/api/event"), { data: { name: "Skills Tablet League", password: PASSWORD } })).status()).toBe(201);
    token = (await (await request.post(api("/api/auth/login"), { data: { role: "admin", password: PASSWORD } })).json()).access_token;
    const uploaded = await request.post(api("/api/plugins/games"), {
      headers: { Authorization: `Bearer ${token}` },
      multipart: { file: { name: "plugin.zip", mimeType: "application/zip", buffer: fs.readFileSync(await buildSampleCooperativePluginZip()) } },
    });
    expect(uploaded.status()).toBe(201);
    await call(request, "post", "/api/event/game-plugin", { name: "sample_cooperative" });
    // This flow is tested without inspection; the game ships a checklist, so turn it off.
    await call(request, "put", "/api/event/inspection", { mode: "off" });
    await call(request, "put", "/api/skills/settings", { enabled: true, attempts: { autonomous: 3, driver: 3 } });
    session = (await call(request, "post", "/api/sessions", { label: "Saturday" })).id;
    await call(request, "post", "/api/event/active-session", { session_id: session });
    const set = (await call(request, "post", "/api/field-sets", { session_id: session, name: "Skills Row", purpose: "skills" })).id;
    for (const name of ["S1", "S2"]) {
      fields[name] = (await call(request, "post", "/api/fields", { session_id: session, field_set_id: set, name })).id;
    }
    for (const [number, name] of [["81A", "Arrow"], ["82B", "Beacon"], ["83C", "Comet"]]) {
      teams[number] = (await call(request, "post", "/api/teams", { number, name })).id;
      await call(request, "post", `/api/sessions/${session}/participants`, { team_id: teams[number], checked_in: true });
    }
    tablet = await pairTablet(browser, request, "Skills Tablet");
  });

  test.afterAll(() => server?.stop());

  test("golden path: pick the field and a team, run the timer with a reset from the strip, end early, score, review and submit", async ({ request }) => {
    const question = tablet.getByTestId("field-question");
    await expect(question.getByRole("heading", { name: "Which field are you on?" })).toBeVisible({ timeout: 20_000 });
    await question.getByRole("button", { name: "S1", exact: true }).click();
    await expect(tablet.getByTestId("scorer-field-button")).toHaveText("S1 ▾");
    await expect(teamRow("81A")).toContainText("Autonomous 3 left");
    await expect(teamRow("81A")).toContainText("Driver 3 left");

    await teamRow("81A").click();
    await expect(tablet.getByRole("heading", { name: "81A Arrow" })).toBeVisible();
    await expect(tablet.getByText("Skills total: 0")).toBeVisible();
    await tablet.getByRole("button", { name: "Driver", exact: true }).click();

    const timer = tablet.getByTestId("skills-timer");
    await expect(timer.getByRole("heading", { name: "81A Arrow · Driver" })).toBeVisible();
    await expect(timer.getByTestId("skills-clock")).toHaveText("1:00");
    await timer.getByRole("button", { name: "Start", exact: true }).click();
    // A 3 s count-in comes first, with the clock still at the full time.
    await expect(timer.getByText(/^Starting… [123]/)).toBeVisible({ timeout: 10_000 });
    await expect(timer.getByTestId("skills-clock")).toHaveText("1:00");
    await expect(timer.getByText(/^Running · On its own timer$/)).toBeVisible({ timeout: 10_000 });
    // Only after the count-in does the clock count down from the full time.
    await expect(timer.getByTestId("skills-clock")).not.toHaveText("1:00", { timeout: 5_000 });
    await tablet.getByRole("button", { name: "Go to scoring →" }).click();

    // The strip opens the timer controls over the sheet: reset, start again, end early.
    await tablet.getByTestId("skills-timer-strip").click();
    const controls = tablet.getByRole("dialog", { name: "Field timer" });
    await controls.getByRole("button", { name: "Reset timer" }).click();
    await controls.getByRole("group", { name: "Reset this field's timer? Entries are kept." }).getByRole("button", { name: "Reset timer" }).click();
    await expect(controls.getByText(/^Ready · On its own timer$/)).toBeVisible({ timeout: 10_000 });
    await controls.getByRole("button", { name: "Start", exact: true }).click();
    await expect(controls.getByText(/^Running · On its own timer$/)).toBeVisible({ timeout: 10_000 });
    await controls.getByRole("button", { name: "End", exact: true }).click();
    await controls.getByRole("button", { name: "End now" }).click();
    await expect(controls.getByText(/^Run over · On its own timer$/)).toBeVisible({ timeout: 10_000 });
    await controls.getByRole("button", { name: "Close" }).click();
    await expect(controls).toHaveCount(0);

    for (let i = 0; i < 3; i++) await tablet.getByRole("button", { name: "Increase Score" }).click();
    await expect(tablet.getByText("Score so far: 3")).toBeVisible({ timeout: 10_000 });

    await tablet.getByRole("button", { name: "Review with team →" }).click();
    const sheet = tablet.getByRole("region", { name: "81A Arrow · Driver run 1 of 3" });
    await expect(sheet).toContainText("Score");
    await expect(sheet).toContainText("Total: 3");
    await expect(tablet.getByText(/^Stopped early: [01]:\d\d left$/)).toBeVisible();
    await tablet.getByRole("button", { name: "Teams agree: Submit" }).click();

    const saved = tablet.getByTestId("skills-saved");
    await expect(saved).toContainText("Saved: 81A Arrow · Driver · 3", { timeout: 10_000 });
    await expect(saved).toContainText("Best: 3 · 2 left");
    await tablet.getByRole("button", { name: "Next team" }).click();
    await expect(teamRow("81A")).toContainText("Driver 2 left");
    await expect(teamRow("81A")).toContainText("Autonomous 3 left");

    const recorded = await attemptsOf(request, "81A");
    expect(recorded).toHaveLength(1);
    expect(recorded[0]).toMatchObject({ skills_type: "driver", score: 3, field_id: fields.S1 });
    expect(recorded[0].seconds_left).toBeGreaterThan(0);
  });

  test("a type used up three times can't be picked, and a team with nothing left sinks and can't be opened", async ({ request }) => {
    for (const score of [4, 5, 6]) {
      await call(request, "post", `/api/sessions/${session}/skills/attempts`, { team_id: teams["82B"], skills_type: "driver", data: { score } });
    }
    for (const type of ["autonomous", "driver"]) {
      for (const score of [1, 2, 3]) {
        await call(request, "post", `/api/sessions/${session}/skills/attempts`, { team_id: teams["83C"], skills_type: type, data: { score } });
      }
    }
    await expect(teamRow("82B")).toContainText("Driver 0 left", { timeout: 10_000 });
    await expect(teamRow("83C")).toContainText("No runs left");
    await expect(teamRow("83C")).toBeDisabled();
    await expect(tablet.getByTestId(/^skills-team-/)).toHaveText([/^81A/, /^82B/, /^83C/]);

    await teamRow("82B").click();
    await expect(tablet.getByRole("button", { name: "Driver", exact: true })).toBeDisabled();
    await expect(tablet.getByTestId("skills-type-driver")).toContainText("0 left");
    await expect(tablet.getByTestId("skills-type-driver")).toContainText("Best: 6");
    await expect(tablet.getByText("Skills total: 6")).toBeVisible();
    await expect(tablet.getByRole("button", { name: "Autonomous", exact: true })).toBeEnabled();
    await tablet.getByRole("button", { name: "← Teams" }).click();
    await expect(teamRow("82B")).toBeVisible();
  });

  test("a reload mid-run returns to that run", async ({ request }) => {
    await teamRow("82B").click();
    await tablet.getByRole("button", { name: "Autonomous", exact: true }).click();
    const timer = tablet.getByTestId("skills-timer");
    await expect(timer.getByRole("heading", { name: "82B Beacon · Autonomous" })).toBeVisible();
    await timer.getByRole("button", { name: "Start", exact: true }).click();
    // Autonomous is the set's own type, so the run follows the set and asks before leaving it.
    await timer.getByRole("group", { name: "This field will leave the shared timer" }).getByRole("button", { name: "Continue" }).click();
    await expect(timer.getByText(/^Running · On its own timer$/)).toBeVisible({ timeout: 10_000 });

    await tablet.reload();
    await expect(tablet.getByTestId("skills-timer").getByRole("heading", { name: "82B Beacon · Autonomous" })).toBeVisible({ timeout: 20_000 });
    await expect(tablet.getByTestId("skills-timer")).toContainText("Running");

    await tablet.getByRole("button", { name: "Discard run" }).click();
    await tablet.getByRole("group", { name: "Discard this run? No attempt is used." }).getByRole("button", { name: "Discard run" }).click();
    await expect(teamRow("82B")).toContainText("Autonomous 3 left", { timeout: 10_000 });
    expect(await attemptsOf(request, "82B")).toHaveLength(3);
  });

  test("Discard run in the scoring screen's timer sheet returns to the team list and uses no attempt", async ({ request }) => {
    await teamRow("82B").click();
    await tablet.getByRole("button", { name: "Autonomous", exact: true }).click();
    await tablet.getByTestId("skills-timer").getByRole("button", { name: "Go to scoring →" }).click();
    await tablet.getByTestId("skills-timer-strip").click();
    const controls = tablet.getByRole("dialog", { name: "Field timer" });
    await controls.getByRole("button", { name: "Discard run" }).click();
    await controls.getByRole("group", { name: "Discard this run? No attempt is used." }).getByRole("button", { name: "Discard run" }).click();
    await expect(teamRow("82B")).toContainText("Autonomous 3 left", { timeout: 10_000 });
    await expect(controls).toHaveCount(0);
    expect(await attemptsOf(request, "82B")).toHaveLength(3);
    expect((await attemptsOf(request, "82B")).filter((entry) => entry.skills_type === "autonomous")).toHaveLength(0);
  });

  test("a roaming tablet reaches a skills field through Skills… in the gear menu", async () => {
    await tablet.getByTestId("scorer-field-button").click();
    await tablet.getByRole("button", { name: "I move around (no field)" }).click();
    await expect(tablet.getByTestId("scorer-field-button")).toHaveText("All fields ▾");

    await tablet.getByRole("button", { name: "Settings" }).click();
    await tablet.getByTestId("scorer-menu").getByRole("button", { name: "Skills…" }).click();
    const question = tablet.getByTestId("field-question");
    await expect(question.getByRole("heading", { name: "Which skills field are you on?" })).toBeVisible();
    await question.getByRole("button", { name: "S1", exact: true }).click();
    await expect(tablet.getByTestId("scorer-field-button")).toHaveText("S1 ▾");
    await expect(teamRow("81A")).toContainText("Driver 2 left");
  });
});
