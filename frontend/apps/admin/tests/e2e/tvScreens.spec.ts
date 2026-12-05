import fs from "node:fs";
import { test, expect, type APIRequestContext, type Browser, type Locator, type Page } from "@playwright/test";
import { buildExampleGamePluginZip, buildSampleCooperativePluginZip } from "./fixtures/buildPluginZip";
import { startIsolatedServer, type IsolatedServer } from "./fixtures/isolatedServer";
import { expectFits, shot } from "./fixtures/tvFits";

const PASSWORD = "tv-screens-e2e-pw";
const LONG_NAME = "The Extraordinarily Long Robotics Team Na"; // 40 characters
const TEAMS: [string, string][] = [
  ["83897A", LONG_NAME.slice(0, 40)],
  ["10480B", "Bravo"],
  ["19533Z", "Charlie"],
  ["94927X", "Delta"],
  ["55210C", "Echo"],
  ["31415P", "Foxtrot"],
];

/** Every team-number group and match line stays on one line (shrunk if need be, never wrapped) and inside its cell. */
async function expectSingleLines(table: Locator) {
  const lines = await table.locator(".team-numbers, .team-schedule-table__lead").evaluateAll((els) =>
    els.map((el) => ({ text: el.textContent, height: el.getBoundingClientRect().height, font: parseFloat(getComputedStyle(el).fontSize) }))
  );
  expect(lines.length).toBeGreaterThan(0);
  for (const line of lines) expect(line.height, `"${line.text}" wraps`).toBeLessThan(line.font * 1.6);
  const outside = await table.locator(".fit-line").evaluateAll((els) =>
    els
      .filter((el) => {
        const box = el.getBoundingClientRect();
        const inner = el.firstElementChild!.getBoundingClientRect();
        return inner.left < box.left - 1 || inner.right > box.right + 1;
      })
      .map((el) => {
        const box = el.getBoundingClientRect();
        const inner = el.firstElementChild!.getBoundingClientRect();
        return `${el.textContent} box ${Math.round(box.left)}-${Math.round(box.right)} text ${Math.round(inner.left)}-${Math.round(inner.right)}`;
      })
  );
  expect(outside).toEqual([]);
}

/** Scrolls each row in turn under the column headings and checks the headings still paint over it
 * (a played row is dimmed with opacity, which once painted it over the sticky headings). */
async function expectHeadingsOnTop(page: Page, tableClass: string) {
  const covered = await page.evaluate((cls) => {
    const area = document.querySelector(".scroll-area")!;
    const head = document.querySelector(`.${cls} thead`)!;
    const failures: string[] = [];
    let scrolled = 0;
    for (const row of Array.from(document.querySelectorAll<HTMLTableRowElement>(`.${cls} tbody tr`))) {
      area.scrollTop = Math.max(0, row.offsetTop - head.getBoundingClientRect().height / 2);
      scrolled = Math.max(scrolled, area.scrollTop);
      for (const th of Array.from(head.querySelectorAll("th"))) {
        const r = th.getBoundingClientRect();
        const hit = document.elementFromPoint(r.left + r.width / 2, r.top + r.height / 2);
        if (!hit?.closest("thead")) failures.push(`${row.className || "row"} ${row.textContent?.slice(0, 12)} over ${th.textContent}`);
      }
    }
    area.scrollTop = 0;
    return { scrolled, failures };
  }, tableClass);
  expect(covered.scrolled).toBeGreaterThan(0);
  expect(covered.failures).toEqual([]);
}

interface MatchInfo {
  id: number;
  alliances: { id: number; station: string; team_ids: number[] }[];
}

