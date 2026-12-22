import fs from "node:fs";
import { test, expect, type APIRequestContext, type Page } from "@playwright/test";
import { buildSampleCooperativePluginZip } from "./fixtures/buildPluginZip";
import { startIsolatedServer, type IsolatedServer } from "./fixtures/isolatedServer";

const PASSWORD = "command-palette-e2e-pw";

/** The Ctrl-K palette: jump to a match, team, page or common job. */
test.describe.serial("command palette", () => {
  test.describe.configure({ timeout: 120_000 });

  let server: IsolatedServer;
  let token = "";
  let session = 0;
  let page: Page;
  const api = (route: string) => `${server.apiUrl}${route}`;

  async function call(request: APIRequestContext, method: "get" | "post" | "put", route: string, data?: unknown) {
    const response = await request[method](api(route), { headers: { Authorization: `Bearer ${token}` }, data });
    const text = await response.text();
    expect(response.ok(), `${method.toUpperCase()} ${route}: ${text}`).toBeTruthy();
    return text ? JSON.parse(text) : null;
  }

  async function login(target: Page, role: string, path: string) {
    await target.goto(`${server.baseUrl}${path}`);
    await target.getByLabel("Role").fill(role);
    await target.getByLabel("Password").fill(PASSWORD);
    await target.getByRole("button", { name: "Log in" }).click();
  }

  const palette = () => page.getByRole("alertdialog", { name: "Command palette" });
  const box = () => palette().getByRole("combobox");

  async function openWithKeyboard() {
    await page.keyboard.press("Control+k");
    await expect(box()).toBeFocused();
  }

  test.beforeAll(async ({ request, browser }) => {
    server = await startIsolatedServer({ backendPort: 8293, frontendPort: 5354 });
    expect((await request.post(api("/api/event"), { data: { name: "Palette League", password: PASSWORD } })).status()).toBe(201);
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
    for (const [number, name] of [["11A", "Alpha"], ["22B", "Bravo"], ["33C", "Charlie"], ["44D", "Delta"]]) {
      teams.push((await call(request, "post", "/api/teams", { number, name })).id);
    }
    session = (await call(request, "post", "/api/sessions", { label: "Saturday", session_date: "2026-11-07" })).id;
    await call(request, "post", "/api/event/active-session", { session_id: session });
    for (const teamId of teams) {
      await call(request, "post", `/api/sessions/${session}/participants`, { team_id: teamId, checked_in: true });
    }
    const set = (await call(request, "post", "/api/field-sets", { session_id: session, name: "Main Fields" })).id;
    const field = (await call(request, "post", "/api/fields", { session_id: session, field_set_id: set, name: "Field 1" })).id;
    for (let n = 1; n <= 10; n++) {
      await call(request, "post", "/api/matches", {
        session_id: session,
        round_type: "qualification",
        match_number: n,
        field_id: field,
        scheduled_time: new Date(Date.now() + n * 5 * 60_000).toISOString(),
        alliances: [
          { station: "red", team_ids: [teams[(n - 1) % 4]] },
          { station: "blue", team_ids: [teams[n % 4]] },
        ],
      });
    }
    page = await (await browser.newContext()).newPage();
    await login(page, "admin", "/teams");
    await expect(page.getByRole("heading", { level: 1, name: "Palette League" })).toBeVisible({ timeout: 20_000 });
  });

  test.afterAll(() => server?.stop());

  test("a match result opens its scoring page and Back returns to where the palette was opened", async () => {
    await expect(page).toHaveURL(/\/teams$/);
    await openWithKeyboard();
    await box().fill("q1");
    // Q1 is an exact match, so it is first even though Q10 also matches.
    await expect(palette().getByRole("option").first()).toContainText("Q1");
    await expect(palette().getByRole("option").first()).toHaveAttribute("aria-selected", "true");
    await page.keyboard.press("Enter");
    await expect(page).toHaveURL(/\/sessions\/\d+\/matches\/\d+\/score$/);
    await expect(box()).toHaveCount(0);
    await page.getByRole("link", { name: "Back to Teams & divisions" }).click();
    await expect(page).toHaveURL(/\/teams$/);
  });

  test("the header button opens it too", async () => {
    await page.getByRole("button", { name: /Search/ }).click();
    await expect(box()).toBeFocused();
    await page.keyboard.press("Escape");
    await expect(palette()).toHaveCount(0);
  });

  test("a team result filters the Matches tab, also when it is already open", async () => {
    await page.goto(`${server.baseUrl}/sessions/${session}/matches`);
    const filter = page.getByLabel("Search by team number or name");
    await expect(filter).toBeVisible({ timeout: 20_000 });
    await expect(filter).toHaveValue("");
    await openWithKeyboard();
    await box().fill("22b");
    await page.keyboard.press("Enter");
    await expect(page).toHaveURL(/\/matches\?team=22B$/);
    await expect(filter).toHaveValue("22B");
    // Again from the already-open, already-filtered tab.
    await openWithKeyboard();
    await box().fill("44d");
    await page.keyboard.press("Enter");
    await expect(page).toHaveURL(/\/matches\?team=44D$/);
    await expect(filter).toHaveValue("44D");
    // Typing key by key keeps every key, though each one re-runs the root loader.
    await filter.fill("");
    await filter.pressSequentially("Team 22", { delay: 0 });
    await expect(filter).toHaveValue("Team 22");
    await expect(page).toHaveURL(/\/matches\?team=Team\+22$/);
  });

  test("a page result: rank opens the session Rankings tab", async () => {
    await openWithKeyboard();
    await box().fill("rank");
    await expect(palette().getByRole("option").first()).toContainText("Rankings (Saturday)");
    await page.keyboard.press("Enter");
    await expect(page).toHaveURL(new RegExp(`/sessions/${session}/rankings$`));
  });

  test("pair a device lands on Devices with the code field focused", async () => {
    await openWithKeyboard();
    await box().fill("pair");
    await page.keyboard.press("ArrowDown");
    await page.keyboard.press("ArrowUp");
    await page.keyboard.press("Enter");
    await expect(page).toHaveURL(/\/devices$/);
    await expect(page.locator("#pair-code")).toBeFocused();
  });

  test("Escape gives focus back to where it was", async () => {
    const opener = page.getByRole("button", { name: /Search/ });
    await opener.focus();
    await openWithKeyboard();
    await page.keyboard.press("Escape");
    await expect(palette()).toHaveCount(0);
    await expect(opener).toBeFocused();
  });

  test("typing s in the palette on Match Control types and does not navigate", async () => {
    await page.goto(`${server.baseUrl}/match-control`);
    await expect(page.getByRole("region", { name: "Next match" })).toBeVisible({ timeout: 20_000 });
    await openWithKeyboard();
    await page.keyboard.type("s");
    await expect(box()).toHaveValue("s");
    await expect(page).toHaveURL(/\/match-control$/);
    await page.keyboard.press("Escape");
  });

  test("a judge has no palette", async ({ browser }) => {
    const judge = await (await browser.newContext()).newPage();
    await login(judge, "judge", "/judge/awards");
    await expect(judge.getByRole("link", { name: "Awards" }).first()).toBeVisible({ timeout: 20_000 });
    await expect(judge.getByRole("button", { name: /Search/ })).toHaveCount(0);
    await judge.keyboard.press("Control+k");
    await expect(judge.getByRole("alertdialog")).toHaveCount(0);
  });
});
