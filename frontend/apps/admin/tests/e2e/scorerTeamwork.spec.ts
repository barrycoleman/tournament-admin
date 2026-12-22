import fs from "node:fs";
import { test, expect, type APIRequestContext, type Browser, type Page } from "@playwright/test";
import { buildExampleGamePluginZip } from "./fixtures/buildPluginZip";
import { startIsolatedServer, type IsolatedServer } from "./fixtures/isolatedServer";

const PASSWORD = "scorer-teamwork-e2e-pw";

interface MatchInfo {
  id: number;
  label: string;
  status: string;
  seconds_left_at_finish: number | null;
  alliances: { id: number; station: string; team_ids: number[] }[];
}

/** The scorer tablet's teamwork flow end to end (scorer app spec §3.1–§3.6, §7, §8):
 * two tablets paired in the device app, one teamwork set with three fields and
 * eight qualification matches. */
test.describe.serial("scorer tablet: teamwork", () => {
  test.describe.configure({ timeout: 120_000 });

  let server: IsolatedServer;
  let token = "";
  let session = 0;
  const fields: Record<string, number> = {};
  const numberOf: Record<number, string> = {};
  const matches: Record<string, MatchInfo> = {};
  let tabletA: Page;
  let tabletB: Page;
  let tabletBId = 0;
  const api = (route: string) => `${server.apiUrl}${route}`;

  async function call(request: APIRequestContext, method: "get" | "post" | "put" | "patch" | "delete", route: string, data?: unknown) {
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
    const paired = await call(request, "post", "/api/devices/pair", { code, role: "scorer", name });
    return { page, id: paired.id as number };
  }

  const row = (page: Page, label: string) => page.getByTestId(`match-row-${label}`);
  const teamsOf = (label: string, station: string) =>
    matches[label].alliances.find((alliance) => alliance.station === station)!.team_ids.map((id) => numberOf[id]);
  const increase = (page: Page, station: "Red" | "Blue") =>
    page.getByRole("region", { name: station, exact: true }).getByRole("button", { name: "Increase High Balls" });
  const draftOf = async (request: APIRequestContext, label: string, station: string) => {
    const alliance = matches[label].alliances.find((entry) => entry.station === station)!;
    const draft = (await call(request, "get", `/api/matches/${matches[label].id}/draft`)) as {
      alliances: { alliance_id: number; data: Record<string, unknown> }[];
    };
    return draft.alliances.find((entry) => entry.alliance_id === alliance.id)?.data ?? {};
  };
  /** The tablet's clock lives in a sheet behind the clock bar's Timer button. */
  const openTimer = async (page: Page) => {
    await page.getByRole("button", { name: "Timer ▾" }).click();
    return page.getByRole("dialog", { name: "Timer" });
  };
  const chooseField = async (page: Page, name: string) => {
    await page.getByTestId("scorer-field-button").click();
    await page.getByTestId("field-question").getByRole("button", { name, exact: true }).click();
  };

  test.beforeAll(async ({ request, browser }) => {
    server = await startIsolatedServer({ backendPort: 8223, frontendPort: 5284, devicePort: 5285 });
    expect((await request.post(api("/api/event"), { data: { name: "Scorer League", password: PASSWORD } })).status()).toBe(201);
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
    for (const name of ["Field 1", "Field 2", "Field 3"]) {
      fields[name] = (await call(request, "post", "/api/fields", { session_id: session, field_set_id: set, name })).id;
    }
    const teams: number[] = [];
    for (let i = 1; i <= 6; i++) {
      const number = `77${i}0S`;
      const id = (await call(request, "post", "/api/teams", { number, name: `Scorer Team ${i}` })).id;
      teams.push(id);
      numberOf[id] = number;
      await call(request, "post", `/api/sessions/${session}/participants`, { team_id: id, checked_in: true });
    }
    // Field 1: Q1, Q4, Q7. Field 2: Q2, Q5, Q8. Field 3: Q3, Q6.
    const sides: [number[], number[]][] = [
      [[0, 1], [2, 3]],
      [[4, 5], [0, 2]],
      [[1, 3], [4, 5]],
    ];
    for (let n = 1; n <= 8; n++) {
      const [red, blue] = sides[(n - 1) % 3];
      const field = ["Field 1", "Field 2", "Field 3"][(n - 1) % 3];
      const match = (await call(request, "post", "/api/matches", {
        session_id: session,
        round_type: "qualification",
        match_number: n,
        field_id: fields[field],
        alliances: [
          { station: "red", team_ids: red.map((i) => teams[i]) },
          { station: "blue", team_ids: blue.map((i) => teams[i]) },
        ],
      })) as MatchInfo;
      matches[match.label] = match;
    }
    expect(Object.keys(matches)).toEqual(["Q1", "Q2", "Q3", "Q4", "Q5", "Q6", "Q7", "Q8"]);

    tabletA = (await pairTablet(browser, request, "Tablet A")).page;
    const pairedB = await pairTablet(browser, request, "Tablet B");
    tabletB = pairedB.page;
    tabletBId = pairedB.id;
  });

  test.afterAll(() => server?.stop());

  test("golden path: pick a field, check teams with a no-show, run the clock, review, submit and jump to the next match", async ({ request }) => {
    const question = tabletA.getByTestId("field-question");
    await expect(question.getByRole("heading", { name: "Which field are you on?" })).toBeVisible({ timeout: 20_000 });
    await question.getByRole("button", { name: "Field 1", exact: true }).click();
    await expect(tabletA.getByTestId("scorer-field-button")).toHaveText("Field 1 ▾");
    await expect(row(tabletA, "Q1")).toHaveAttribute("aria-current", "true");
    await expect(row(tabletA, "Q1")).toContainText("Next");
    await expect(row(tabletA, "Q2")).toHaveCount(0);

    await row(tabletA, "Q1").click();
    await expect(tabletA.getByRole("heading", { name: "Q1 · Field 1" })).toBeVisible();
    const [red1, red2] = teamsOf("Q1", "red");
    await tabletA.getByRole("group", { name: `${red2} Scorer Team 2` }).getByRole("button", { name: "No-show" }).click();
    await expect(tabletA.getByRole("group", { name: `${red2} Scorer Team 2` }).getByRole("button", { name: "No-show" })).toHaveAttribute("aria-pressed", "true");
    await expect.poll(async () => (await call(request, "get", `/api/matches/${matches.Q1.id}/draft`)).alliances[0].teams, { timeout: 10_000 }).toEqual([
      expect.objectContaining({ no_show: true }),
    ]);
    await tabletA.getByRole("button", { name: "Both", exact: true }).click();
    await tabletA.getByRole("button", { name: "Teams are correct → Score" }).click();

    const startTime = (await tabletA.getByTestId("scoring-clock").textContent())!;
    const sheet = await openTimer(tabletA);
    await sheet.getByRole("button", { name: "Start", exact: true }).click();
    await expect(sheet).toHaveCount(0);
    await expect(tabletA.getByText("Autonomous", { exact: true })).toBeVisible({ timeout: 15_000 });
    await expect(tabletA.getByTestId("scoring-clock")).not.toHaveText(startTime, { timeout: 10_000 });
    const endSheet = await openTimer(tabletA);
    await endSheet.getByRole("button", { name: "End", exact: true }).click();
    await endSheet.getByRole("button", { name: "End now" }).click();
    await expect(tabletA.getByText("Ended", { exact: true })).toBeVisible({ timeout: 10_000 });
    await increase(tabletA, "Red").click();
    await increase(tabletA, "Red").click();
    await increase(tabletA, "Blue").click();
    await expect(tabletA.getByRole("region", { name: "Red", exact: true }).getByText("Score so far: 6")).toBeVisible();

    await tabletA.getByRole("button", { name: "Review with teams →" }).click();
    const reviewRed = tabletA.getByRole("region", { name: "Red", exact: true });
    await expect(reviewRed).toContainText(red1);
    await expect(reviewRed).toContainText("High Balls");
    await expect(reviewRed).toContainText("Robot Parked");
    await expect(reviewRed).toContainText(`No-show ${red2}`);
    await expect(reviewRed).toContainText("Total: 6");
    await expect(tabletA.getByRole("region", { name: "Blue", exact: true })).toContainText("Total: 3");
    await expect(tabletA.getByText(/^Stopped early: 0:\d\d left$/)).toBeVisible();
    await tabletA.getByRole("button", { name: "Teams agree: Submit" }).click();

    await expect(tabletA.getByText("Submitted ✓ Q1")).toBeVisible({ timeout: 10_000 });
    await expect(tabletA.getByText("Only an admin can change it now.")).toBeVisible();
    await expect(tabletA.getByText("Up next on Field 1: Q4")).toBeVisible();
    await expect(tabletA.getByRole("heading", { name: "Q4 · Field 1" })).toBeVisible({ timeout: 6_000 });
    await expect(tabletA.getByRole("button", { name: "Teams are correct → Score" })).toBeVisible();

    const q1 = (await call(request, "get", `/api/matches/${matches.Q1.id}`)) as MatchInfo;
    expect(q1.status).toBe("completed");
    expect(q1.seconds_left_at_finish).toBeGreaterThan(0);
    const scores = (await call(request, "get", `/api/scores?session_id=${session}`)) as { match_id: number; teams: { no_show: boolean }[] }[];
    expect(scores.filter((score) => score.match_id === matches.Q1.id).flatMap((score) => score.teams).filter((team) => team.no_show)).toHaveLength(1);
  });

  test("Stay here keeps the saved screen, and Next match opens the next check teams screen", async () => {
    await tabletA.getByRole("button", { name: "Teams are correct → Score" }).click();
    await increase(tabletA, "Red").click();
    await increase(tabletA, "Blue").click();
    await tabletA.getByRole("button", { name: "Review with teams →" }).click();
    await tabletA.getByRole("button", { name: "Teams agree: Submit" }).click();
    await expect(tabletA.getByText("Submitted ✓ Q4")).toBeVisible({ timeout: 10_000 });
    await expect(tabletA.getByText(/^Red \w+ \w+: 3$/)).toBeVisible();
    await expect(tabletA.getByText(/^Blue \w+ \w+: 3$/)).toBeVisible();
    await expect(tabletA.getByText("Tie", { exact: true })).toBeVisible();
    await expect(tabletA.getByText("Up next on Field 1: Q7")).toBeVisible();
    await tabletA.getByRole("button", { name: "Stay here" }).click();
    await tabletA.waitForTimeout(3_500);
    await expect(tabletA.getByText("Submitted ✓ Q4")).toBeVisible();
    await expect(tabletA.getByRole("button", { name: "Stay here" })).toHaveCount(0);
    await expect(tabletA.getByRole("button", { name: "Back to matches" })).toBeVisible();
    await tabletA.getByRole("button", { name: "Next match" }).click();
    await expect(tabletA.getByRole("heading", { name: "Q7 · Field 1" })).toBeVisible();
    await expect(tabletA.getByRole("button", { name: "Teams are correct → Score" })).toBeVisible();
    await tabletA.getByRole("button", { name: "← Matches" }).click();
    await expect(row(tabletA, "Q7")).toHaveAttribute("aria-current", "true");
    await expect(row(tabletA, "Q4")).toContainText("Done");
  });

  test("the view switch changes sides mid-match without losing a value, and the first counter sits high on a tablet", async () => {
    await row(tabletA, "Q7").click();
    await tabletA.getByRole("button", { name: "Both", exact: true }).click();
    await tabletA.getByRole("button", { name: "Teams are correct → Score" }).click();
    const red = tabletA.getByRole("region", { name: "Red", exact: true });
    const blue = tabletA.getByRole("region", { name: "Blue", exact: true });
    await increase(tabletA, "Red").click();
    await expect(red.getByText("Score so far: 3")).toBeVisible();

    const switcher = tabletA.getByRole("group", { name: "Score which side" });
    await switcher.getByRole("button", { name: "Red only" }).click();
    await expect(switcher.getByRole("button", { name: "Red only" })).toHaveAttribute("aria-pressed", "true");
    await expect(blue).toHaveCount(0);
    await expect(red.getByText("Score so far: 3")).toBeVisible();
    await switcher.getByRole("button", { name: "Blue only" }).click();
    await expect(red).toHaveCount(0);
    await switcher.getByRole("button", { name: "Both", exact: true }).click();
    await expect(red.getByText("Score so far: 3")).toBeVisible();
    await expect(blue).toBeVisible();

    // On an 820 x 1180 tablet the first scoring control sits in the first viewport (top under 600)
    // and the first counter button is fully on screen without scrolling.
    await tabletA.setViewportSize({ width: 820, height: 1180 });
    await tabletA.evaluate(() => window.scrollTo(0, 0));
    const flag = (await red.getByRole("checkbox", { name: /^No-show/ }).first().boundingBox())!;
    expect(flag.y).toBeLessThan(600);
    const plus = (await increase(tabletA, "Red").boundingBox())!;
    expect(plus.y + plus.height).toBeLessThan(1180);
    await tabletA.setViewportSize({ width: 1024, height: 768 });
    await expect(tabletA.locator("p.save-status")).toHaveText("All changes saved ✓", { timeout: 10_000 });
    await tabletA.getByRole("button", { name: "← Matches" }).click();
    await expect(row(tabletA, "Q7")).toBeVisible();
  });

  test("leapfrog: a second roaming tablet's next skips the match the first has open", async () => {
    await expect(tabletB.getByTestId("field-question")).toBeVisible({ timeout: 20_000 });
    await tabletB.getByRole("button", { name: "I move around (no field)" }).click();
    await chooseField(tabletA, "I move around (no field)");
    await expect(tabletA.getByTestId("scorer-field-button")).toHaveText("All fields ▾");
    await expect(row(tabletA, "Q2")).toHaveAttribute("aria-current", "true");
    await expect(row(tabletA, "Q2")).toContainText("Field 2");
    await expect(row(tabletA, "Q1")).toHaveCount(0);
    await expect(row(tabletB, "Q2")).toHaveAttribute("aria-current", "true");

    await row(tabletA, "Q2").click();
    await expect(tabletA.getByRole("heading", { name: "Q2 · Field 2" })).toBeVisible();
    await expect(row(tabletB, "Q2")).toContainText("Being scored", { timeout: 10_000 });
    await expect(row(tabletB, "Q3")).toHaveAttribute("aria-current", "true");
    await expect(row(tabletB, "Q2")).not.toHaveAttribute("aria-current");
  });

  test("red and blue split: done marks, the not-done warning, and one submit for both tablets", async () => {
    // Tablet A is on Q2's check teams screen; tablet B opens it too, though it is being scored.
    await tabletA.getByRole("button", { name: "Red only" }).click();
    await tabletA.getByRole("button", { name: "Teams are correct → Score" }).click();
    await row(tabletB, "Q2").click();
    await tabletB.getByRole("button", { name: "Blue only" }).click();
    await tabletB.getByRole("button", { name: "Teams are correct → Score" }).click();

    await expect(tabletA.getByRole("region", { name: "Blue", exact: true })).toHaveCount(0);
    await expect(tabletB.getByRole("region", { name: "Red", exact: true })).toHaveCount(0);
    await increase(tabletA, "Red").click();
    await increase(tabletB, "Blue").click();
    await expect(tabletB.getByRole("region", { name: "Blue", exact: true }).getByText("Score so far: 3")).toBeVisible();

    await tabletA.getByRole("button", { name: "Red done" }).click();
    await expect(tabletB.getByText("Red done ✓")).toBeVisible({ timeout: 10_000 });
    await expect(tabletA.getByText("Blue: scoring…")).toBeVisible();

    await tabletA.getByRole("button", { name: "Review with teams →" }).click();
    await expect(tabletA.getByRole("region", { name: "Blue", exact: true })).toContainText("Total: 3", { timeout: 10_000 });
    await tabletA.getByRole("button", { name: "Teams agree: Submit" }).click();
    const warning = tabletA.getByRole("alertdialog", { name: "Not marked done" });
    await expect(warning).toContainText("Blue isn't marked done. Submit anyway?");
    await warning.getByRole("button", { name: "Cancel" }).click();

    await tabletB.getByRole("button", { name: "Blue done" }).click();
    await expect(tabletA.getByText("Blue done ✓")).toBeVisible({ timeout: 10_000 });
    await tabletA.getByRole("button", { name: "Teams agree: Submit" }).click();
    await expect(tabletA.getByRole("alertdialog", { name: "Not marked done" })).toHaveCount(0);
    await expect(tabletA.getByText("Submitted ✓ Q2")).toBeVisible({ timeout: 10_000 });
    await expect(tabletB.getByText("Submitted ✓ Q2")).toBeVisible({ timeout: 10_000 });
    // Without a field both go back to the list.
    await expect(row(tabletA, "Q3")).toBeVisible({ timeout: 6_000 });
    await expect(row(tabletB, "Q3")).toBeVisible({ timeout: 6_000 });
  });

  test("a submitted match opens read-only", async () => {
    await tabletA.getByRole("checkbox", { name: "Show done" }).check();
    await expect(row(tabletA, "Q1")).toContainText("Done");
    await row(tabletA, "Q1").click();
    await expect(tabletA.getByText("Only an admin can change this score.")).toBeVisible();
    await expect(tabletA.getByRole("region", { name: "Red", exact: true })).toContainText("Total: 6");
    await expect(tabletA.getByText(/^Stopped early: 0:\d\d left$/)).toBeVisible();
    await expect(tabletA.getByRole("button", { name: /Submit|Review with teams|Increase/ })).toHaveCount(0);
    await tabletA.getByRole("button", { name: "← Matches" }).click();
    await expect(row(tabletA, "Q3")).toBeVisible();
  });

  test("offline while scoring: the status chip shows, leaving asks first, and the change reaches the server once back", async ({ request }) => {
    await row(tabletA, "Q3").click();
    // The view is whichever the tablet last used (kept in localStorage); the Red column shows in every view.
    await tabletA.getByRole("button", { name: "Teams are correct → Score" }).click();
    await expect(increase(tabletA, "Red")).toBeVisible();
    await tabletA.route("**/api/**", (route) => route.abort());
    await increase(tabletA, "Red").click();
    await expect(tabletA.locator("p.save-status")).toHaveText(/^Offline: \d+ changes? waiting$/, { timeout: 10_000 });
    expect(await draftOf(request, "Q3", "red")).not.toHaveProperty("high_balls", 1);
    // Leaving now would drop the change: the tablet asks first, and Stay keeps the match open.
    await tabletA.getByRole("button", { name: "← Matches" }).click();
    const ask = tabletA.getByRole("alertdialog", { name: "Changes not saved yet — leave anyway?" });
    await expect(ask).toBeVisible();
    await ask.getByRole("button", { name: "Stay" }).click();
    await expect(ask).toHaveCount(0);
    await expect(increase(tabletA, "Red")).toBeVisible();
    await tabletA.unroute("**/api/**");
    await expect.poll(async () => (await draftOf(request, "Q3", "red")).high_balls, { timeout: 15_000 }).toBe(1);
    await expect(tabletA.locator("p.save-status")).toHaveText("All changes saved ✓", { timeout: 10_000 });
    await tabletA.getByRole("button", { name: "← Matches" }).click();
    await expect(row(tabletA, "Q3")).toContainText("Started", { timeout: 10_000 });
  });

  test("an admin clearing the binding while scoring waits until the match is submitted, then asks for the field", async ({ request }) => {
    await chooseField(tabletB, "Field 3");
    await expect(tabletB.getByTestId("scorer-field-button")).toHaveText("Field 3 ▾");
    await expect(row(tabletB, "Q3")).toHaveAttribute("aria-current", "true", { timeout: 10_000 });
    await row(tabletB, "Q3").click();
    await tabletB.getByRole("button", { name: "Both", exact: true }).click();
    await tabletB.getByRole("button", { name: "Teams are correct → Score" }).click();
    await expect(tabletB.getByRole("button", { name: "Review with teams →" })).toBeVisible();

    await call(request, "delete", `/api/devices/${tabletBId}/binding`);
    await tabletB.waitForTimeout(1_500);
    await expect(tabletB.getByRole("button", { name: "Review with teams →" })).toBeVisible();
    await expect(tabletB.getByTestId("field-question")).toHaveCount(0);
    await expect(tabletB.getByTestId("scorer-field-button")).toHaveText("Field 3 ▾");

    await tabletB.getByRole("button", { name: "Review with teams →" }).click();
    await tabletB.getByRole("button", { name: "Teams agree: Submit" }).click();
    // Blue has no draft yet: the existing save-with-zero question names it.
    await tabletB.getByRole("button", { name: "Save with zero points and submit" }).click();
    await expect(tabletB.getByTestId("field-question")).toBeVisible({ timeout: 10_000 });
    const q3 = (await call(request, "get", `/api/matches/${matches.Q3.id}`)) as MatchInfo;
    expect(q3.status).toBe("completed");
  });

  test("the autonomous winner is entered once and AWP counts in rankings", async ({ request, browser }) => {
    test.setTimeout(180_000);
    // Four teams that play only this match, so their win points are this match's alone.
    const fresh: number[] = [];
    for (let i = 1; i <= 4; i++) {
      const number = `88${i}0A`;
      const id = (await call(request, "post", "/api/teams", { number, name: `Autonomous Team ${i}` })).id;
      fresh.push(id);
      numberOf[id] = number;
      await call(request, "post", `/api/sessions/${session}/participants`, { team_id: id, checked_in: true });
    }
    const q9 = (await call(request, "post", "/api/matches", {
      session_id: session,
      round_type: "qualification",
      match_number: 9,
      field_id: fields["Field 1"],
      alliances: [
        { station: "red", team_ids: [fresh[0], fresh[1]] },
        { station: "blue", team_ids: [fresh[2], fresh[3]] },
      ],
    })) as MatchInfo;
    matches[q9.label] = q9;

    // Tablet B was left on the field question by the previous test.
    await tabletB.getByRole("button", { name: "I move around (no field)" }).click();
    await row(tabletA, "Q9").click();
    await tabletA.getByRole("button", { name: "Red only" }).click();
    await tabletA.getByRole("button", { name: "Teams are correct → Score" }).click();
    await row(tabletB, "Q9").click();
    await tabletB.getByRole("button", { name: "Blue only" }).click();
    await tabletB.getByRole("button", { name: "Teams are correct → Score" }).click();

    // One Match strip with one Autonomous Winner control, whichever side a tablet shows.
    const matchA = tabletA.getByRole("region", { name: "Match", exact: true });
    const matchB = tabletB.getByRole("region", { name: "Match", exact: true });
    await expect(tabletA.getByRole("radio", { name: "Blue" })).toHaveCount(1);
    await expect(matchA.getByRole("radio", { name: "Tie" })).toBeChecked();
    await matchA.getByRole("radio", { name: "Blue" }).check();
    await expect(matchB.getByRole("radio", { name: "Blue" })).toBeChecked({ timeout: 10_000 });
    await expect(tabletA.getByRole("region", { name: "Red", exact: true }).getByRole("radio")).toHaveCount(0);

    await increase(tabletA, "Red").click();
    await increase(tabletB, "Blue").click();
    await increase(tabletB, "Blue").click();
    await tabletA.getByRole("region", { name: "Red", exact: true }).getByRole("switch", { name: "Autonomous Win Point" }).check();
    await tabletB.getByRole("region", { name: "Blue", exact: true }).getByRole("switch", { name: "Autonomous Win Point" }).check();
    await tabletA.getByRole("button", { name: "Red done" }).click();
    await tabletB.getByRole("button", { name: "Blue done" }).click();
    await expect(tabletA.getByText("Blue done ✓")).toBeVisible({ timeout: 10_000 });

    await tabletA.getByRole("button", { name: "Review with teams →" }).click();
    await expect(tabletA.getByRole("region", { name: "Blue", exact: true })).toContainText("Total: 16", { timeout: 10_000 });
    await expect(tabletA.getByRole("region", { name: "Red", exact: true })).toContainText("Total: 3");
    await tabletA.getByRole("button", { name: "Teams agree: Submit" }).click();
    await expect(tabletA.getByText("Submitted ✓ Q9")).toBeVisible({ timeout: 10_000 });

    // An audience TV on Last Scored Match.
    const tv = await (await browser.newContext({ viewport: { width: 1920, height: 1080 } })).newPage();
    await tv.goto(`${server.baseUrl}/pair`);
    const code = (await tv.getByTestId("pairing-code").textContent())!.replace(" ", "");
    const paired = await call(request, "post", "/api/devices/pair", { code, role: "display_device", name: "Audience TV" });
    const groups = (await call(request, "get", `/api/displays?session_id=${session}`)).groups as { id: number; kind: string }[];
    const audience = groups.find((group) => group.kind === "audience")!;
    await call(request, "put", "/api/displays/assignments", { session_id: session, device_id: paired.id, group_id: audience.id });
    await call(request, "patch", `/api/displays/groups/${audience.id}`, { screen: "last_scored_match" });
    await expect(tv.getByTestId("result-blue")).toBeVisible({ timeout: 20_000 });
    await expect(tv.getByTestId("bottom-bar")).toContainText("Qualification 9");
    await expect(tv.getByTestId("result-blue").getByTestId("auto-won")).toHaveText(/won autonomous/i);
    await expect(tv.getByTestId("result-blue").getByTestId("auto-awp")).toHaveText(/AWP/i);
    await expect(tv.getByTestId("result-red").getByTestId("auto-awp")).toHaveText(/AWP/i);
    await expect(tv.getByTestId("result-red").getByTestId("auto-won")).toHaveCount(0);
    await expect(tv.getByTestId("result-red").getByTestId("auto-tie")).toHaveCount(0);
    await expect(tv.getByTestId("auto-won")).toHaveCount(1);

    // Rankings: red lost (0) and earned the point (1); blue won (2) and earned it (3).
    const admin = await (await browser.newContext()).newPage();
    await admin.goto(`${server.baseUrl}/login`);
    await admin.getByLabel("Role").fill("admin");
    await admin.getByLabel("Password").fill(PASSWORD);
    await admin.getByRole("button", { name: "Log in" }).click();
    await expect(admin).toHaveURL(/\/sessions\/\d+\/today$/, { timeout: 15_000 });
    await admin.goto(`${server.baseUrl}/sessions/${session}/matches`);
    await admin.getByRole("link", { name: "Rankings", exact: true }).click();
    const winPoints = (number: string) =>
      admin.getByRole("row").filter({ has: admin.getByRole("cell", { name: number, exact: true }) }).getByRole("cell").nth(3);
    await expect(winPoints(numberOf[fresh[0]])).toHaveText("1", { timeout: 15_000 });
    await expect(winPoints(numberOf[fresh[1]])).toHaveText("1");
    await expect(winPoints(numberOf[fresh[2]])).toHaveText("3");
    await expect(winPoints(numberOf[fresh[3]])).toHaveText("3");
  });
  test("tablet blocks submitting while the clock runs", async ({ request }) => {
    test.setTimeout(120_000);
    const teams: number[] = [];
    for (let i = 1; i <= 4; i++) {
      const number = `99${i}0C`;
      const id = (await call(request, "post", "/api/teams", { number, name: `Clock Team ${i}` })).id;
      teams.push(id);
      numberOf[id] = number;
      await call(request, "post", `/api/sessions/${session}/participants`, { team_id: id, checked_in: true });
    }
    const q10 = (await call(request, "post", "/api/matches", {
      session_id: session,
      round_type: "qualification",
      match_number: 10,
      field_id: fields["Field 1"],
      alliances: [
        { station: "red", team_ids: [teams[0], teams[1]] },
        { station: "blue", team_ids: [teams[2], teams[3]] },
      ],
    })) as MatchInfo;
    matches[q10.label] = q10;

    await tabletA.reload();
    await row(tabletA, "Q10").click({ timeout: 20_000 });
    await tabletA.getByRole("button", { name: "Both", exact: true }).click();
    await tabletA.getByRole("button", { name: "Teams are correct → Score" }).click();
    await call(request, "post", `/api/matches/${q10.id}/start`, {});
    await increase(tabletA, "Red").click();
    await increase(tabletA, "Blue").click();
    await expect.poll(async () => Object.keys(await draftOf(request, "Q10", "blue")).length, { timeout: 10_000 }).toBeGreaterThan(0);
    await tabletA.getByRole("button", { name: "Review with teams →" }).click();
    await tabletA.getByRole("button", { name: "Teams agree: Submit" }).click();

    const ask = tabletA.getByRole("alertdialog", { name: "Clock still running" });
    await expect(ask).toContainText("The clock is still running (");
    await expect(ask).toContainText("You can submit when the match ends.");
    await expect(tabletA.getByRole("button", { name: "Submit now" })).toHaveCount(0);
    await ask.getByRole("button", { name: "Keep scoring" }).click();
    await expect(ask).toHaveCount(0);
    const live = (await call(request, "get", `/api/matches/${q10.id}`)) as MatchInfo & { phase?: string };
    expect(live.status).not.toBe("completed");
    expect(live.phase).not.toBe("ended");
    await call(request, "post", `/api/matches/${q10.id}/end`, {});
    // The review screen has no clock to watch: give the ended state a moment to reach the tablet.
    await tabletA.waitForTimeout(1_500);
    await tabletA.getByRole("button", { name: "Teams agree: Submit" }).click();
    await expect(tabletA.getByText("Submitted ✓ Q10")).toBeVisible({ timeout: 10_000 });
    await expect(tabletA.getByRole("alertdialog", { name: "Clock still running" })).toHaveCount(0);
  });
});
