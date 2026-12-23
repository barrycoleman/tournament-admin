import fs from "node:fs";
import { test, expect, type APIRequestContext, type Browser, type Page } from "@playwright/test";
import { buildExampleGamePluginZip } from "./fixtures/buildPluginZip";
import { startIsolatedServer, type IsolatedServer } from "./fixtures/isolatedServer";

const PASSWORD = "referee-violations-e2e-pw";

/** Referee violations on the tablets (referee violations spec): a referee
 * tablet and a scorer tablet paired in the device app, one field, one match,
 * the example game's two violation types and its inspection checklist. */
test.describe.serial("referee violations on the tablets", () => {
  test.describe.configure({ timeout: 120_000 });

  let server: IsolatedServer;
  let token = "";
  let session = 0;
  const teams: Record<string, number> = {};
  let referee: Page;
  let scorer: Page;
  let fieldTv: Page;
  let audienceTv: Page;
  let match = 0;
  const api = (route: string) => `${server.apiUrl}${route}`;

  async function call(request: APIRequestContext, method: "get" | "post" | "put" | "patch" | "delete", route: string, data?: unknown) {
    const response = await request[method](api(route), { headers: { Authorization: `Bearer ${token}` }, data });
    const text = await response.text();
    expect(response.ok(), `${method.toUpperCase()} ${route}: ${text}`).toBeTruthy();
    return text ? JSON.parse(text) : null;
  }

  /** A tablet-sized browser on the device app, paired through the API. */
  async function pairTablet(browser: Browser, request: APIRequestContext, role: string, name: string) {
    const page = await (await browser.newContext({ viewport: { width: 1024, height: 768 } })).newPage();
    await page.goto(`${server.baseUrl}/pair`);
    const code = (await page.getByTestId("pairing-code").textContent())!.replace(" ", "");
    await call(request, "post", "/api/devices/pair", { code, role, name });
    const question = page.getByTestId("field-question");
    await expect(question.getByRole("heading", { name: "Which field are you on?" })).toBeVisible({ timeout: 20_000 });
    await question.getByRole("button", { name: "Field 1", exact: true }).click();
    await expect(page.getByTestId("scorer-field-button")).toHaveText("Field 1 ▾");
    return page;
  }

  const openMatchView = async (page: Page) => {
    // The button's name carries the match's count, e.g. "Violations (2)".
    await page.getByTestId("match-row-Q1").locator("..").getByRole("button", { name: /^Violations/ }).click();
    await expect(page.getByRole("heading", { name: "Q1 on Field 1" })).toBeVisible();
  };

  test.beforeAll(async ({ request, browser }) => {
    server = await startIsolatedServer({ backendPort: 8323, frontendPort: 5384, devicePort: 5385 });
    expect((await request.post(api("/api/event"), { data: { name: "Violations League", password: PASSWORD } })).status()).toBe(201);
    token = (await (await request.post(api("/api/auth/login"), { data: { role: "admin", password: PASSWORD } })).json()).access_token;
    const uploaded = await request.post(api("/api/plugins/games"), {
      headers: { Authorization: `Bearer ${token}` },
      multipart: { file: { name: "plugin.zip", mimeType: "application/zip", buffer: fs.readFileSync(await buildExampleGamePluginZip()) } },
    });
    expect(uploaded.status()).toBe(201);
    await call(request, "post", "/api/event/game-plugin", { name: "example-game" });
    session = (await call(request, "post", "/api/sessions", { label: "Saturday" })).id;
    await call(request, "post", "/api/event/active-session", { session_id: session });
    const set = (await call(request, "post", "/api/field-sets", { session_id: session, name: "Main Fields" })).id;
    const field = (await call(request, "post", "/api/fields", { session_id: session, field_set_id: set, name: "Field 1" })).id;
    for (const number of ["881V", "882V", "883V", "884V"]) {
      teams[number] = (await call(request, "post", "/api/teams", { number, name: `Violation Team ${number}` })).id;
      await call(request, "post", `/api/sessions/${session}/participants`, { team_id: teams[number], checked_in: true });
    }
    match = (await call(request, "post", "/api/matches", {
      session_id: session,
      round_type: "qualification",
      match_number: 1,
      field_id: field,
      alliances: [
        { station: "red", team_ids: [teams["881V"], teams["882V"]] },
        { station: "blue", team_ids: [teams["883V"], teams["884V"]] },
      ],
    })).id;
    // The example game has an inspection checklist, so inspection is on.
    await call(request, "put", `/api/sessions/${session}/inspections/${teams["881V"]}`, {
      action: "partial",
      checked_keys: ["size"],
      notes: "Left wheel is loose",
    });
    referee = await pairTablet(browser, request, "referee", "Referee Tablet");
    scorer = await pairTablet(browser, request, "scorer", "Scorer Tablet");
  });

  test.afterAll(() => server?.stop());

  test("a referee records two minors, the third asks, and Make it a major shows on the match view", async () => {
    await openMatchView(referee);
    await referee.getByRole("button", { name: "Record for 881V" }).click();
    await expect(referee.getByRole("heading", { name: "881V Violation Team 881V" })).toBeVisible();
    await referee.getByRole("button", { name: "Crossing the line 0/3" }).click();
    await expect(referee.getByRole("status")).toContainText("Recorded Crossing the line.");
    await referee.getByRole("button", { name: "Crossing the line 1/3" }).click();
    await expect(referee.getByRole("button", { name: "Crossing the line 2/3" })).toBeVisible();
    await expect(referee.getByRole("button", { name: "Make it a major" })).toHaveCount(0);
    await referee.getByRole("button", { name: "Crossing the line 2/3" }).click();
    await expect(referee.getByText("3rd Crossing the line for", { exact: false })).toBeVisible();
    await referee.getByRole("button", { name: "Make it a major" }).click();
    await expect(referee.getByRole("button", { name: "Make it a major" })).toHaveCount(0);
    await referee.getByRole("button", { name: "Close", exact: true }).click();
    await expect(referee.getByText("Major Crossing the line x1")).toBeVisible();
  });

  test("a type added by the referee reaches the scorer tablet's view live, read-only", async () => {
    await openMatchView(scorer);
    await expect(scorer.getByText("Major Crossing the line x1")).toBeVisible();
    await expect(scorer.getByRole("button", { name: /^Record for/ })).toHaveCount(0);
    await expect(scorer.getByText(/Holding/)).toHaveCount(0);

    await referee.getByRole("button", { name: "Record for 882V" }).click();
    await referee.getByRole("button", { name: "New type" }).click();
    await referee.getByLabel("Label").fill("Holding");
    await referee.getByRole("button", { name: "Save", exact: true }).click();
    await expect(referee.getByRole("status")).toContainText("Recorded Holding.");

    await expect(scorer.getByText("Holding 1/3")).toBeVisible({ timeout: 10_000 });
    await expect(scorer.getByRole("button", { name: /^Record for/ })).toHaveCount(0);
    // The scorer can still open history, which has no record buttons.
    await scorer.getByRole("button", { name: "History" }).first().click();
    await expect(scorer.getByRole("button", { name: "Add note" })).toHaveCount(0);
    await expect(scorer.getByRole("heading", { name: "History" })).toBeVisible();
  });

  test("the referee reads the team's inspection comment from the sheet", async () => {
    await referee.getByRole("button", { name: "Close", exact: true }).click();
    await referee.getByRole("button", { name: "Record for 881V" }).click();
    await referee.getByRole("button", { name: "Inspection", exact: true }).click();
    await expect(referee.getByText("Left wheel is loose")).toBeVisible();
    await expect(referee.getByText("Robot fits inside the sizing box")).toBeVisible();
  });

  test("Teams… opens a team's sheet outside any match", async () => {
    await referee.reload();
    await referee.getByRole("button", { name: "Settings" }).click();
    await referee.getByRole("button", { name: "Teams…" }).click();
    const teamsList = referee.getByRole("dialog", { name: "Teams…" });
    await teamsList.getByRole("searchbox").fill("884");
    await expect(teamsList.getByRole("button", { name: /883V/ })).toHaveCount(0);
    await teamsList.getByRole("button", { name: /884V/ }).click();
    await expect(referee.getByRole("heading", { name: "884V Violation Team 884V" })).toBeVisible();
    await referee.getByRole("button", { name: "Add note" }).click();
    await referee.getByRole("textbox").fill("Arm loose last match");
    await referee.getByRole("button", { name: "Save", exact: true }).click();
    await expect(referee.getByText("Arm loose last match")).toBeVisible();
  });

  /** A 1280x720 display paired through the API and put in the field's field group or the audience group. */
  async function pairTv(browser: Browser, request: APIRequestContext, name: string, kind: "field" | "audience") {
    const page = await (await browser.newContext({ viewport: { width: 1280, height: 720 } })).newPage();
    await page.goto(`${server.baseUrl}/pair`);
    const code = (await page.getByTestId("pairing-code").textContent())!.replace(" ", "");
    const paired = await call(request, "post", "/api/devices/pair", { code, role: "display_device", name });
    await expect(page.getByText(name)).toBeVisible({ timeout: 15_000 });
    const groups = (await call(request, "get", `/api/displays?session_id=${session}`)).groups as { id: number; kind: string }[];
    const group = groups.find((g) => g.kind === kind)!;
    if (kind === "audience") await call(request, "patch", `/api/displays/groups/${group.id}`, { screen: "in_match" });
    await call(request, "put", "/api/displays/assignments", { session_id: session, device_id: paired.id, group_id: group.id });
    return page;
  }

  test("a yellow card shows beside the team on the field TV's Next Match and In Match, and never on the audience TV", async ({ request, browser }) => {
    fieldTv = await pairTv(browser, request, "Field TV", "field");
    audienceTv = await pairTv(browser, request, "Audience TV", "audience");
    await expect(fieldTv.getByTestId(`band-number-${teams["881V"]}`)).toBeVisible({ timeout: 15_000 });
    // The earlier tests left 881V with a major (a dot, no card) and 884V clean.
    await expect(fieldTv.getByTestId(`band-violation-${teams["881V"]}`).getByRole("img", { name: /violations?$/ })).toBeVisible({ timeout: 15_000 });
    await expect(fieldTv.getByRole("img", { name: "Yellow card" })).toHaveCount(0);
    await expect(fieldTv.getByTestId(`band-violation-${teams["884V"]}`)).toHaveCount(0);

    await call(request, "post", "/api/violations", { team_id: teams["881V"], level: "yellow_card", match_id: match });
    const marker = fieldTv.getByTestId(`band-violation-${teams["881V"]}`);
    await expect(marker.getByRole("img", { name: "Yellow card" })).toBeVisible({ timeout: 15_000 });
    await expect(fieldTv.getByRole("img", { name: "Yellow card" })).toHaveCount(1);
    await expect(fieldTv.getByTestId(`band-violation-${teams["884V"]}`)).toHaveCount(0);

    // Once the match is running, the field TV's In Match view keeps the marker; the audience's does not have one.
    await call(request, "post", `/api/matches/${match}/start`, {});
    await expect(fieldTv.getByTestId("clock")).toBeVisible({ timeout: 15_000 });
    await expect(fieldTv.getByTestId(`band-violation-${teams["881V"]}`).getByRole("img", { name: "Yellow card" })).toBeVisible();
    await expect(audienceTv.getByTestId("clock")).toBeVisible({ timeout: 15_000 });
    await expect(audienceTv.getByTestId("band-red")).toBeVisible();
    await expect(audienceTv.getByRole("img", { name: "Yellow card" })).toHaveCount(0);
    await expect(audienceTv.getByTestId(/^band-violation-/)).toHaveCount(0);
  });
  async function adminPage(browser: Browser): Promise<Page> {
    const page = await (await browser.newContext({ viewport: { width: 1280, height: 900 } })).newPage();
    await page.goto(`${server.baseUrl}/login`);
    await page.getByLabel("Role").fill("admin");
    await page.getByLabel("Password").fill(PASSWORD);
    await page.getByRole("button", { name: "Log in" }).click();
    await expect(page).not.toHaveURL(/\/login/);
    return page;
  }

  test("the admin's Violations page shows the major, edits its note and deletes a minor, and the referee's count follows", async ({ browser }) => {
    const admin = await adminPage(browser);
    await admin.getByRole("link", { name: "Violations", exact: true }).click();
    await expect(admin).toHaveURL(/\/violations$/);
    const entries = admin.getByRole("table", { name: "Entries" });
    const majorRow = entries.getByRole("row").filter({ hasText: "Major" }).filter({ hasText: "881V" });
    await expect(majorRow).toHaveCount(1);

    await majorRow.getByRole("button", { name: "Edit" }).click();
    await entries.getByLabel("Note").fill("Pushed twice");
    await entries.getByRole("button", { name: "Save", exact: true }).click();
    await expect(entries.getByRole("row").filter({ hasText: "Pushed twice" })).toHaveCount(1);

    // The referee tablet shows 882V's Holding count; deleting that minor here updates it live.
    await referee.reload();
    await openMatchView(referee);
    await expect(referee.getByText("Holding 1/3")).toBeVisible();
    const holdingRow = entries.getByRole("row").filter({ hasText: "Holding" }).filter({ hasText: "882V" });
    await expect(holdingRow).toHaveCount(1);
    await holdingRow.getByRole("button", { name: "Delete" }).click();
    await admin.getByRole("alertdialog").getByRole("button", { name: "Yes, delete" }).click();
    await expect(holdingRow).toHaveCount(0);
    await expect(referee.getByText("Holding 1/3")).toHaveCount(0, { timeout: 10_000 });

    // Filtering by level narrows the list; the type table can archive.
    await admin.getByLabel("Level").selectOption("yellow_card");
    await expect(entries.getByRole("row")).toHaveCount(2);
    await admin.getByLabel("Level").selectOption("");
    const typesTable = admin.getByRole("table", { name: "Violation types" });
    await typesTable.getByRole("row").filter({ hasText: "Holding" }).getByRole("button", { name: "Archive" }).click();
    await expect(admin.getByRole("table", { name: "Archived types" }).getByText("Holding")).toBeVisible();
    await referee.getByRole("button", { name: "Close", exact: true }).click();

    // The referee's team note can be corrected, then deleted, from here.
    const notes = admin.getByRole("list", { name: "Team notes" });
    const note = notes.getByRole("listitem").filter({ hasText: "Arm loose last match" });
    await note.getByRole("button", { name: "Edit" }).click();
    await notes.getByLabel("Note").fill("Arm tightened");
    await notes.getByRole("button", { name: "Save", exact: true }).click();
    await expect(notes.getByText("Arm tightened")).toBeVisible();
    await expect(notes.getByText("Arm loose last match")).toHaveCount(0);
    await notes.getByRole("listitem").filter({ hasText: "Arm tightened" }).getByRole("button", { name: "Delete" }).click();
    const confirm = admin.getByRole("alertdialog");
    await expect(confirm.getByRole("heading", { name: "Delete note" })).toBeVisible();
    await confirm.getByRole("button", { name: "Yes, delete" }).click();
    await expect(admin.getByText("Arm tightened")).toHaveCount(0);
  });

  test("the scoring page's Violations button opens the match view with record rights", async ({ browser }) => {
    const admin = await adminPage(browser);
    await admin.goto(`${server.baseUrl}/sessions/${session}/matches/${match}/score`);
    await admin.getByRole("button", { name: "Violations", exact: true }).click();
    const dialog = admin.getByRole("alertdialog");
    await expect(dialog.getByRole("heading", { name: "Q1 on Field 1" })).toBeVisible();
    await expect(dialog.getByText("RED", { exact: true })).toBeVisible();
    await dialog.getByRole("button", { name: "Record for 883V" }).click();
    await expect(dialog.getByRole("heading", { name: "883V Violation Team 883V" })).toBeVisible();
    await dialog.getByRole("button", { name: "Close", exact: true }).click();
    await expect(dialog.getByRole("heading", { name: "Q1 on Field 1" })).toBeVisible();
    await dialog.getByRole("button", { name: "Close", exact: true }).click();
    await expect(dialog).toHaveCount(0);
  });
});
