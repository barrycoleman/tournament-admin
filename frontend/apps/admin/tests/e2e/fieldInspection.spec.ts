import fs from "node:fs";
import { test, expect, type APIRequestContext, type Browser, type Page } from "@playwright/test";
import { buildSampleCooperativePluginZip } from "./fixtures/buildPluginZip";
import { startIsolatedServer, type IsolatedServer } from "./fixtures/isolatedServer";

const PASSWORD = "field-inspection-e2e-pw";
const ALL_KEYS = ["size", "weight", "edges", "parts", "number", "start"];

interface Detail {
  status: string;
  notes: string;
  history: { action: string; status_after: string; actor: string; reason: string | null }[];
}

/** Inspection at the field (robot inspections spec): the shipped sample game's
 * checklist, three checked-in teams (two passed, one partial), a referee tablet
 * on Field 1, a field TV for Field 1, a skills tablet and a pit check-in TV. */
test.describe.serial("inspection at the field", () => {
  test.describe.configure({ timeout: 120_000 });

  let server: IsolatedServer;
  let token = "";
  let session = 0;
  let skillsField = 0;
  let fieldGroup = 0;
  const teams: Record<string, number> = {};
  let referee: Page;
  let fieldTv: Page;
  let pitTv: Page;
  const api = (route: string) => `${server.apiUrl}${route}`;

  async function call(request: APIRequestContext, method: "get" | "post" | "put" | "patch", route: string, data?: unknown) {
    const response = await request[method](api(route), { headers: { Authorization: `Bearer ${token}` }, data });
    const text = await response.text();
    expect(response.ok(), `${method.toUpperCase()} ${route}: ${text}`).toBeTruthy();
    return text ? JSON.parse(text) : null;
  }

  /** A browser on the device app, paired through the API. */
  async function pair(browser: Browser, request: APIRequestContext, role: string, name: string, viewport = { width: 1024, height: 768 }) {
    const page = await (await browser.newContext({ viewport })).newPage();
    await page.goto(`${server.baseUrl}/pair`);
    const code = (await page.getByTestId("pairing-code").textContent())!.replace(" ", "");
    const paired = await call(request, "post", "/api/devices/pair", { code, role, name });
    return { page, id: paired.id as number };
  }

  const chooseField = async (page: Page, name: string) => {
    const question = page.getByTestId("field-question");
    await expect(question.getByRole("heading", { name: "Which field are you on?" })).toBeVisible({ timeout: 20_000 });
    await question.getByRole("button", { name, exact: true }).click();
  };
  const detailOf = (request: APIRequestContext, number: string) =>
    call(request, "get", `/api/sessions/${session}/inspections/${teams[number]}`) as Promise<Detail>;

  test.beforeAll(async ({ request, browser }) => {
    server = await startIsolatedServer({ backendPort: 8253, frontendPort: 5314, devicePort: 5315 });
    expect((await request.post(api("/api/event"), { data: { name: "Field Inspection League", password: PASSWORD } })).status()).toBe(201);
    token = (await (await request.post(api("/api/auth/login"), { data: { role: "admin", password: PASSWORD } })).json()).access_token;
    const uploaded = await request.post(api("/api/plugins/games"), {
      headers: { Authorization: `Bearer ${token}` },
      multipart: { file: { name: "plugin.zip", mimeType: "application/zip", buffer: fs.readFileSync(await buildSampleCooperativePluginZip()) } },
    });
    expect(uploaded.status()).toBe(201);
    await call(request, "post", "/api/event/game-plugin", { name: "sample_cooperative" });
    await call(request, "put", "/api/skills/settings", { enabled: true, attempts: { autonomous: 3, driver: 3 } });
    session = (await call(request, "post", "/api/sessions", { label: "Saturday" })).id;
    await call(request, "post", "/api/event/active-session", { session_id: session });
    const mainFields = (await call(request, "post", "/api/field-sets", { session_id: session, name: "Main Fields" })).id;
    const fieldOne = (await call(request, "post", "/api/fields", { session_id: session, field_set_id: mainFields, name: "Field 1" })).id;
    const skillsRow = (await call(request, "post", "/api/field-sets", { session_id: session, name: "Skills Row", purpose: "skills" })).id;
    skillsField = (await call(request, "post", "/api/fields", { session_id: session, field_set_id: skillsRow, name: "S1" })).id;
    for (const [number, name] of [["91A", "Arrow"], ["92B", "Beacon"], ["93C", "Comet"]]) {
      teams[number] = (await call(request, "post", "/api/teams", { number, name })).id;
      await call(request, "post", `/api/sessions/${session}/participants`, { team_id: teams[number], checked_in: true });
    }
    for (const number of ["91A", "93C"]) {
      await call(request, "put", `/api/sessions/${session}/inspections/${teams[number]}`, { action: "complete", checked_keys: ALL_KEYS, notes: "" });
    }
    await call(request, "put", `/api/sessions/${session}/inspections/${teams["92B"]}`, { action: "partial", checked_keys: ["size"], notes: "" });
    await call(request, "post", "/api/matches", {
      session_id: session,
      round_type: "qualification",
      match_number: 1,
      field_id: fieldOne,
      scheduled_time: new Date(Date.now() + 10 * 60_000).toISOString(),
      alliances: [
        { station: "red", team_ids: [teams["91A"]] },
        { station: "blue", team_ids: [teams["92B"]] },
      ],
    });

    referee = (await pair(browser, request, "referee", "Referee Tablet")).page;
    const tv = await pair(browser, request, "display_device", "Field TV", { width: 1920, height: 1080 });
    fieldTv = tv.page;
    const groups = (await call(request, "get", `/api/displays?session_id=${session}`)).groups as { id: number; kind: string; field_id: number | null }[];
    fieldGroup = groups.find((group) => group.kind === "field" && group.field_id === fieldOne)!.id;
    await call(request, "put", "/api/displays/assignments", { session_id: session, device_id: tv.id, group_id: fieldGroup });
  });

  test.afterAll(() => server?.stop());

  test("the field TV marks a team that hasn't passed", async () => {
    await expect(fieldTv.getByTestId(`band-number-${teams["91A"]}`)).toHaveText("91A", { timeout: 20_000 });
    await expect(fieldTv.getByTestId(`band-inspection-${teams["92B"]}`)).toHaveText("Partial", { timeout: 10_000 });
    await expect(fieldTv.getByTestId(`band-inspection-${teams["91A"]}`)).toHaveCount(0);
  });

  test("a referee marks field fail with a reason, the TV shows it, and the referee clears it", async ({ request }) => {
    await chooseField(referee, "Field 1");
    await referee.getByTestId("match-row-Q1").click();
    const arrow = referee.getByRole("group", { name: "91A Arrow" });
    const beacon = referee.getByRole("group", { name: "92B Beacon" });
    await expect(beacon).toContainText("Partial");
    await expect(beacon.getByRole("button", { name: "Field fail" })).toHaveCount(0);

    await arrow.getByRole("button", { name: "Field fail" }).click();
    const dialog = referee.getByRole("dialog");
    await expect(dialog).toContainText("91A Arrow");
    await expect(dialog.getByRole("button", { name: "Mark field fail" })).toBeDisabled();
    await dialog.getByRole("textbox", { name: "Reason" }).fill("Arm over the size limit");
    await dialog.getByRole("button", { name: "Mark field fail" }).click();
    await expect(dialog).toHaveCount(0);
    await expect(arrow).toContainText("Field fail");
    await expect(arrow.getByRole("button", { name: "Clear field fail" })).toBeVisible();

    await expect(fieldTv.getByTestId(`band-inspection-${teams["91A"]}`)).toHaveText("Field fail", { timeout: 10_000 });
    const failed = await detailOf(request, "91A");
    expect(failed.status).toBe("field_fail");
    expect(failed.history[0]).toMatchObject({ action: "field_fail", actor: "Referee Tablet", reason: "Arm over the size limit" });

    await arrow.getByRole("button", { name: "Clear field fail" }).click();
    await expect(arrow.getByRole("button", { name: "Field fail" })).toBeVisible({ timeout: 10_000 });
    await expect(fieldTv.getByTestId(`band-inspection-${teams["91A"]}`)).toHaveCount(0, { timeout: 10_000 });
    expect((await detailOf(request, "91A")).status).toBe("passed");
  });

  test("the skills team list leaves out a team that hasn't passed, and a direct start is refused", async ({ browser, request }) => {
    const tablet = (await pair(browser, request, "scorer", "Skills Tablet")).page;
    await chooseField(tablet, "S1");
    await expect(tablet.getByTestId("skills-team-91A")).toBeVisible({ timeout: 10_000 });
    await expect(tablet.getByTestId("skills-team-93C")).toBeVisible();
    await expect(tablet.getByTestId(/^skills-team-/)).toHaveCount(2);
    await expect(tablet.getByTestId("skills-team-92B")).toHaveCount(0);

    const refused = await request.post(api(`/api/fields/${skillsField}/skills-run`), {
      headers: { Authorization: `Bearer ${token}` },
      data: { team_id: teams["92B"], skills_type: "driver" },
    });
    expect(refused.status()).toBe(409);
    expect((await refused.json()).detail).toBe("This team hasn't passed inspection.");

    // Passing the team puts it on the list without a reload.
    await call(request, "put", `/api/sessions/${session}/inspections/${teams["92B"]}`, { action: "complete", checked_keys: ALL_KEYS, notes: "" });
    await expect(tablet.getByTestId("skills-team-92B")).toBeVisible({ timeout: 10_000 });
    await call(request, "put", `/api/sessions/${session}/inspections/${teams["92B"]}`, { action: "partial", checked_keys: ["size"], notes: "" });
    await expect(tablet.getByTestId("skills-team-92B")).toHaveCount(0, { timeout: 10_000 });
    await tablet.context().close();
  });

  test("the check-in TV screen shows the inspection totals", async ({ browser, request }) => {
    const pit = await call(request, "post", "/api/displays/pit-groups", { session_id: session, name: "Pit Check-in" });
    await call(request, "patch", `/api/displays/groups/${pit.id}`, { screen: "checkin_status" });
    const paired = await pair(browser, request, "display_device", "Pit TV", { width: 1920, height: 1080 });
    await call(request, "put", "/api/displays/assignments", { session_id: session, device_id: paired.id, group_id: pit.id });
    pitTv = paired.page;
    const page = pitTv;
    await expect(page.getByRole("heading", { name: "CHECK-IN & INSPECTION" })).toBeVisible({ timeout: 20_000 });
    await expect(page.getByTestId("total-in")).toContainText("3 / 3");
    await expect(page.getByTestId("total-inspected")).toContainText("2 / 3");
    await expect(page.getByTestId("total-partial")).toContainText("1 / 3");
    await expect(page.getByTestId("total-not-started")).toContainText("0 / 3");
    await expect(page.getByTestId("total-field-fail")).toHaveCount(0);
    await expect(page.getByTestId(`checkin-${teams["91A"]}`)).toHaveAttribute("data-state", "passed");
    await expect(page.getByTestId(`checkin-${teams["92B"]}`)).toHaveAttribute("data-state", "partial");
    // Checked in and inspected differ by shape, not only colour.
    await expect(page.getByTestId("total-in").locator("svg")).toHaveAttribute("data-shape", "circle-tick");
    await expect(page.getByTestId("total-inspected").locator("svg")).toHaveAttribute("data-shape", "shield-tick");
    await expect(page.getByTestId(`checkin-${teams["91A"]}`).locator("svg")).toHaveAttribute("data-shape", "shield-tick");
    await expect(page.locator("[data-testid=total-inspected] svg path").first()).toBeVisible();

    // A field fail shows at once, with its own total.
    await call(request, "post", `/api/sessions/${session}/inspections/${teams["93C"]}/field-fail`, { reason: "Loose wheel" });
    await expect(page.getByTestId("total-field-fail")).toContainText("1 / 3", { timeout: 10_000 });
    await expect(page.getByTestId("total-inspected")).toContainText("1 / 3");
    await expect(page.getByTestId(`checkin-${teams["93C"]}`)).toHaveAttribute("data-state", "field_fail");
    await call(request, "post", `/api/sessions/${session}/inspections/${teams["93C"]}/clear-field-fail`);
    await expect(page.getByTestId("total-field-fail")).toHaveCount(0, { timeout: 10_000 });
  });

  test("with inspection off nothing shows", async ({ request }) => {
    await call(request, "put", "/api/event/inspection", { mode: "off" });
    // Every open screen drops its marks without a reload.
    await expect(fieldTv.getByTestId(/^band-inspection-/)).toHaveCount(0, { timeout: 10_000 });
    await expect(fieldTv.getByTestId(`band-number-${teams["92B"]}`)).toHaveText("92B");
    await expect(pitTv.getByRole("heading", { name: "Check-in", exact: true })).toBeVisible({ timeout: 10_000 });
    await expect(pitTv.getByTestId("total-inspected")).toHaveCount(0);
    await expect(pitTv.getByTestId("total-out")).toContainText("0 / 3");
    const beacon = referee.getByRole("group", { name: "92B Beacon" });
    await expect(beacon).not.toContainText("Partial", { timeout: 10_000 });
    await expect(referee.getByRole("button", { name: "Field fail" })).toHaveCount(0);
    await expect(beacon.getByRole("button", { name: "No-show" })).toBeVisible();
  });
});