test.describe.serial("TV screens", () => {
  test.describe.configure({ timeout: 120_000 });

  let server: IsolatedServer;
  let token = "";
  let tabletToken = "";
  let saturday = 0;
  let fieldOne = 0;
  let fieldTwo = 0;
  let mainFields = 0;
  let fieldGroup = 0;
  let audienceGroup = 0;
  const teams: number[] = [];
  const matches: Record<string, MatchInfo> = {};
  const devices: Record<string, number> = {};
  const screens: Record<string, Page> = {};
  const api = (route: string) => `${server.apiUrl}${route}`;
  const admin = () => ({ Authorization: `Bearer ${token}` });

  async function call(
    request: APIRequestContext,
    method: "get" | "post" | "put" | "patch",
    route: string,
    data?: unknown,
    headers: Record<string, string> = admin()
  ) {
    const response = await request[method](api(route), { headers, data });
    const text = await response.text();
    expect(response.ok(), `${method.toUpperCase()} ${route}: ${text}`).toBeTruthy();
    return text ? JSON.parse(text) : null;
  }

  /** A display paired through the pairing screen. `fakeClock` installs Playwright's
   * clock before the app loads, so a test can move the TV's time forward. */
  async function pairDisplay(
    browser: Browser,
    request: APIRequestContext,
    name: string,
    viewport: { width: number; height: number },
    fakeClock = false
  ) {
    const page = await (await browser.newContext({ viewport })).newPage();
    if (fakeClock) await page.clock.install();
    await page.goto(`${server.baseUrl}/pair`);
    const code = (await page.getByTestId("pairing-code").textContent())!.replace(" ", "");
    const paired = await call(request, "post", "/api/devices/pair", { code, role: "display_device", name });
    devices[name] = paired.id;
    screens[name] = page;
    await expect(page.getByText(name)).toBeVisible({ timeout: 15_000 });
    return page;
  }

  /** A scorer tablet paired through the API, for sending live draft totals. */
  async function pairTablet(request: APIRequestContext, name: string): Promise<string> {
    const opened = await (await request.post(api("/api/pairing"))).json();
    await call(request, "post", "/api/devices/pair", { code: opened.code, role: "scorer", name });
    const polled = await (
      await request.get(api(`/api/pairing/${opened.id}`), { headers: { "X-Pairing-Key": opened.poll_key } })
    ).json();
    expect(polled.status).toBe("paired");
    const signedIn = await (await request.post(api("/api/auth/device"), { data: { device_token: polled.device_token } })).json();
    return signedIn.access_token;
  }

  async function assign(request: APIRequestContext, name: string, groupId: number) {
    await call(request, "put", "/api/displays/assignments", { session_id: saturday, device_id: devices[name], group_id: groupId });
  }

  test.beforeAll(async ({ request, browser }) => {
    server = await startIsolatedServer({ backendPort: 8173, frontendPort: 5234, devicePort: 5235 });
    expect((await request.post(api("/api/event"), { data: { name: "TV League", password: PASSWORD } })).status()).toBe(201);
    token = (await (await request.post(api("/api/auth/login"), { data: { role: "admin", password: PASSWORD } })).json()).access_token;
    const uploaded = await request.post(api("/api/plugins/games"), {
      headers: admin(),
      multipart: {
        file: { name: "plugin.zip", mimeType: "application/zip", buffer: fs.readFileSync(await buildExampleGamePluginZip()) },
      },
    });
    expect(uploaded.status()).toBe(201);
    await call(request, "post", "/api/event/game-plugin", { name: "example-game" });
    // These screens are tested without inspection; the game ships a checklist, so turn it off.
    await call(request, "put", "/api/event/inspection", { mode: "off" });
    expect(TEAMS[0][1]).toHaveLength(40);
    for (const [number, name] of TEAMS) {
      teams.push((await call(request, "post", "/api/teams", { number, name })).id);
    }
    saturday = (await call(request, "post", "/api/sessions", { label: "Saturday" })).id;
    await call(request, "post", "/api/event/active-session", { session_id: saturday });
    mainFields = (await call(request, "post", "/api/field-sets", { session_id: saturday, name: "Main Fields" })).id;
    fieldOne = (await call(request, "post", "/api/fields", { session_id: saturday, field_set_id: mainFields, name: "Field 1" })).id;
    fieldTwo = (await call(request, "post", "/api/fields", { session_id: saturday, field_set_id: mainFields, name: "Field 2" })).id;
    const start = Date.now() + 10 * 60_000;
    const plan: [string, number, number, number[], number[]][] = [
      ["Q1", 1, fieldOne, [0, 1], [2, 3]],
      ["Q2", 2, fieldTwo, [4, 5], [0, 2]],
      ["Q3", 3, fieldOne, [1, 3], [4, 5]],
      ["Q4", 4, fieldTwo, [2, 4], [1, 5]],
    ];
    for (const [label, number, field, red, blue] of plan) {
      matches[label] = await call(request, "post", "/api/matches", {
        session_id: saturday,
        round_type: "qualification",
        match_number: number,
        field_id: field,
        scheduled_time: new Date(start + number * 5 * 60_000).toISOString(),
        alliances: [
          { station: "red", team_ids: red.map((i) => teams[i]) },
          { station: "blue", team_ids: blue.map((i) => teams[i]) },
        ],
      });
    }

    tabletToken = await pairTablet(request, "Tablet 1");
    await pairDisplay(browser, request, "Field TV", { width: 1920, height: 1080 });
    await pairDisplay(browser, request, "Big TV", { width: 1280, height: 720 });
    await pairDisplay(browser, request, "Small Field TV", { width: 1280, height: 720 });
    await pairDisplay(browser, request, "Clock TV", { width: 1920, height: 1080 }, true);
    const groups = (await call(request, "get", `/api/displays?session_id=${saturday}`)).groups as {
      id: number;
      kind: string;
      field_set_id: number | null;
      field_id: number | null;
    }[];
    const audience = groups.find((group) => group.kind === "audience" && group.field_set_id === mainFields)!;
    audienceGroup = audience.id;
    fieldGroup = groups.find((group) => group.kind === "field" && group.field_id === fieldOne)!.id;
    await assign(request, "Big TV", audience.id);
    await assign(request, "Field TV", fieldGroup);
    await assign(request, "Clock TV", fieldGroup);
    await assign(request, "Small Field TV", fieldGroup);
  });

  test.afterAll(() => server?.stop());

  const bandNumbers = (match: MatchInfo) => match.alliances.flatMap((a) => a.team_ids).map((id) => `band-number-${id}`);

  test("before the match, red fills the top half and blue the bottom half at 1920×1080 and 1280×720", async ({}, testInfo) => {
    for (const [name, shotName] of [["Field TV", "field-next-1920x1080"], ["Small Field TV", "field-next-1280x720"]]) {
      const page = screens[name];
      await expect(page.getByTestId("start")).toBeVisible({ timeout: 10_000 });
      await expect(page.getByTestId("bottom-bar")).toContainText("Qualification 1");
      await expect(page.getByTestId("bottom-bar")).toContainText("Field 1");
      await expect(page.getByTestId("band-red")).toContainText("83897A");
      await expect(page.getByTestId("band-red")).toContainText("10480B");
      await expect(page.getByTestId("band-blue")).toContainText("19533Z");
      await expect(page.getByTestId("band-blue")).toContainText("94927X");
      await expectFits(page, ["band-red", "band-blue", "bottom-bar", ...bandNumbers(matches.Q1)]);
      const red = await page.getByTestId("band-red").boundingBox();
      const blue = await page.getByTestId("band-blue").boundingBox();
      const bar = await page.getByTestId("bottom-bar").boundingBox();
      expect(red && blue && bar).toBeTruthy();
      if (!red || !blue || !bar) return;
      // The two bands split the area above the bar in half.
      expect(red.y).toBeLessThanOrEqual(1);
      expect(Math.abs(red.height - blue.height)).toBeLessThanOrEqual(2);
      expect(Math.abs(red.y + red.height - blue.y)).toBeLessThanOrEqual(2);
      expect(Math.abs(blue.y + blue.height - bar.y)).toBeLessThanOrEqual(2);
      await shot(page, testInfo, shotName);
    }
  });

  test("starting a match fills the screen with the count-in, then the clock fits at 1920×1080 and 1280×720", async ({ request }) => {
    const fieldTv = screens["Field TV"];
    const bigTv = screens["Big TV"];
    // The field TV is on its next-match screen, counting down to Q1.
    await expect(fieldTv.getByTestId("start")).toBeVisible({ timeout: 10_000 });
    await expect(fieldTv.getByTestId("bottom-bar")).toContainText("Qualification 1");
    await call(request, "post", `/api/matches/${matches.Q1.id}/start`, {});

    // Both overlays are read at once, right after they appear: the count-in lasts only 3 s.
    const pages = [fieldTv, bigTv];
    await Promise.all(
      pages.map(async (page) => {
        await expect(page.getByTestId("count-in")).toBeVisible({ timeout: 3_000 });
        await expect(page.getByTestId("count-in")).toHaveText(/^[123]$/);
      })
    );
    const overlayBoxes = await Promise.all(pages.map((page) => page.getByTestId("count-in").boundingBox()));
    pages.forEach((page, i) => {
      const box = overlayBoxes[i];
      expect(box, "count-in box").not.toBeNull();
      const viewport = page.viewportSize()!;
      expect(box).toEqual({ x: 0, y: 0, width: viewport.width, height: viewport.height });
    });

    // Live totals from a scorer tablet show in the bottom bar while the clock runs.
    const red = matches.Q1.alliances.find((a) => a.station === "red")!;
    const blue = matches.Q1.alliances.find((a) => a.station === "blue")!;
    await call(request, "patch", `/api/matches/${matches.Q1.id}/alliances/${red.id}/draft`, { changes: { high_balls: 16 } }, { Authorization: `Bearer ${tabletToken}` });
    await call(request, "patch", `/api/matches/${matches.Q1.id}/alliances/${blue.id}/draft`, { changes: { high_balls: 17, low_balls: 1 } }, { Authorization: `Bearer ${tabletToken}` });

    for (const page of [fieldTv, bigTv]) {
      await expect(page.getByTestId("clock")).toBeVisible({ timeout: 10_000 });
      await expect(page.getByTestId("count-in")).toHaveCount(0);
      await expect(page.getByTestId("period")).toHaveText("Autonomous");
      await expect(page.getByTestId("band-red")).toContainText("83897A");
      await expect(page.getByTestId("band-red")).toContainText("10480B");
      await expect(page.getByTestId("band-blue")).toContainText("19533Z");
      await expect(page.getByTestId("band-blue")).toContainText("94927X");
      await expect(page.getByTestId("live-red")).toContainText("48", { timeout: 10_000 });
      await expect(page.getByTestId("live-blue")).toContainText("52");
      await expect(page.getByTestId("bottom-bar")).toContainText("Field 1");
      await expectFits(page, ["band-red", "band-blue", "clock", "period", "bottom-bar", "live-red", "live-blue", ...bandNumbers(matches.Q1)]);
    }
  });

  test("the window tag shows the driver-change label from 35 s down to 25 s left in the driver period", async ({ request }, testInfo) => {
    const fieldTv = screens["Field TV"];
    const clockTv = screens["Clock TV"];
    // Autonomous runs 15 s on the server's own timer; then the driver period is started.
    await expect(fieldTv.getByText("Driver control next")).toBeVisible({ timeout: 25_000 });
    await expectFits(fieldTv, ["band-red", "band-blue", "bottom-bar"]);
    await call(request, "post", `/api/matches/${matches.Q1.id}/start-driver`, {});
    await expect(fieldTv.getByTestId("period")).toHaveText("Driver control", { timeout: 10_000 });
    await expect(clockTv.getByTestId("period")).toHaveText("Driver control", { timeout: 10_000 });

    // The driver period is 105 s. Rather than wait 70 s, move only the Clock TV's
    // own time forward to 30 s before the server's deadline. The TV measured its
    // offset from the server before the jump, so it now reads 0:30 left.
    // Wait out the 3 s count-in, so the deadline read is the driver period's own.
    type Row = { id: number; phase: string; phase_deadline: string };
    const q1 = async () => ((await call(request, "get", `/api/matches?session_id=${saturday}`)) as Row[]).find((m) => m.id === matches.Q1.id)!;
    await expect.poll(async () => (await q1()).phase, { timeout: 10_000 }).toBe("driver");
    const deadline = Date.parse((await q1()).phase_deadline);
    const pageNow = await clockTv.evaluate(() => Date.now());
    await clockTv.clock.fastForward(deadline - 30_000 - pageNow);
    const tag = clockTv.getByTestId("window-tag");
    await expect(tag).toHaveText("Driver change");
    await expect(clockTv.getByTestId("period")).toHaveCount(0);
    await expect(clockTv.getByTestId("clock")).toHaveText(/^0:(2[6-9]|3[0-5])$/);
    await expectFits(clockTv, ["band-red", "band-blue", "clock", "window-tag", "bottom-bar"]);
    await shot(clockTv, testInfo, "in-match-1920x1080-driver-change");
    // The other TVs, on real time, still show the period name.
    await expect(fieldTv.getByTestId("period")).toHaveText("Driver control");
    await shot(fieldTv, testInfo, "in-match-1920x1080");
    await shot(screens["Big TV"], testInfo, "in-match-1280x720");

    await clockTv.clock.fastForward(6_000);
    await expect(clockTv.getByTestId("period")).toHaveText("Driver control");
    await expect(tag).toHaveCount(0);

    // Paused: the paused tag replaces the period name and stays clear of the clock.
    await call(request, "post", `/api/matches/${matches.Q1.id}/pause`, {});
    await expect(fieldTv.getByTestId("paused")).toBeVisible({ timeout: 10_000 });
    await expect(fieldTv.getByTestId("period")).toHaveCount(0);
    await expectFits(fieldTv, ["band-red", "band-blue", "clock", "paused", "bottom-bar"]);
    await call(request, "post", `/api/matches/${matches.Q1.id}/resume`, {});
    await expect(fieldTv.getByTestId("paused")).toHaveCount(0, { timeout: 10_000 });

    await call(request, "post", `/api/matches/${matches.Q1.id}/end`, {});
    // The Clock TV's own time was moved forward; start it afresh so later tests are not skewed.
    await clockTv.reload();
    await expect(fieldTv.getByTestId("match-over")).toHaveText("Match stopped", { timeout: 10_000 });
    // Ended early, the clock stays where it was stopped rather than reading 0:00.
    await expect(fieldTv.getByTestId("clock")).toHaveText(/^\d:\d\d$/);
    await expect(fieldTv.getByTestId("clock")).not.toHaveText("0:00");
    await expect(fieldTv.getByTestId("live-red")).toHaveCount(0);
  });
  test("the match intro lists one row per team by side and keeps a six-character number whole at 1920×1080 and 1280×720", async ({ browser, request }, testInfo) => {
    // Save Q1 as 48 to 52 so the audience screen's next match is Q2, where the long-named team is on blue.
    const red = matches.Q1.alliances.find((a) => a.station === "red")!;
    const blue = matches.Q1.alliances.find((a) => a.station === "blue")!;
    await call(request, "post", `/api/matches/${matches.Q1.id}/alliances/${red.id}/score`, { data: { high_balls: 16, auto_winner: "tie" } });
    await call(request, "post", `/api/matches/${matches.Q1.id}/alliances/${blue.id}/score`, { data: { high_balls: 17, low_balls: 1, auto_winner: "tie" } });
    await call(request, "patch", `/api/displays/groups/${audienceGroup}`, { screen: "match_intro" });
    const wide = await pairDisplay(browser, request, "Audience TV", { width: 1920, height: 1080 });
    await assign(request, "Audience TV", audienceGroup);

    const longTeam = teams[0];
    for (const [page, shotName] of [[wide, "intro-1920x1080"], [screens["Big TV"], "intro-1280x720"]] as [Page, string][]) {
      await expect(page.getByTestId("intro-red")).toBeVisible({ timeout: 15_000 });
      await expect(page.getByTestId("bottom-bar")).toContainText("Up next · Qualification 2");
      await expect(page.getByTestId("bottom-bar")).toContainText("Field 2");
      await expect(page.getByTestId("start")).toBeVisible();
      await expect(page.getByTestId("intro-red")).toContainText("55210C");
      await expect(page.getByTestId("intro-red")).toContainText("31415P");
      await expect(page.getByTestId("intro-blue")).toContainText("83897A");
      await expect(page.getByTestId("intro-blue")).toContainText("19533Z");
      await expect(page.getByTestId(`rank-${longTeam}`)).toBeVisible();
      // The number is whole even though the team's name is 40 characters.
      expect(await page.getByTestId(`intro-number-${longTeam}`).textContent()).toBe("83897A");
      const rows = [teams[4], teams[5], teams[0], teams[2]];
      await expectFits(page, ["intro-red", "intro-blue", "bottom-bar", ...rows.map((id) => `intro-number-${id}`)]);
      await shot(page, testInfo, shotName);
    }
  });

  test("the last result shows red and blue scores, tags the winner and has no breakdown at 1920×1080 and 1280×720", async ({ request }, testInfo) => {
    await call(request, "patch", `/api/displays/groups/${audienceGroup}`, { screen: "last_scored_match" });
    for (const [name, shotName] of [["Audience TV", "result-1920x1080"], ["Big TV", "result-1280x720"]]) {
      const page = screens[name];
      await expect(page.getByTestId("result-blue")).toBeVisible({ timeout: 15_000 });
      await expect(page.getByTestId("bottom-bar")).toContainText("Result · Qualification 1");
      await expect(page.getByTestId("score-red")).toHaveText("48");
      await expect(page.getByTestId("score-blue")).toHaveText("52");
      await expect(page.getByTestId("result-blue").getByTestId("winner")).toHaveText("Winner");
      await expect(page.getByTestId("result-red").getByTestId("winner")).toHaveCount(0);
      await expect(page.getByTestId("result-red")).toHaveClass(/is-loser/);
      await expect(page.getByTestId("result-blue")).not.toHaveClass(/is-loser/);
      await expect(page.getByTestId("result-red")).toContainText("83897A");
      await expect(page.getByTestId("result-blue")).toContainText("94927X");
      await expect(page.getByRole("table")).toHaveCount(0);
      const numbers = matches.Q1.alliances.flatMap((a) => a.team_ids).map((id) => `result-number-${id}`);
      await expectFits(page, ["result-red", "result-blue", "score-red", "score-blue", "bottom-bar", ...numbers]);
      await shot(page, testInfo, shotName);
    }
  });

  const fontSize = (page: Page, selector: string) => page.locator(selector).first().evaluate((el) => parseFloat(getComputedStyle(el).fontSize));

  test("teamwork rankings are one full-width table, larger at the audience TV than at a pit TV, at 1920×1080", async ({ browser, request }, testInfo) => {
    await call(request, "patch", `/api/displays/groups/${audienceGroup}`, { screen: "teamwork_rankings" });
    const pit = await call(request, "post", "/api/displays/pit-groups", { session_id: saturday, name: "Pit Rankings" });
    await call(request, "patch", `/api/displays/groups/${pit.id}`, { screen: "teamwork_rankings" });
    const pitTv = await pairDisplay(browser, request, "Pit TV", { width: 1920, height: 1080 });
    await assign(request, "Pit TV", pit.id);

    const audienceTv = screens["Audience TV"];
    for (const [page, size, shotName] of [
      [audienceTv, "audience", "rankings-audience-1920x1080"],
      [pitTv, "pit", "rankings-pit-1920x1080"],
    ] as [Page, string, string][]) {
      const table = page.getByRole("table", { name: "Teamwork Rankings" });
      await expect(table).toBeVisible({ timeout: 15_000 });
      await expect(page.locator(`.table-screen--${size}`)).toHaveCount(1);
      await expect(page.getByRole("heading", { name: "Teamwork rankings", exact: true })).toBeVisible();
      await expect(page.getByText("After 1 of 4 qualification matches")).toBeVisible();
      await expect(page.getByRole("complementary")).toHaveCount(0);
      await expect(page.getByText("Match schedule & results")).toHaveCount(0);
      await expect(table.getByRole("row").nth(0)).toContainText(/Rank.*Team.*Name.*W-L-T.*WP.*SoS/);
      // Q1 was 48 to 52: the blue teams won.
      await expect(page.getByTestId(`rank-row-${teams[2]}`)).toContainText(/19533Z.*Charlie.*1-0-0/);
      await expect(page.getByTestId(`rank-row-${teams[0]}`)).toContainText(/83897A.*0-1-0/);
      const wide = await table.boundingBox();
      expect(wide!.width).toBeGreaterThan(1920 * 0.85);
      await shot(page, testInfo, shotName);
    }
    const audienceFont = await fontSize(audienceTv, ".rank-table tbody td");
    const pitFont = await fontSize(pitTv, ".rank-table tbody td");
    expect(audienceFont).toBeGreaterThan(pitFont);
    // The amber top three: exactly three rank cells are marked.
    await expect(audienceTv.locator(".rank-table__rank.is-top")).toHaveCount(3);
  });

  test("the schedule on a pit TV has red and blue columns, an on-field tag per field and whole team numbers, at 1920×1080", async ({ request }, testInfo) => {
    const pitTv = screens["Pit TV"];
    const pit = (await call(request, "get", `/api/displays?session_id=${saturday}`)).groups.find((g: { name: string }) => g.name === "Pit Rankings");
    await call(request, "patch", `/api/displays/groups/${pit.id}`, { screen: "schedule" });
    const table = pitTv.getByRole("table", { name: "Match Schedule" });
    await expect(table).toBeVisible({ timeout: 15_000 });
    await expect(pitTv.locator(".table-screen--pit")).toHaveCount(1);
    await expect(pitTv.getByRole("heading", { name: "Match Schedule" })).toBeVisible();
    await expect(pitTv.getByText("Qualification · 1 of 4 played")).toBeVisible();
    await expect(table.getByRole("row").nth(0)).toContainText(/Match.*Time.*Field.*Red.*Blue/);
    // Q1 is played; Q2 (field 2) and Q3 (field 1) are each field's next match.
    await expect(pitTv.getByTestId("on-field")).toHaveCount(2);
    await expect(table.getByRole("row", { name: /Q2/ }).getByTestId("on-field")).toHaveText("On field");
    await expect(table.getByRole("row", { name: /Q3/ }).getByTestId("on-field")).toHaveText("On field");
    await expect(table.getByRole("row", { name: /Q1/ })).toHaveClass(/is-done/);
    // Q2 sits in an even row, where the zebra rule once hid the highlight: check the painted colour.
    const background = (name: RegExp) => table.getByRole("row", { name }).evaluate((el) => getComputedStyle(el).backgroundColor);
    expect(await background(/Q2/)).toBe("rgba(227, 178, 26, 0.14)");
    expect(await background(/Q3/)).toBe("rgba(227, 178, 26, 0.14)");
    expect(await background(/Q4/)).not.toBe("rgba(227, 178, 26, 0.14)");
    await expect(table.getByRole("row", { name: /Q2/ })).toHaveClass(/is-on-field/);
    // Q1: red 83897A and 10480B, blue 19533Z and 94927X, in their own columns.
    const q1 = table.getByRole("row", { name: /Q1/ });
    await expect(q1.locator(".schedule-table__side--red")).toContainText("83897A");
    await expect(q1.locator(".schedule-table__side--blue")).toContainText("19533Z");
    const widths = await table.locator(".team-numbers").evaluateAll((els) => els.map((el) => el.scrollWidth - el.clientWidth));
    expect(Math.max(...widths)).toBeLessThanOrEqual(1);
    await expectSingleLines(table);
    const wide = await table.boundingBox();
    expect(wide!.width).toBeGreaterThan(1920 * 0.85);
    await shot(pitTv, testInfo, "schedule-pit-1920x1080");
  });

  test("schedule by team on a pit TV lists each team's next matches in number order, at 1920×1080", async ({ request }, testInfo) => {
    const pitTv = screens["Pit TV"];
    const pit = (await call(request, "get", `/api/displays?session_id=${saturday}`)).groups.find((g: { name: string }) => g.name === "Pit Rankings");
    await call(request, "patch", `/api/displays/groups/${pit.id}`, { screen: "team_schedule" });
    const table = pitTv.getByRole("table", { name: "Schedule by Team" });
    await expect(table).toBeVisible({ timeout: 15_000 });
    await expect(pitTv.locator(".table-screen--pit")).toHaveCount(1);
    await expect(pitTv.getByText("Next matches · teams in number order")).toBeVisible();
    await expect(table.getByRole("row").nth(0)).toContainText(/Team.*Name.*Next.*Then.*Then/);
    // Number order, not alphabetical: 10480B, 19533Z, 31415P, 55210C, 83897A, 94927X.
    await expect(table.getByRole("rowheader")).toHaveText(["10480B", "19533Z", "31415P", "55210C", "83897A", "94927X"]);
    // 10480B: red in Q3 (field 1), blue in Q4 (field 2); Q1 is played.
    // The label and the field's own name on one line, the time on the next.
    const lead = (slot: string) => pitTv.getByTestId(slot).locator(".team-schedule-table__lead");
    const when = (slot: string) => pitTv.getByTestId(slot).locator(".team-schedule-table__when");
    await expect(lead(`next-${teams[1]}-0`)).toHaveText("Q3 · Field 1");
    await expect(when(`next-${teams[1]}-0`)).toHaveText(/^\d{1,2}:\d{2}\s?[AP]M( UTC)?$/);
    await expect(pitTv.getByTestId(`next-${teams[1]}-0`).locator(".side-dot--red")).toHaveCount(1);
    await expect(lead(`next-${teams[1]}-1`)).toHaveText("Q4 · Field 2");
    await expect(pitTv.getByTestId(`next-${teams[1]}-1`).locator(".side-dot--blue")).toHaveCount(1);
    await expect(pitTv.getByTestId(`next-${teams[1]}-2`)).toHaveText("–");
    // 83897A has only Q2 left, on blue.
    await expect(pitTv.getByTestId(`next-${teams[0]}-0`).locator(".side-dot--blue")).toHaveCount(1);
    await expect(pitTv.getByTestId(`next-${teams[0]}-1`)).toHaveText("–");
    const numbers = await table.locator(".rank-table__number").evaluateAll((els) => els.map((el) => el.scrollWidth - el.clientWidth));
    expect(Math.max(...numbers)).toBeLessThanOrEqual(1);
    await expectSingleLines(table);
    await expect(table).not.toContainText(/· F\d/);
    const wide = await table.boundingBox();
    expect(wide!.width).toBeGreaterThan(1920 * 0.85);
    await shot(pitTv, testInfo, "team-schedule-pit-1920x1080");
  });

  test("check-in status on a pit TV updates live when a team is checked in, at 1920×1080", async ({ request }, testInfo) => {
    const pitTv = screens["Pit TV"];
    const pit = (await call(request, "get", `/api/displays?session_id=${saturday}`)).groups.find((g: { name: string }) => g.name === "Pit Rankings");
    // Only one team has a participation row; the other five have none yet and
    // still show, not checked in, like the admin check-in grid.
    const rows = (await call(request, "get", `/api/sessions/${saturday}/participants`)) as unknown[];
    expect(rows).toHaveLength(0);
    await call(request, "post", `/api/sessions/${saturday}/participants`, { team_id: teams[1], checked_in: true });
    await call(request, "patch", `/api/displays/groups/${pit.id}`, { screen: "checkin_status" });
    await expect(pitTv.getByRole("heading", { name: "Check-in", exact: true })).toBeVisible({ timeout: 15_000 });
    await expect(pitTv.getByText("Saturday", { exact: true })).toBeVisible();
    await expect(pitTv.getByTestId("total-in")).toContainText("1 / 6");
    await expect(pitTv.getByTestId("total-out")).toContainText("5 / 6");
    await expect(pitTv.getByTestId(`checkin-${teams[1]}`)).toHaveAttribute("data-state", "in");
    await expect(pitTv.getByTestId(`checkin-${teams[2]}`)).toHaveAttribute("data-state", "out");
    // Checked in is a solid dot; not checked in is a dashed ring.
    await expect(pitTv.getByTestId(`checkin-${teams[1]}`).locator("svg circle")).toHaveAttribute("fill", "currentColor");
    await expect(pitTv.getByTestId(`checkin-${teams[2]}`).locator("svg circle")).toHaveAttribute("fill", "none");
    await expect(pitTv.getByTestId(`checkin-${teams[2]}`).locator("svg circle")).toHaveAttribute("stroke-dasharray", "3 3");
    // The front desk checks in a team that has no participation row yet; the TV is not reloaded.
    await call(request, "post", `/api/sessions/${saturday}/participants`, { team_id: teams[2], checked_in: true });
    await expect(pitTv.getByTestId(`checkin-${teams[2]}`)).toHaveAttribute("data-state", "in", { timeout: 5_000 });
    await expect(pitTv.getByTestId("total-in")).toContainText("2 / 6", { timeout: 5_000 });
    await expect(pitTv.getByTestId("total-out")).toContainText("4 / 6");
    // Number order: 10480B, 19533Z, 31415P, 55210C, 83897A, 94927X.
    await expect(pitTv.locator(".checkin-tile .checkin-tile__number")).toHaveText(["10480B", "19533Z", "31415P", "55210C", "83897A", "94927X"]);
    await shot(pitTv, testInfo, "checkin-pit-1920x1080");
  });

  test("match results is a scoreboard and upcoming matches has red and blue columns, at 1920×1080", async ({ request }, testInfo) => {
    const pitTv = screens["Pit TV"];
    const pit = (await call(request, "get", `/api/displays?session_id=${saturday}`)).groups.find((g: { name: string }) => g.name === "Pit Rankings");
    await call(request, "patch", `/api/displays/groups/${pit.id}`, { screen: "match_results" });
    const results = pitTv.getByRole("table", { name: "Match Results" });
    await expect(results).toBeVisible({ timeout: 15_000 });
    // Q1 was scored 48 to 52: blue won, so red is dimmed and blue is not.
    const q1 = results.getByRole("row", { name: /Q1/ });
    await expect(q1.locator(".score-red")).toHaveText("48");
    await expect(q1.locator(".score-blue")).toHaveText("52");
    await expect(q1.locator(".results-teams--red")).toContainText("83897A");
    await expect(q1.locator(".results-teams--blue")).toContainText("94927X");
    await expect(q1.locator(".score-red")).toHaveClass(/is-loser/);
    await expect(q1.locator(".results-teams--red")).toHaveClass(/is-loser/);
    await expect(q1.locator(".score-blue")).not.toHaveClass(/is-loser/);
    const widths = await results.locator(".team-numbers").evaluateAll((els) => els.map((el) => el.scrollWidth - el.clientWidth));
    expect(Math.max(...widths)).toBeLessThanOrEqual(1);
    await expectSingleLines(results);
    expect((await results.boundingBox())!.width).toBeGreaterThan(1920 * 0.85);
    await shot(pitTv, testInfo, "match-results-1920x1080");

    await call(request, "patch", `/api/displays/groups/${pit.id}`, { screen: "upcoming_matches" });
    const upcoming = pitTv.getByRole("table", { name: "Upcoming Matches" });
    await expect(upcoming).toBeVisible({ timeout: 15_000 });
    await expect(upcoming.getByRole("row").nth(0)).toContainText(/Match.*Red.*Blue.*Field.*Time/);
    const q2 = upcoming.getByRole("row", { name: /Q2/ });
    await expect(q2.locator(".team-numbers--red")).toContainText("31415P");
    await expect(q2.locator(".team-numbers--blue")).toContainText("83897A");
    const sizes = await upcoming.locator(".team-numbers").evaluateAll((els) => els.map((el) => el.scrollWidth - el.clientWidth));
    expect(Math.max(...sizes)).toBeLessThanOrEqual(1);
    await expectSingleLines(upcoming);
    await shot(pitTv, testInfo, "upcoming-matches-1920x1080");
  });

  const pitGroupId = async (request: APIRequestContext) =>
    ((await call(request, "get", `/api/displays?session_id=${saturday}`)).groups as { id: number; name: string }[]).find((g) => g.name === "Pit Rankings")!.id;

  test("a tie shows both scores at full strength and no winner tag", async ({ request }, testInfo) => {
    // Q2: 55210C and 31415P (red) against 83897A and 19533Z (blue), 30 to 30.
    for (const alliance of matches.Q2.alliances) {
      await call(request, "post", `/api/matches/${matches.Q2.id}/alliances/${alliance.id}/score`, { data: { high_balls: 10, auto_winner: "tie" } });
    }
    await call(request, "patch", `/api/displays/groups/${audienceGroup}`, { screen: "last_scored_match" });
    const page = screens["Audience TV"];
    await expect(page.getByTestId("bottom-bar")).toContainText("Result · Qualification 2", { timeout: 15_000 });
    await expect(page.getByTestId("score-red")).toHaveText("30");
    await expect(page.getByTestId("score-blue")).toHaveText("30");
    await expect(page.getByTestId("winner")).toHaveCount(0);
    await expect(page.getByTestId("result-red")).not.toHaveClass(/is-loser/);
    await expect(page.getByTestId("result-blue")).not.toHaveClass(/is-loser/);
    await expectFits(page, ["result-red", "result-blue", "score-red", "score-blue", "bottom-bar"]);
    await shot(page, testInfo, "result-tie-1920x1080");
  });

  test("schedule by team marks the match on the field as now and says when a team has no more matches", async ({ request }, testInfo) => {
    const pitTv = screens["Pit TV"];
    await call(request, "patch", `/api/displays/groups/${await pitGroupId(request)}`, { screen: "team_schedule" });
    await expect(pitTv.getByRole("table", { name: "Schedule by Team" })).toBeVisible({ timeout: 15_000 });
    // 83897A played Q1 and Q2 and has nothing left.
    await expect(pitTv.getByTestId(`team-row-${teams[0]}`)).toContainText("No more matches", { timeout: 10_000 });
    await expect(pitTv.getByTestId(`next-${teams[0]}-0`)).toHaveCount(0);
    // 10480B's next match is Q3 on field 1; once it starts, its time reads "now".
    const when = (slot: string) => pitTv.getByTestId(slot).locator(".team-schedule-table__when");
    await expect(pitTv.getByTestId(`next-${teams[1]}-0`).locator(".team-schedule-table__lead")).toHaveText("Q3 · Field 1");
    await expect(when(`next-${teams[1]}-0`)).not.toHaveText("now");
    await call(request, "post", `/api/matches/${matches.Q3.id}/start`, {});
    await expect(when(`next-${teams[1]}-0`)).toHaveText("now", { timeout: 10_000 });
    await expect(pitTv.getByTestId(`next-${teams[3]}-0`)).toContainText("now");
    // A team that isn't in Q3 keeps its scheduled time: 19533Z plays Q4 next.
    await expect(pitTv.getByTestId(`next-${teams[2]}-0`)).toContainText("Q4 · Field 2");
    await expect(pitTv.getByTestId(`next-${teams[2]}-0`)).not.toContainText("now");
    await shot(pitTv, testInfo, "team-schedule-now-1920x1080");

    // Finish Q3 so the field is free again.
    await call(request, "post", `/api/matches/${matches.Q3.id}/end`, {});
    for (const alliance of matches.Q3.alliances) {
      await call(request, "post", `/api/matches/${matches.Q3.id}/alliances/${alliance.id}/score`, { data: { high_balls: 5, auto_winner: "tie" } });
    }
    // 10480B moves on to Q4, and 94927X, which played only Q1 and Q3, has nothing left.
    await expect(pitTv.getByTestId(`next-${teams[1]}-0`)).toContainText("Q4 · Field 2", { timeout: 10_000 });
    await expect(pitTv.getByTestId(`team-row-${teams[3]}`)).toContainText("No more matches");
  });

  test("one team a side with seven-character numbers fits before and during the match at 1920×1080 and 1280×720", async ({ request }, testInfo) => {
    const longRed = (await call(request, "post", "/api/teams", { number: "123456B", name: "Long Number Red" })).id;
    const longBlue = (await call(request, "post", "/api/teams", { number: "654321C", name: "Long Number Blue" })).id;
    const fieldThree = (await call(request, "post", "/api/fields", { session_id: saturday, field_set_id: mainFields, name: "Field 3" })).id;
    matches.Q5 = await call(request, "post", "/api/matches", {
      session_id: saturday,
      round_type: "qualification",
      match_number: 5,
      field_id: fieldThree,
      scheduled_time: new Date(Date.now() + 5 * 60_000).toISOString(),
      alliances: [
        { station: "red", team_ids: [longRed] },
        { station: "blue", team_ids: [longBlue] },
      ],
    });
    const groups = (await call(request, "get", `/api/displays?session_id=${saturday}`)).groups as { id: number; kind: string; field_id: number | null }[];
    const fieldThreeGroup = groups.find((group) => group.kind === "field" && group.field_id === fieldThree)!.id;
    await assign(request, "Field TV", fieldThreeGroup);
    await assign(request, "Small Field TV", fieldThreeGroup);
    const numbers = [`band-number-${longRed}`, `band-number-${longBlue}`];
    const fieldTvs: [Page, string][] = [[screens["Field TV"], "1920x1080"], [screens["Small Field TV"], "1280x720"]];
    // Adding a match or a field through the API sends no live event (a generated schedule is the usual
    // path), so the field TVs and the audience TV reload to pick up Q5 and Field 3.
    for (const page of [screens["Field TV"], screens["Small Field TV"], screens["Big TV"]]) await page.reload();

    for (const [page, size] of fieldTvs) {
      await expect(page.getByTestId("bottom-bar")).toContainText("Qualification 5", { timeout: 15_000 });
      await expect(page.getByTestId("bottom-bar")).toContainText("Field 3");
      await expect(page.getByTestId("start")).toBeVisible();
      expect(await page.getByTestId(`band-number-${longRed}`).textContent()).toBe("123456B");
      expect(await page.getByTestId(`band-number-${longBlue}`).textContent()).toBe("654321C");
      await expectFits(page, ["band-red", "band-blue", "bottom-bar", ...numbers]);
      await shot(page, testInfo, `field-next-one-a-side-${size}`);
    }

    await call(request, "post", `/api/matches/${matches.Q5.id}/start`, {});
    // The audience TVs follow the running match too.
    const inMatch: [Page, string][] = [...fieldTvs, [screens["Big TV"], "audience-1280x720"]];
    for (const [page, size] of inMatch) {
      await expect(page.getByTestId("period")).toHaveText("Autonomous", { timeout: 15_000 });
      await expect(page.getByTestId("bottom-bar")).toContainText("Qualification 5");
      expect(await page.getByTestId(`band-number-${longRed}`).textContent()).toBe("123456B");
      expect(await page.getByTestId(`band-number-${longBlue}`).textContent()).toBe("654321C");
      await expectFits(page, ["band-red", "band-blue", "clock", "period", "bottom-bar", ...numbers]);
      await shot(page, testInfo, `in-match-one-a-side-${size}`);
    }
    await call(request, "post", `/api/matches/${matches.Q5.id}/end`, {});
    await expect(screens["Field TV"].getByTestId("match-over")).toHaveText("Match stopped", { timeout: 10_000 });
  });

  test("the schedule and rankings on a pit TV at 1280×720 have no horizontal overflow", async ({ browser, request }, testInfo) => {
    const pit = await pitGroupId(request);
    await call(request, "patch", `/api/displays/groups/${pit}`, { screen: "schedule" });
    const page = await pairDisplay(browser, request, "Small Pit TV", { width: 1280, height: 720 });
    await assign(request, "Small Pit TV", pit);
    const overflow = () => page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth);

    await expect(page.getByRole("table", { name: "Match Schedule" })).toBeVisible({ timeout: 15_000 });
    // Q5's seven-character numbers are in the table.
    await expect(page.getByRole("table", { name: "Match Schedule" }).getByRole("row", { name: /Q5/ })).toContainText("123456B");
    expect(await overflow()).toBeLessThanOrEqual(0);
    await shot(page, testInfo, "schedule-pit-1280x720");

    await call(request, "patch", `/api/displays/groups/${pit}`, { screen: "teamwork_rankings" });
    await expect(page.getByRole("table", { name: "Teamwork Rankings" })).toBeVisible({ timeout: 15_000 });
    await expect(page.getByTestId(`rank-row-${teams[0]}`)).toContainText("83897A");
    expect(await overflow()).toBeLessThanOrEqual(0);
    await shot(page, testInfo, "rankings-pit-1280x720");
  });

  test("a long schedule keeps its headings over the rows scrolling under them and every pair of numbers on one line, at audience and pit size, 1280×720", async ({ request }, testInfo) => {
    // Ten more matches, two of them with seven-character numbers on each side, so the list scrolls.
    const longA = (await call(request, "post", "/api/teams", { number: "765432Z", name: "Long Number A" })).id;
    const longB = (await call(request, "post", "/api/teams", { number: "876543Y", name: "Long Number B" })).id;
    const later = Date.now() + 60 * 60_000;
    for (let i = 0; i < 10; i += 1) {
      const red = i < 2 ? [longA, teams[1]] : [teams[i % 6], teams[(i + 1) % 6]];
      const blue = i < 2 ? [longB, teams[4]] : [teams[(i + 2) % 6], teams[(i + 3) % 6]];
      await call(request, "post", "/api/matches", {
        session_id: saturday,
        round_type: "qualification",
        match_number: 20 + i,
        field_id: i % 2 ? fieldTwo : fieldOne,
        scheduled_time: new Date(later + i * 5 * 60_000).toISOString(),
        alliances: [
          { station: "red", team_ids: red },
          { station: "blue", team_ids: blue },
        ],
      });
    }
    const pit = await pitGroupId(request);
    await call(request, "patch", `/api/displays/groups/${pit}`, { screen: "schedule" });
    await call(request, "patch", `/api/displays/groups/${audienceGroup}`, { screen: "schedule" });
    // Big TV (audience, 1280×720) and Small Pit TV (pit, 1280×720); a reload picks up the hand-added matches.
    for (const [name, size] of [["Big TV", "audience"], ["Small Pit TV", "pit"]] as const) {
      const page = screens[name];
      await page.reload();
      const table = page.getByRole("table", { name: "Match Schedule" });
      await expect(table.getByRole("row", { name: /Q20/ })).toContainText("765432Z", { timeout: 15_000 });
      await expect(page.locator(`.table-screen--${size}`)).toHaveCount(1);
      await expectSingleLines(table);
      // Every row is the same height: no pair of numbers wrapped onto a second line.
      const heights = await table.locator("tbody tr").evaluateAll((rows) => rows.map((r) => Math.round(r.getBoundingClientRect().height)));
      expect(Math.max(...heights) - Math.min(...heights)).toBeLessThanOrEqual(2);
      await expectHeadingsOnTop(page, "schedule-table");
      await shot(page, testInfo, `schedule-long-${size}-1280x720`);
    }
  });
});

