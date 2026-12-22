import fs from "node:fs";
import { test, expect, type APIRequestContext, type Page } from "@playwright/test";
import { buildSampleCooperativePluginZip } from "./fixtures/buildPluginZip";
import { startIsolatedServer, type IsolatedServer } from "./fixtures/isolatedServer";

const PASSWORD = "meet-day-speed-e2e-pw";

/** Match Control's keyboard loop and the scoring page's mid-clock submit guard, end to end. */
test.describe.serial("meet-day speed: Match Control keyboard", () => {
  test.describe.configure({ timeout: 120_000 });

  let server: IsolatedServer;
  let token = "";
  let session = 0;
  let audienceGroup = 0;
  let page: Page;
  const api = (route: string) => `${server.apiUrl}${route}`;

  async function call(request: APIRequestContext, method: "get" | "post" | "put" | "patch", route: string, data?: unknown) {
    const response = await request[method](api(route), { headers: { Authorization: `Bearer ${token}` }, data });
    const text = await response.text();
    expect(response.ok(), `${method.toUpperCase()} ${route}: ${text}`).toBeTruthy();
    return text ? JSON.parse(text) : null;
  }

  const audienceScreen = async (request: APIRequestContext) =>
    ((await call(request, "get", `/api/displays?session_id=${session}`)).groups as { id: number; screen: string }[]).find(
      (group) => group.id === audienceGroup
    )!.screen;
  const nextRegion = () => page.getByRole("region", { name: "Next match" });
  const timerRegion = () => page.getByRole("region", { name: "Timer" });

  test.beforeAll(async ({ request, browser }) => {
    server = await startIsolatedServer({ backendPort: 8283, frontendPort: 5344 });
    expect((await request.post(api("/api/event"), { data: { name: "Meet Day League", password: PASSWORD } })).status()).toBe(201);
    token = (await (await request.post(api("/api/auth/login"), { data: { role: "admin", password: PASSWORD } })).json()).access_token;
    const uploaded = await request.post(api("/api/plugins/games"), {
      headers: { Authorization: `Bearer ${token}` },
      multipart: {
        file: { name: "plugin.zip", mimeType: "application/zip", buffer: fs.readFileSync(await buildSampleCooperativePluginZip()) },
      },
    });
    expect(uploaded.status()).toBe(201);
    await call(request, "post", "/api/event/game-plugin", { name: "sample_cooperative" });
    await call(request, "put", "/api/event/inspection", { mode: "off" });
    const teams: number[] = [];
    for (const [number, name] of [["11A", "Alpha"], ["22B", "Bravo"], ["33C", "Charlie"], ["44D", "Delta"], ["55E", "Echo"], ["66F", "Foxtrot"]]) {
      teams.push((await call(request, "post", "/api/teams", { number, name })).id);
    }
    session = (await call(request, "post", "/api/sessions", { label: "Saturday", session_date: "2026-11-07" })).id;
    await call(request, "post", "/api/event/active-session", { session_id: session });
    for (const teamId of teams) {
      await call(request, "post", `/api/sessions/${session}/participants`, { team_id: teamId, checked_in: true });
    }
    const set = (await call(request, "post", "/api/field-sets", { session_id: session, name: "Main Fields" })).id;
    const field = (await call(request, "post", "/api/fields", { session_id: session, field_set_id: set, name: "Field 1" })).id;
    for (let n = 1; n <= 6; n++) {
      await call(request, "post", "/api/matches", {
        session_id: session,
        round_type: "qualification",
        match_number: n,
        field_id: field,
        scheduled_time: new Date(Date.now() + n * 5 * 60_000).toISOString(),
        alliances: [
          { station: "red", team_ids: [teams[(n - 1) % 6]] },
          { station: "blue", team_ids: [teams[n % 6]] },
        ],
      });
    }
    const groups = (await call(request, "get", `/api/displays?session_id=${session}`)).groups as { id: number; kind: string; field_set_id: number | null }[];
    audienceGroup = groups.find((group) => group.kind === "audience" && group.field_set_id === set)!.id;

    page = await (await browser.newContext()).newPage();
    await page.goto(`${server.baseUrl}/match-control`);
    await page.getByLabel("Role").fill("admin");
    await page.getByLabel("Password").fill(PASSWORD);
    await page.getByRole("button", { name: "Log in" }).click();
    await expect(nextRegion()).toContainText("Q1 · Field 1", { timeout: 20_000 });
  });

  test.afterAll(() => server?.stop());

  test("keyboard loop runs a match without the mouse", async () => {
    await page.keyboard.press("Space");
    await expect(timerRegion()).toContainText("Q1 · Field 1", { timeout: 10_000 });
    await expect(page.getByTestId("mc-clock")).toBeVisible();

    await page.keyboard.press("s");
    await expect(page).toHaveURL(/\/sessions\/\d+\/matches\/\d+\/score$/);
    await expect(page.getByRole("link", { name: "Back to Match Control" })).toBeVisible();
    await page.getByLabel("Score", { exact: true }).first().fill("12");

    await page.getByRole("button", { name: "Submit", exact: true }).click();
    const guard = page.getByRole("alertdialog", { name: "Clock still running" });
    await expect(guard).toBeVisible();
    await expect(guard).toContainText("You can submit when the match ends.");
    await expect(page.getByRole("button", { name: "Submit now" })).toHaveCount(0);
    await guard.getByRole("button", { name: "Keep scoring" }).click();
    await expect(guard).toHaveCount(0);

    await page.getByRole("link", { name: "Back to Match Control" }).click();
    await expect(page).toHaveURL(/\/match-control$/);
    // The blocked Submit did not stop the clock, so Q2 waits until the operator ends Q1's (here with the keyboard, then a confirm).
    await expect(page.getByRole("button", { name: "Start", exact: true })).toBeDisabled();
    await page.keyboard.press("e");
    await page.getByRole("alertdialog", { name: "End the match early?" }).getByRole("button", { name: "End early" }).click();
    // With the match ended, Submit works.
    await page.keyboard.press("s");
    await expect(page).toHaveURL(/\/sessions\/\d+\/matches\/\d+\/score$/);
    await page.getByRole("button", { name: "Submit", exact: true }).click();
    await expect(page.getByRole("alertdialog", { name: "Clock still running" })).toHaveCount(0);
    await page.getByRole("link", { name: "Back to Match Control" }).click();
    await expect(page).toHaveURL(/\/match-control$/);
    await expect(nextRegion()).toContainText("Q2 · Field 1", { timeout: 10_000 });
    await expect(page.getByRole("button", { name: "Start", exact: true })).toBeEnabled({ timeout: 10_000 });
    await page.keyboard.press("Space");
    await expect(timerRegion()).toContainText("Q2 · Field 1", { timeout: 10_000 });
  });

  test("up next click queues a match", async () => {
    await page.getByRole("button", { name: /^Q5 · Field 1/ }).click();
    await expect(nextRegion()).toContainText("Q5 · Field 1", { timeout: 10_000 });
    await call(
      page.request,
      "put",
      `/api/field-sets/${(await call(page.request, "get", `/api/field-sets?session_id=${session}`))[0].id}/queued-match`,
      { match_id: null }
    );
    await expect(nextRegion()).toContainText("Q3 · Field 1", { timeout: 10_000 });
  });

  test("shortcuts are ignored while typing", async () => {
    await page.keyboard.press("n");
    const select = page.getByLabel("Queue match");
    await expect(select).toBeVisible();
    await select.focus();
    await page.keyboard.press("e");
    await page.keyboard.press("s");
    await expect(page.getByRole("alertdialog")).toHaveCount(0);
    await expect(page).toHaveURL(/\/match-control$/);
    await page.getByRole("button", { name: "Change" }).click();
    await expect(select).toHaveCount(0);
  });

  test("e asks before ending", async () => {
    await page.locator("body").click({ position: { x: 1, y: 1 } });
    await page.keyboard.press("e");
    const dialog = page.getByRole("alertdialog", { name: "End the match early?" });
    await expect(dialog).toBeVisible();
    await dialog.getByRole("button", { name: "Cancel" }).click();
    await expect(dialog).toHaveCount(0);
    await expect(page.getByRole("button", { name: "End early" })).toBeVisible();
    await expect(page.getByTestId("mc-clock")).toBeVisible();
  });

  test("1-4 change the audience screen", async ({ request }) => {
    const screens: [string, string][] = [["1", "match_intro"], ["2", "in_match"], ["3", "last_scored_match"], ["4", "teamwork_rankings"]];
    for (const [key, screen] of screens) {
      await page.keyboard.press(key);
      await expect.poll(() => audienceScreen(request), { timeout: 10_000 }).toBe(screen);
    }
  });

  test("back from the matches tab goes to matches", async () => {
    await page.goto(`${server.baseUrl}/sessions/${session}/matches`);
    await page.getByRole("link", { name: "Score", exact: true }).first().click();
    await expect(page).toHaveURL(/\/matches\/\d+\/score$/);
    await page.getByRole("link", { name: "Back to matches" }).click();
    await expect(page).toHaveURL(new RegExp(`/sessions/${session}/matches$`));
  });
});
