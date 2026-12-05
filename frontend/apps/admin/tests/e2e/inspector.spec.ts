import fs from "node:fs";
import { test, expect, type APIRequestContext, type Browser, type Page } from "@playwright/test";
import { buildSampleCooperativePluginZip } from "./fixtures/buildPluginZip";
import { startIsolatedServer, type IsolatedServer } from "./fixtures/isolatedServer";

const PASSWORD = "inspector-e2e-pw";
const TABLET = "Inspection Table";

interface Detail {
  status: string;
  checked_keys: string[];
  notes: string;
  history: { action: string; status_after: string; actor: string }[];
}

/** The inspector tablet end to end (robot inspections spec): the shipped
 * sample game's checklist, three checked-in teams and a tablet paired as an
 * inspector through the API. */
test.describe.serial("inspector tablet", () => {
  test.describe.configure({ timeout: 120_000 });

  let server: IsolatedServer;
  let token = "";
  let session = 0;
  const teams: Record<string, number> = {};
  let tablet: Page;
  const api = (route: string) => `${server.apiUrl}${route}`;

  async function call(request: APIRequestContext, method: "get" | "post" | "put" | "delete", route: string, data?: unknown) {
    const response = await request[method](api(route), { headers: { Authorization: `Bearer ${token}` }, data });
    const text = await response.text();
    expect(response.ok(), `${method.toUpperCase()} ${route}: ${text}`).toBeTruthy();
    return text ? JSON.parse(text) : null;
  }

  async function pairTablet(browser: Browser, request: APIRequestContext, name: string) {
    const page = await (await browser.newContext({ viewport: { width: 1024, height: 768 } })).newPage();
    await page.goto(`${server.baseUrl}/pair`);
    const code = (await page.getByTestId("pairing-code").textContent())!.replace(" ", "");
    await call(request, "post", "/api/devices/pair", { code, role: "inspector", name });
    return page;
  }

  const teamRow = (number: string) => tablet.getByTestId(`inspection-team-${number}`);
  const detailOf = (request: APIRequestContext, number: string) =>
    call(request, "get", `/api/sessions/${session}/inspections/${teams[number]}`) as Promise<Detail>;

  test.beforeAll(async ({ request, browser }) => {
    server = await startIsolatedServer({ backendPort: 8243, frontendPort: 5304, devicePort: 5305 });
    expect((await request.post(api("/api/event"), { data: { name: "Inspection League", password: PASSWORD } })).status()).toBe(201);
    token = (await (await request.post(api("/api/auth/login"), { data: { role: "admin", password: PASSWORD } })).json()).access_token;
    const uploaded = await request.post(api("/api/plugins/games"), {
      headers: { Authorization: `Bearer ${token}` },
      multipart: { file: { name: "plugin.zip", mimeType: "application/zip", buffer: fs.readFileSync(await buildSampleCooperativePluginZip()) } },
    });
    expect(uploaded.status()).toBe(201);
    await call(request, "post", "/api/event/game-plugin", { name: "sample_cooperative" });
    session = (await call(request, "post", "/api/sessions", { label: "Saturday" })).id;
    await call(request, "post", "/api/event/active-session", { session_id: session });
    for (const [number, name] of [["81A", "Arrow"], ["82B", "Beacon"], ["83C", "Comet"]]) {
      teams[number] = (await call(request, "post", "/api/teams", { number, name })).id;
      await call(request, "post", `/api/sessions/${session}/participants`, { team_id: teams[number], checked_in: true });
    }
    tablet = await pairTablet(browser, request, TABLET);
  });

  test.afterAll(() => server?.stop());

  test("an inspector partially inspects a team, then completes it", async ({ request }) => {
    await expect(teamRow("81A")).toBeVisible({ timeout: 20_000 });
    await expect(tablet.getByTestId(/^inspection-team-/)).toHaveText([/^81A/, /^82B/, /^83C/]);
    await expect(teamRow("81A")).toContainText("Not started");

    await teamRow("81A").click();
    await expect(tablet.getByRole("heading", { name: /81A Arrow/ })).toBeVisible();
    await tablet.getByRole("checkbox", { name: "Robot is under the weight limit" }).check();
    await tablet.getByRole("textbox", { name: "Notes" }).fill("Bumper loose");
    await expect(tablet.getByRole("button", { name: "Complete" })).toBeDisabled();
    await tablet.getByRole("button", { name: "Partial" }).click();

    await expect(teamRow("81A")).toContainText("Partial", { timeout: 10_000 });
    await teamRow("81A").click();
    await expect(tablet.getByRole("checkbox", { name: "Robot is under the weight limit" })).toBeChecked();
    await expect(tablet.getByRole("checkbox", { name: "Robot fits inside the sizing box" })).not.toBeChecked();
    await expect(tablet.getByRole("textbox", { name: "Notes" })).toHaveValue("Bumper loose");
    await expect(tablet.getByText(`Last saved by ${TABLET}`, { exact: false })).toBeVisible();

    await tablet.getByRole("button", { name: "Check all" }).click();
    await tablet.getByRole("button", { name: "Complete" }).click();
    await expect(teamRow("81A")).toContainText("Passed", { timeout: 10_000 });
    // Passed teams sink below the ones still to inspect.
    await expect(tablet.getByTestId(/^inspection-team-/)).toHaveText([/^82B/, /^83C/, /^81A/]);

    const detail = await detailOf(request, "81A");
    expect(detail.status).toBe("passed");
    expect(detail.history).toHaveLength(2);
    expect(detail.history.map((row) => row.actor)).toEqual([TABLET, TABLET]);
  });

  test("cancel asks first and returns the team to Not started", async ({ request }) => {
    await teamRow("81A").click();
    await tablet.getByRole("button", { name: "Cancel" }).click();
    const confirm = tablet.getByRole("alertdialog", { name: "Clear this inspection?" });
    await confirm.getByRole("button", { name: "Keep" }).click();
    await expect(confirm).toHaveCount(0);
    expect((await detailOf(request, "81A")).status).toBe("passed");

    await tablet.getByRole("button", { name: "Cancel" }).click();
    await confirm.getByRole("button", { name: "Yes, clear it" }).click();
    await expect(teamRow("81A")).toContainText("Not started", { timeout: 10_000 });
    const detail = await detailOf(request, "81A");
    expect(detail).toMatchObject({ status: "not_started", checked_keys: [], notes: "" });
  });

  test("a save while the server is unreachable shows the offline message and keeps the ticks", async ({ request }) => {
    await teamRow("82B").click();
    await tablet.getByRole("checkbox", { name: "No sharp edges or loose parts" }).check();
    await tablet.getByRole("textbox", { name: "Notes" }).fill("Check again");
    await tablet.context().route("**/api/sessions/*/inspections/*", (route) =>
      route.request().method() === "PUT" ? route.abort() : route.continue()
    );
    await tablet.getByRole("button", { name: "Partial" }).click();
    await expect(tablet.getByRole("alert")).toHaveText("Offline, changes not saved yet");
    await expect(tablet.getByRole("checkbox", { name: "No sharp edges or loose parts" })).toBeChecked();
    await expect(tablet.getByRole("textbox", { name: "Notes" })).toHaveValue("Check again");
    expect((await detailOf(request, "82B")).status).toBe("not_started");

    // Back online, the same screen saves.
    await tablet.context().unroute("**/api/sessions/*/inspections/*");
    await tablet.getByRole("button", { name: "Partial" }).click();
    await expect(teamRow("82B")).toContainText("Partial", { timeout: 10_000 });
    expect(await detailOf(request, "82B")).toMatchObject({ status: "partial", checked_keys: ["edges"], notes: "Check again" });
  });

  test("pairing form offers the Inspector role", async ({ browser }) => {
    const page = await (await browser.newContext()).newPage();
    await page.goto(`${server.baseUrl}/devices`);
    await page.getByLabel("Role").fill("admin");
    await page.getByLabel("Password").fill(PASSWORD);
    await page.getByRole("button", { name: "Log in" }).click();
    await expect(page.getByRole("heading", { name: "Devices & displays", exact: true, level: 1 })).toBeVisible();
    await expect(page.getByLabel("Role").locator("option", { hasText: "Inspector" })).toHaveCount(1);
  });
});
