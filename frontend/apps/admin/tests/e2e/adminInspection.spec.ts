import fs from "node:fs";
import { test, expect, type APIRequestContext, type Browser, type Page } from "@playwright/test";
import { buildSampleCooperativePluginZip } from "./fixtures/buildPluginZip";
import { startIsolatedServer, type IsolatedServer } from "./fixtures/isolatedServer";

const PASSWORD = "admin-inspection-e2e-pw";
const ALL_KEYS = ["size", "weight", "edges", "parts", "number", "start"];

interface Detail {
  status: string;
  updated_by: string | null;
  history: { action: string; status_after: string; actor: string; reason: string | null }[];
}

/** The admin's inspection views (robot inspections spec): the session's
 * Inspection tab, the Check-In column and its menu, the Today card, Skills
 * Control and the front desk, under the shipped sample game's checklist. */
test.describe.serial("admin inspection views", () => {
  test.describe.configure({ timeout: 120_000 });

  let server: IsolatedServer;
  let token = "";
  let session = 0;
  const teams: Record<string, number> = {};
  let admin: Page;
  const api = (route: string) => `${server.apiUrl}${route}`;

  async function call(request: APIRequestContext, method: "get" | "post" | "put", route: string, data?: unknown, bearer = token) {
    const response = await request[method](api(route), { headers: { Authorization: `Bearer ${bearer}` }, data });
    const text = await response.text();
    expect(response.ok(), `${method.toUpperCase()} ${route}: ${text}`).toBeTruthy();
    return text ? JSON.parse(text) : null;
  }

  async function logIn(browser: Browser, role: string, path: string): Promise<Page> {
    const page = await (await browser.newContext()).newPage();
    await page.goto(`${server.baseUrl}${path}`);
    await page.getByLabel("Role").fill(role);
    await page.getByLabel("Password").fill(PASSWORD);
    await page.getByRole("button", { name: "Log in" }).click();
    return page;
  }

  /** An inspector tablet paired through the API; returns its access token. */
  async function pairInspector(request: APIRequestContext, name: string): Promise<string> {
    const opened = await (await request.post(api("/api/pairing"))).json();
    await call(request, "post", "/api/devices/pair", { code: opened.code, role: "inspector", name });
    const polled = await (
      await request.get(api(`/api/pairing/${opened.id}`), { headers: { "X-Pairing-Key": opened.poll_key } })
    ).json();
    expect(polled.status).toBe("paired");
    return (await (await request.post(api("/api/auth/device"), { data: { device_token: polled.device_token } })).json()).access_token;
  }

  const detailOf = (request: APIRequestContext, number: string) =>
    call(request, "get", `/api/sessions/${session}/inspections/${teams[number]}`) as Promise<Detail>;
  const checkinRow = (number: string) => admin.getByRole("row", { name: new RegExp(number) });

  test.beforeAll(async ({ request, browser }) => {
    server = await startIsolatedServer({ backendPort: 8273, frontendPort: 5334 });
    expect((await request.post(api("/api/event"), { data: { name: "Admin Inspection League", password: PASSWORD } })).status()).toBe(201);
    token = (await (await request.post(api("/api/auth/login"), { data: { role: "admin", password: PASSWORD } })).json()).access_token;
    const uploaded = await request.post(api("/api/plugins/games"), {
      headers: { Authorization: `Bearer ${token}` },
      multipart: { file: { name: "plugin.zip", mimeType: "application/zip", buffer: fs.readFileSync(await buildSampleCooperativePluginZip()) } },
    });
    expect(uploaded.status()).toBe(201);
    await call(request, "post", "/api/event/game-plugin", { name: "sample_cooperative" });
    await call(request, "put", "/api/skills/settings", { enabled: true, attempts: { autonomous: 3, driver: 3 } });
    session = (await call(request, "post", "/api/sessions", { label: "Saturday", timezone: "UTC" })).id;
    await call(request, "post", "/api/event/active-session", { session_id: session });
    const skillsRow = (await call(request, "post", "/api/field-sets", { session_id: session, name: "Skills Row", purpose: "skills" })).id;
    await call(request, "post", "/api/fields", { session_id: session, field_set_id: skillsRow, name: "S1" });
    for (const [number, name] of [["61A", "Arrow"], ["62B", "Beacon"], ["63C", "Comet"]]) {
      teams[number] = (await call(request, "post", "/api/teams", { number, name })).id;
      await call(request, "post", `/api/sessions/${session}/participants`, { team_id: teams[number], checked_in: true });
    }
    admin = await logIn(browser, "admin", `/sessions/${session}/today`);
  });

  test.afterAll(() => server?.stop());

  test("the admin inspects a team from the Inspection tab and the Today card counts it", async ({ request }) => {
    const card = admin.getByRole("region", { name: "Inspection" });
    await expect(card.getByText("0 of 3 passed")).toBeVisible({ timeout: 20_000 });
    await expect(card).toContainText("Partial 0 · Not started 3 · Field fail 0");

    await card.getByRole("link", { name: "Inspect teams" }).click();
    await expect(admin).toHaveURL(new RegExp(`/sessions/${session}/inspection$`));
    const list = admin.getByRole("list", { name: "Teams to inspect" });
    await list.getByRole("button", { name: /61A/ }).click();
    await expect(admin.getByRole("heading", { name: /61A Arrow/ })).toBeVisible();
    await admin.getByRole("button", { name: "Check all" }).click();
    await admin.getByRole("button", { name: "Complete" }).click();
    await expect(list.getByRole("button", { name: /61A/ })).toContainText("Passed");

    const saved = await detailOf(request, "61A");
    expect(saved.status).toBe("passed");
    expect(saved.updated_by).toBe("Admin");

    await admin.locator("nav.app-nav--sub").getByRole("link", { name: "Today" }).click();
    await expect(card.getByText("1 of 3 passed")).toBeVisible();
    await expect(card.getByRole("progressbar")).toHaveAttribute("value", "1");
  });

  test("the admin marks field fail from Check-In, sees it in History, and clears it", async ({ request }) => {
    await admin.locator("nav.app-nav--sub").getByRole("link", { name: "Check-In" }).click();
    await expect(admin.getByRole("columnheader", { name: "Inspection" })).toBeVisible({ timeout: 10_000 });
    await expect(checkinRow("61A")).toContainText("Passed");
    await expect(checkinRow("62B")).toContainText("Not started");

    await admin.getByRole("button", { name: "Inspection actions for Arrow" }).click();
    await admin.getByRole("menuitem", { name: "Field fail" }).click();
    const dialog = admin.getByRole("alertdialog", { name: "Field fail: 61A" });
    await expect(dialog.getByRole("button", { name: "Mark field fail" })).toBeDisabled();
    await dialog.getByLabel("Reason").fill("Arm over the size limit");
    await dialog.getByRole("button", { name: "Mark field fail" }).click();
    await expect(dialog).toHaveCount(0);
    await expect(checkinRow("61A")).toContainText("Field fail");

    await admin.getByRole("button", { name: "Inspection actions for Arrow" }).click();
    await expect(admin.getByRole("menuitem", { name: "Field fail", exact: true })).toHaveCount(0);
    await admin.getByRole("menuitem", { name: "History" }).click();
    const history = admin.getByRole("alertdialog", { name: "Inspection history: 61A Arrow" });
    const rows = history.getByRole("row");
    await expect(rows).toHaveCount(3);
    await expect(rows.nth(1)).toContainText("Field fail");
    await expect(rows.nth(1)).toContainText("Admin");
    await expect(rows.nth(1)).toContainText("Arm over the size limit");
    await expect(rows.nth(2)).toContainText("Passed");
    await history.getByRole("button", { name: "Close" }).click();

    await admin.getByRole("button", { name: "Inspection actions for Arrow" }).click();
    await admin.getByRole("menuitem", { name: "Clear field fail" }).click();
    await expect(checkinRow("61A")).toContainText("Passed");
    const cleared = await detailOf(request, "61A");
    expect(cleared.status).toBe("passed");
    expect(cleared.history[0]).toMatchObject({ action: "clear_field_fail", actor: "Admin" });
  });

  test("a tablet's save shows up on the admin Check-In tab without a reload", async ({ request }) => {
    await expect(checkinRow("62B")).toContainText("Not started");
    const tablet = await pairInspector(request, "Inspection Table");
    await call(
      request,
      "put",
      `/api/sessions/${session}/inspections/${teams["62B"]}`,
      { action: "partial", checked_keys: ["size"], notes: "" },
      tablet
    );
    await expect(checkinRow("62B")).toContainText("Partial", { timeout: 10_000 });
    expect((await detailOf(request, "62B")).updated_by).toBe("Inspection Table");
  });

  test("Skills Control does not offer a team that hasn't passed", async ({ browser }) => {
    const page = await logIn(browser, "admin", "/skills-control");
    const card = page.getByRole("region", { name: "Skills Row" });
    await card.getByRole("row", { name: "S1" }).getByRole("button", { name: "Start run" }).click();
    const dialog = page.getByRole("alertdialog", { name: "Start a run on S1" });
    const options = dialog.getByLabel("Team").getByRole("option");
    await expect(options).toHaveText(["Choose a team…", "61A Arrow"], { timeout: 10_000 });
    await page.context().close();
  });

  test("the front desk sees inspection status read only", async ({ browser }) => {
    const page = await logIn(browser, "front_desk", "/login");
    await expect(page).toHaveURL(/\/checkin$/, { timeout: 20_000 });
    const row = (number: string) => page.getByRole("listitem").filter({ hasText: number });
    await expect(row("61A")).toContainText("Passed");
    await expect(row("62B")).toContainText("Partial");
    await expect(row("63C")).toContainText("Not started");
    for (const label of ["Inspect", "Field fail", "Clear field fail", "History"]) {
      await expect(page.getByRole("button", { name: label })).toHaveCount(0);
    }
    await expect(page.getByRole("button", { name: /Inspection actions/ })).toHaveCount(0);
    await page.context().close();
  });

  test("turning inspection off hides the Inspection tab and the Check-In column", async ({ request }) => {
    const nav = admin.locator("nav.app-nav--sub");
    await expect(nav.getByRole("link", { name: "Inspection" })).toBeVisible();
    await expect(admin.getByRole("columnheader", { name: "Inspection" })).toBeVisible();
    await call(request, "put", "/api/event/inspection", { mode: "off" });
    // Live, without a reload.
    await expect(nav.getByRole("link", { name: "Inspection" })).toHaveCount(0, { timeout: 10_000 });
    await expect(admin.getByRole("columnheader", { name: "Inspection" })).toHaveCount(0);
    await expect(admin.getByRole("button", { name: /Inspection actions/ })).toHaveCount(0);
  });
});