test.describe.serial("TV skills rankings", () => {
  test.describe.configure({ timeout: 120_000 });

  let server: IsolatedServer;
  let token = "";
  let session = 0;
  const teams: Record<string, number> = {};
  const api = (route: string) => `${server.apiUrl}${route}`;
  const admin = () => ({ Authorization: `Bearer ${token}` });

  async function call(request: APIRequestContext, method: "get" | "post" | "put" | "patch", route: string, data?: unknown) {
    const response = await request[method](api(route), { headers: admin(), data });
    const text = await response.text();
    expect(response.ok(), `${method.toUpperCase()} ${route}: ${text}`).toBeTruthy();
    return text ? JSON.parse(text) : null;
  }

  async function pair(browser: Browser, request: APIRequestContext, name: string, groupId: number) {
    const page = await (await browser.newContext({ viewport: { width: 1920, height: 1080 } })).newPage();
    await page.goto(`${server.baseUrl}/pair`);
    const code = (await page.getByTestId("pairing-code").textContent())!.replace(" ", "");
    const paired = await call(request, "post", "/api/devices/pair", { code, role: "display_device", name });
    await expect(page.getByText(name)).toBeVisible({ timeout: 15_000 });
    await call(request, "put", "/api/displays/assignments", { session_id: session, device_id: paired.id, group_id: groupId });
    return page;
  }

  test.beforeAll(async ({ request }) => {
    server = await startIsolatedServer({ backendPort: 8174, frontendPort: 5236, devicePort: 5237 });
    expect((await request.post(api("/api/event"), { data: { name: "Skills TV League", password: PASSWORD } })).status()).toBe(201);
    token = (await (await request.post(api("/api/auth/login"), { data: { role: "admin", password: PASSWORD } })).json()).access_token;
    const uploaded = await request.post(api("/api/plugins/games"), {
      headers: admin(),
      multipart: {
        file: { name: "plugin.zip", mimeType: "application/zip", buffer: fs.readFileSync(await buildSampleCooperativePluginZip()) },
      },
    });
    expect(uploaded.status()).toBe(201);
    await call(request, "post", "/api/event/game-plugin", { name: "sample_cooperative" });
    // These screens are tested without inspection; the game ships a checklist, so turn it off.
    await call(request, "put", "/api/event/inspection", { mode: "off" });
    for (const [number, name] of [["S1", "Skills One"], ["S2", "Skills Two"], ["S3", "Skills Three"], ["S4", "Skills Four"]]) {
      teams[number] = (await call(request, "post", "/api/teams", { number, name })).id;
    }
    session = (await call(request, "post", "/api/sessions", { label: "Saturday" })).id;
    await call(request, "post", "/api/event/active-session", { session_id: session });
    await call(request, "post", "/api/field-sets", { session_id: session, name: "Main Fields" });
    await call(request, "put", "/api/skills/settings", { enabled: true, attempts: { autonomous: 3, driver: 3 } });
    for (const number of ["S1", "S2", "S3"]) {
      await call(request, "post", `/api/sessions/${session}/participants`, { team_id: teams[number], checked_in: true });
    }
    const attempts: [string, string, number][] = [
      ["S1", "autonomous", 40], ["S1", "autonomous", 90], ["S1", "driver", 107],
      ["S2", "autonomous", 60], ["S2", "driver", 30], ["S2", "driver", 55],
      ["S3", "autonomous", 20],
    ];
    for (const [team, type, score] of attempts) {
      await call(request, "post", `/api/sessions/${session}/skills/attempts`, { team_id: teams[team], skills_type: type, data: { score } });
    }
  });

  test.afterAll(() => server?.stop());

  test("skills rankings show total, best and attempts used per type, with no side panels, at 1920×1080", async ({ browser, request }, testInfo) => {
    const groups = (await call(request, "get", `/api/displays?session_id=${session}`)).groups as { id: number; kind: string }[];
    const audience = groups.find((group) => group.kind === "audience")!;
    await call(request, "patch", `/api/displays/groups/${audience.id}`, { screen: "skills_rankings" });
    const pit = await call(request, "post", "/api/displays/pit-groups", { session_id: session, name: "Pit Skills" });
    await call(request, "patch", `/api/displays/groups/${pit.id}`, { screen: "skills_rankings" });
    const audienceTv = await pair(browser, request, "Audience Skills TV", audience.id);
    const pitTv = await pair(browser, request, "Pit Skills TV", pit.id);
    for (const [page, size, shotName] of [
      [audienceTv, "audience", "skills-rankings-audience-1920x1080"],
      [pitTv, "pit", "skills-rankings-pit-1920x1080"],
    ] as [Page, string, string][]) {
      const table = page.getByRole("table", { name: "Skills Rankings" });
      await expect(table).toBeVisible({ timeout: 15_000 });
      await expect(page.locator(`.table-screen--${size}`)).toHaveCount(1);
      await expect(page.getByRole("complementary")).toHaveCount(0);
      await expect(page.getByText("Top 10")).toHaveCount(0);
      await expect(page.getByText("Recent scores")).toHaveCount(0);
      await expect(page.getByRole("heading", { name: "Skills rankings", exact: true })).toBeVisible();
      await expect(page.getByText("Best of each type · attempts used")).toBeVisible();
      await expect(table.getByRole("row").nth(0)).toContainText(/Rank.*Team.*Name.*Total.*Autonomous.*Driver/);
      // S1: best autonomous 90 over 2 of 3 attempts, driver 107 over 1 of 3.
      await expect(page.getByTestId(`rank-row-${teams.S1}`)).toContainText(/S1.*Skills One.*197.*90.*2\/3.*107.*1\/3/);
      // S3 never drove: a dash and 0/3.
      await expect(page.getByTestId(`rank-row-${teams.S3}`)).toContainText(/S3.*20.*20.*1\/3.*–.*0\/3/);
      await shot(page, testInfo, shotName);
    }
  });
});
