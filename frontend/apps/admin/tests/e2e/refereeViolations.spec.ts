import fs from "node:fs";
import { test, expect, type APIRequestContext, type Browser, type Locator, type Page } from "@playwright/test";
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
    await expect(page.getByRole("heading", { name: "Q1 · Field 1" })).toBeVisible();
  };
  const teamRow = (page: Page, number: string) => page.getByRole("button", { name: new RegExp(`^${number} Violation Team ${number}`) });
  const bar = (page: Page) => page.locator(".violations-bar");

  /** The type pad's buttons and the secondary row, as [x, y, width, height]. */
  const controlBoxes = (page: Page) =>
    page.evaluate(() =>
      [...document.querySelectorAll('[data-testid="violation-type-button"], .violations-secondary')].map((element) => {
        const box = element.getBoundingClientRect();
        return [box.x, box.y, box.width, box.height];
      })
    );

  /** Taps, waits until `settled`, and checks that no pad button or the secondary row moved by more than 1px. */
  async function tapWithoutMove(page: Page, target: Locator, settled: () => Promise<void>) {
    await expect(target).toBeEnabled();
    // The panel has finished loading the team: the pad is in place.
    await page.waitForTimeout(300);
    const before = await controlBoxes(page);
    await target.click();
    await settled();
    // Let the team's reload and the match summary's refetch land too.
    await page.waitForTimeout(600);
    const after = await controlBoxes(page);
    expect(after.length).toBe(before.length);
    before.forEach((box, i) => box.forEach((value, j) => expect(Math.abs(value - after[i][j]), `control ${i} edge ${j}`).toBeLessThanOrEqual(1)));
  }

  /** Every pad button's label and its top and bottom edges. */
  const padEdges = (page: Page) =>
    page.getByTestId("violation-type-button").evaluateAll((all) =>
      all.map((element) => {
        const box = element.getBoundingClientRect();
        return { name: element.getAttribute("aria-label"), top: box.top, bottom: box.bottom };
      })
    );

  /** Checks that every pad button ends at or above `limit` (a bar's top edge). */
  async function expectPadAbove(page: Page, limit: number, what: string) {
    const edges = await padEdges(page);
    expect(edges.length).toBeGreaterThan(0);
    for (const edge of edges) expect(edge.bottom, `${edge.name} bottom vs ${what}`).toBeLessThanOrEqual(limit);
  }

  /** Checks that each named bar button lies fully inside the bar (and the viewport), on one line. */
  async function expectButtonsInsideBar(page: Page, names: string[]) {
    const barBox = (await bar(page).boundingBox())!;
    const viewport = page.viewportSize()!;
    for (const name of names) {
      const button = bar(page).getByRole("button", { name, exact: true });
      const box = (await button.boundingBox())!;
      expect(box.x, `${name} left`).toBeGreaterThanOrEqual(Math.max(barBox.x, 0));
      expect(box.y, `${name} top`).toBeGreaterThanOrEqual(barBox.y);
      expect(box.x + box.width, `${name} right`).toBeLessThanOrEqual(Math.min(barBox.x + barBox.width, viewport.width));
      expect(box.y + box.height, `${name} bottom`).toBeLessThanOrEqual(Math.min(barBox.y + barBox.height, viewport.height));
      // One line of text: no taller than the 48px minimum plus its border.
      expect(box.height, `${name} height`).toBeLessThanOrEqual(52);
    }
  }

  /** The pad's type labels, in the order shown. */
  const padLabels = (page: Page) => page.locator('[data-testid="violation-type-button"] .violations-type__label').allTextContents();

  /** Deletes every entry of a type for a team, through the API. */
  async function deleteEntries(request: APIRequestContext, number: string, typeLabel: string) {
    const types = (await call(request, "get", "/api/violation-types")) as { id: number; label: string }[];
    const typeId = types.find((type) => type.label === typeLabel)!.id;
    const entries = (await call(request, "get", `/api/violations?team_id=${teams[number]}&type_id=${typeId}`)) as { id: number }[];
    for (const entry of entries) await call(request, "delete", `/api/violations/${entry.id}`);
  }

  /** The WCAG contrast ratio between an element's text colour and the opaque background behind it. */
  const contrastOf = (target: Locator) =>
    target.evaluate((element) => {
      const canvas = document.createElement("canvas");
      canvas.width = canvas.height = 1;
      const context = canvas.getContext("2d", { willReadFrequently: true })!;
      // Any CSS colour (rgb, oklch, color-mix…) to [r, g, b, a] through the canvas.
      const rgba = (colour: string) => {
        context.clearRect(0, 0, 1, 1);
        context.fillStyle = colour;
        context.fillRect(0, 0, 1, 1);
        const [r, g, b, a] = context.getImageData(0, 0, 1, 1).data;
        return [r, g, b, a / 255];
      };
      const layers: number[][] = [];
      for (let node: Element | null = element; node; node = node.parentElement) {
        const layer = rgba(getComputedStyle(node).backgroundColor);
        if (layer[3] > 0) layers.push(layer);
        if (layer[3] >= 1) break;
      }
      let background = [255, 255, 255];
      for (const [r, g, b, a] of layers.reverse()) background = [r * a + background[0] * (1 - a), g * a + background[1] * (1 - a), b * a + background[2] * (1 - a)];
      const [tr, tg, tb, ta] = rgba(getComputedStyle(element).color);
      const text = [tr * ta + background[0] * (1 - ta), tg * ta + background[1] * (1 - ta), tb * ta + background[2] * (1 - ta)];
      const luminance = (c: number[]) => {
        const [r, g, b] = c.map((v) => {
          const s = v / 255;
          return s <= 0.03928 ? s / 12.92 : ((s + 0.055) / 1.055) ** 2.4;
        });
        return 0.2126 * r + 0.7152 * g + 0.0722 * b;
      };
      const [light, dark] = [luminance(text), luminance(background)].sort((a, b) => b - a);
      return (light + 0.05) / (dark + 0.05);
    });

  /** The bar's background colour after a message, read for comparison between messages. */
  let majorBarColour = "";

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
    for (const number of ["101A", "102B", "103C", "104D"]) {
      teams[number] = (await call(request, "post", "/api/teams", { number, name: `Violation Team ${number}` })).id;
      await call(request, "post", `/api/sessions/${session}/participants`, { team_id: teams[number], checked_in: true });
    }
    match = (await call(request, "post", "/api/matches", {
      session_id: session,
      round_type: "qualification",
      match_number: 1,
      field_id: field,
      alliances: [
        { station: "red", team_ids: [teams["101A"], teams["102B"]] },
        { station: "blue", team_ids: [teams["103C"], teams["104D"]] },
      ],
    })).id;
    // The example game has an inspection checklist, so inspection is on.
    await call(request, "put", `/api/sessions/${session}/inspections/${teams["101A"]}`, {
      action: "partial",
      checked_keys: ["size"],
      notes: "Left wheel is loose",
    });
    referee = await pairTablet(browser, request, "referee", "Referee Tablet");
    scorer = await pairTablet(browser, request, "scorer", "Scorer Tablet");
  });

  test.afterAll(() => server?.stop());

  test("a team one call from a major, then a major, shows its own marker on the match list and on check teams", async ({ request }) => {
    const types = (await call(request, "get", "/api/violation-types")) as { label: string; threshold: number }[];
    expect(types.find((type) => type.label === "Pinning")!.threshold).toBe(2);
    const listMarker = () => referee.getByTestId("match-row-Q1").locator(".match-row__team").filter({ hasText: "101A" }).locator(".violation-marker");
    const checkMarker = () => referee.getByRole("group", { name: "101A Violation Team 101A" }).locator(".violation-marker");
    const checkTeamsShows = async (level: string) => {
      await referee.getByTestId("match-row-Q1").click();
      await expect(referee.getByRole("button", { name: "Teams are correct → Score" })).toBeVisible();
      await expect(checkMarker()).toHaveClass(new RegExp(`violation-marker--${level}`));
      await referee.getByRole("button", { name: "← Matches" }).click();
      await expect(referee.getByTestId("match-row-Q1")).toBeVisible();
    };

    // Two Pinning minors for 101A: at the limit, one call from a major.
    await openMatchView(referee);
    await teamRow(referee, "101A").click();
    await referee.getByRole("button", { name: "Pinning 0 of 2" }).click();
    await expect(bar(referee)).toContainText("Recorded Pinning for 101A.");
    await referee.getByRole("button", { name: "Pinning 1 of 2" }).click();
    await expect(bar(referee)).toContainText("2nd Pinning for 101A. Make it a major?");
    await bar(referee).getByRole("button", { name: "Keep as minor" }).click();
    await expect(bar(referee)).toHaveText("Tap a type to record a minor for 101A.");
    await referee.getByRole("button", { name: "← Matches" }).click();
    await expect(listMarker()).toHaveClass(/violation-marker--atLimit/, { timeout: 10_000 });
    await checkTeamsShows("atLimit");

    // A third, made a major.
    await openMatchView(referee);
    await teamRow(referee, "101A").click();
    await referee.getByRole("button", { name: "Pinning 2 of 2" }).click();
    await expect(bar(referee)).toContainText("3rd Pinning for 101A. Make it a major?");
    await bar(referee).getByRole("button", { name: "Make it a major" }).click();
    await expect(bar(referee).locator(".violations-bar__tag")).toHaveText("Major");
    await expect(bar(referee)).toContainText("Pinning, 101A.");

    // The major's Add note, after a switch to another team, names 101A and goes back to it.
    // On a 768px portrait tablet both of the bar's team-naming buttons stay inside it, on one line.
    await referee.setViewportSize({ width: 768, height: 1024 });
    await teamRow(referee, "102B").click();
    await expect(teamRow(referee, "102B")).toHaveAttribute("aria-pressed", "true");
    await expectButtonsInsideBar(referee, ["Add note for 101A", "Undo for 101A"]);
    await bar(referee).getByRole("button", { name: "Add note for 101A" }).click();
    await expect(teamRow(referee, "101A")).toHaveAttribute("aria-pressed", "true");
    await expect(referee.getByRole("heading", { name: "101A Violation Team 101A" })).toBeVisible();
    await expect(referee.getByRole("textbox", { name: "Note" })).toBeVisible();
    await referee.getByRole("button", { name: "Cancel", exact: true }).click();
    await expect(referee.getByRole("textbox", { name: "Note" })).toHaveCount(0);
    await referee.setViewportSize({ width: 1024, height: 768 });

    await referee.getByRole("button", { name: "← Matches" }).click();
    await expect(listMarker()).toHaveClass(/violation-marker--major/, { timeout: 10_000 });
    await checkTeamsShows("major");
  });

  test("a referee records a minor in three taps, a second team in two, and makes the third a major; nothing moves", async ({}, testInfo) => {
    // Tap 1: Violations on the match row. Tap 2: the team's row. Tap 3: the type.
    await openMatchView(referee);
    // In landscape the rows sit beside the panel: with nothing selected the bar says nothing.
    await expect(bar(referee)).toHaveText("");
    await teamRow(referee, "103C").click();
    await expect(bar(referee)).toHaveText("Tap a type to record a minor for 103C.");
    // The bar at rest is one thin line.
    expect((await bar(referee).boundingBox())!.height).toBeLessThanOrEqual(64);
    // Every type button's text reads against its fill.
    for (const button of await referee.getByTestId("violation-type-button").all()) {
      expect(await contrastOf(button.locator(".violations-type__label")), "type label contrast").toBeGreaterThanOrEqual(4.5);
      expect(await contrastOf(button), "type button contrast").toBeGreaterThanOrEqual(4.5);
    }
    // The selected row keeps its height when its first minor adds a chip.
    const rowHeight = (await teamRow(referee, "103C").boundingBox())!.height;
    await tapWithoutMove(
      referee,
      referee.getByRole("button", { name: "Crossing the line 0 of 3" }),
      () => expect(bar(referee)).toContainText("Recorded Crossing the line for 103C.")
    );
    await expect(teamRow(referee, "103C")).toHaveAccessibleName(/Crossing the line 1\/3/);
    expect(Math.abs((await teamRow(referee, "103C").boundingBox())!.height - rowHeight), "row height after the first minor").toBeLessThanOrEqual(1);
    await expect(referee.getByRole("button", { name: "Crossing the line 1 of 3" })).toBeVisible();
    await tapWithoutMove(
      referee,
      referee.getByRole("button", { name: "Crossing the line 1 of 3" }),
      () => expect(referee.getByRole("button", { name: "Crossing the line 2 of 3" })).toBeVisible()
    );

    // Another team: one row tap, one type tap.
    await teamRow(referee, "101A").click();
    await expect(referee.getByRole("heading", { name: "101A Violation Team 101A" })).toBeVisible();
    await tapWithoutMove(
      referee,
      referee.getByRole("button", { name: "Crossing the line 0 of 3" }),
      () => expect(bar(referee)).toContainText("Recorded Crossing the line for 101A.")
    );

    // The third minor asks in the bar, and the warning style appears without moving anything.
    await teamRow(referee, "103C").click();
    await tapWithoutMove(
      referee,
      referee.getByRole("button", { name: "Crossing the line 2 of 3" }),
      () => expect(bar(referee)).toContainText("3rd Crossing the line for 103C. Make it a major?")
    );
    await expect(referee.getByRole("button", { name: "Crossing the line 3 of 3" })).toHaveClass(/violations-type--warn/);
    await expect(bar(referee)).toContainText("A major is for the head referee. It doesn't change scores.");
    await referee.screenshot({ path: testInfo.outputPath("referee-1024-question.png") });
    await tapWithoutMove(
      referee,
      bar(referee).getByRole("button", { name: "Make it a major" }),
      () => expect(bar(referee)).toContainText("Crossing the line, 103C.")
    );
    await expect(bar(referee).locator(".violations-bar__tag")).toHaveText("Major");
    majorBarColour = await bar(referee).evaluate((element) => getComputedStyle(element).backgroundColor);
    await expect(referee.getByRole("button", { name: "Crossing the line 0 of 3" })).toContainText("0 / 3 · 1 major");
    await expect(teamRow(referee, "103C")).toHaveAccessibleName(/Major: Crossing the line/);
  });

  test("Major… then a type records a major in two taps", async () => {
    await teamRow(referee, "103C").click();
    await tapWithoutMove(
      referee,
      referee.getByRole("button", { name: "Major…" }),
      () => expect(referee.getByText("Tap the type for a major")).toBeVisible()
    );
    await tapWithoutMove(
      referee,
      referee.getByRole("button", { name: "Pinning 0 of 2" }),
      () => expect(bar(referee)).toContainText("Pinning, 103C.")
    );
    await expect(bar(referee).locator(".violations-bar__tag")).toHaveText("Major");
    await expect(teamRow(referee, "103C").getByText("Major: Pinning", { exact: true })).toBeVisible();
  });

  test("on a 768px portrait tablet with eight types the panel opens under its row and the last type sits above the bar", async ({ request }, testInfo) => {
    for (const label of [
      "Arm outside the frame when the match starts",
      "Blocking the goal",
      "Damaging the field",
      "Entanglement with another robot",
      "Field element held past the line",
      "Holding",
    ]) {
      await call(request, "post", "/api/violation-types", { label });
    }
    await referee.setViewportSize({ width: 768, height: 1024 });
    await referee.getByRole("button", { name: "← Matches" }).click();
    await openMatchView(referee);
    await expect(referee.locator(".violations-workspace")).toHaveClass(/violations-workspace--narrow/);
    await teamRow(referee, "102B").click();
    const buttons = referee.getByTestId("violation-type-button");
    await expect(buttons).toHaveCount(8);
    await expect(bar(referee)).toHaveText("Tap a type to record a minor for 102B.");
    expect((await bar(referee).boundingBox())!.height).toBeLessThanOrEqual(64);
    // The panel sits between its own row and the next one (all three read at once, as the pad may be scrolling into view).
    const [row, panel, next] = await referee.evaluate(() => {
      const rows = [...document.querySelectorAll(".violations-team-row")];
      const box = (element: Element) => {
        const r = element.getBoundingClientRect();
        return { y: r.y, height: r.height };
      };
      const own = rows.find((element) => element.getAttribute("aria-label")?.startsWith("102B "))!;
      const following = rows.find((element) => element.getAttribute("aria-label")?.startsWith("103C "))!;
      return [box(own), box(document.querySelector(".violations-workspace__panel")!), box(following)];
    });
    expect(panel.y).toBeGreaterThanOrEqual(row.y + row.height - 1);
    expect(next.y).toBeGreaterThanOrEqual(panel.y + panel.height - 1);

    await referee.evaluate(() => window.scrollTo(0, document.documentElement.scrollHeight));
    const last = buttons.last();
    await expect(last).toHaveAccessibleName(/^Holding 0 of 3$/);
    await referee.waitForTimeout(1000);
    await referee.screenshot({ path: testInfo.outputPath("referee-768-scrolled.png") });
    const lastBox = (await last.boundingBox())!;
    const barBox = (await bar(referee).boundingBox())!;
    expect(lastBox.y).toBeGreaterThanOrEqual(0);
    expect(lastBox.y + lastBox.height).toBeLessThanOrEqual(barBox.y);
    const history = (await referee.getByRole("heading", { name: "History" }).boundingBox())!;
    expect(history.y + history.height).toBeLessThanOrEqual(barBox.y);
    await last.click();
    await expect(bar(referee)).toContainText("Recorded Holding for 102B.");

    // A question in the bar at this width shows all three of its buttons in full.
    await teamRow(referee, "103C").click();
    for (const count of [0, 1, 2]) {
      const button = referee.getByRole("button", { name: `Blocking the goal ${count} of 3` });
      await expect(button).toBeEnabled();
      await button.click();
      if (count < 2) await expect(referee.getByRole("button", { name: `Blocking the goal ${count + 1} of 3` })).toBeVisible();
    }
    await expect(bar(referee)).toContainText("3rd Blocking the goal for 103C. Make it a major?");
    await referee.screenshot({ path: testInfo.outputPath("referee-768-question.png") });
    const questionBar = (await bar(referee).boundingBox())!;
    for (const name of ["Make it a major", "Keep as minor", "Undo"]) {
      const box = (await bar(referee).getByRole("button", { name }).boundingBox())!;
      expect(box.x, `${name} left`).toBeGreaterThanOrEqual(Math.max(questionBar.x, 0));
      expect(box.y, `${name} top`).toBeGreaterThanOrEqual(questionBar.y);
      expect(box.x + box.width, `${name} right`).toBeLessThanOrEqual(Math.min(questionBar.x + questionBar.width, 768));
      expect(box.y + box.height, `${name} bottom`).toBeLessThanOrEqual(Math.min(questionBar.y + questionBar.height, 1024));
    }
    // Undo takes the third minor, and the question, away.
    await bar(referee).getByRole("button", { name: "Undo" }).click();
    await expect(bar(referee)).toHaveText("Tap a type to record a minor for 103C.");

    // The last team: its pad is scrolled clear of the bar, and of the question when one opens.
    await teamRow(referee, "104D").click();
    await expect(referee.getByRole("heading", { name: "104D Violation Team 104D" })).toBeVisible();
    await expect(bar(referee)).toHaveText("Tap a type to record a minor for 104D.");
    await referee.waitForTimeout(800);
    await expectPadAbove(referee, (await bar(referee).boundingBox())!.y, "the bar");
    for (const count of [0, 1, 2]) {
      const button = referee.getByRole("button", { name: `Damaging the field ${count} of 3` });
      await expect(button).toBeEnabled();
      await button.click();
      if (count < 2) await expect(referee.getByRole("button", { name: `Damaging the field ${count + 1} of 3` })).toBeVisible();
    }
    await expect(bar(referee)).toContainText("3rd Damaging the field for 104D. Make it a major?");
    await referee.waitForTimeout(800);
    await referee.screenshot({ path: testInfo.outputPath("referee-768-last-team-question.png") });
    await expectPadAbove(referee, (await bar(referee).boundingBox())!.y, "the question bar");
    await bar(referee).getByRole("button", { name: "Undo" }).click();
    await expect(bar(referee)).toHaveText("Tap a type to record a minor for 104D.");
    // 104D keeps only its note for the field TV test below.
    await deleteEntries(request, "104D", "Damaging the field");
    await expect(referee.getByRole("button", { name: "Damaging the field 0 of 3" })).toBeVisible({ timeout: 10_000 });
    await referee.setViewportSize({ width: 1024, height: 768 });
  });

  test("a save that fails offline says so in the bar, and Retry sends it", async () => {
    await referee.route("**/api/violations", (route) => (route.request().method() === "POST" ? route.abort() : route.continue()));
    await teamRow(referee, "101A").click();
    await referee.getByRole("button", { name: "Pinning 0 of 2" }).click();
    await expect(bar(referee)).toContainText("Not saved: Pinning for 101A (no connection).");
    // An error does not look like a success.
    const errorColour = await bar(referee).evaluate((element) => getComputedStyle(element).backgroundColor);
    expect(majorBarColour).not.toBe("");
    expect(errorColour).not.toBe(majorBarColour);
    await expect(referee.getByRole("button", { name: "Pinning 0 of 2" })).toBeVisible();
    // On a 768px portrait tablet the error's Retry stays inside the bar.
    await referee.setViewportSize({ width: 768, height: 1024 });
    await expect(bar(referee)).toContainText("Not saved: Pinning for 101A (no connection).");
    await expectButtonsInsideBar(referee, ["Retry"]);
    await referee.setViewportSize({ width: 1024, height: 768 });
    await referee.unroute("**/api/violations");
    await bar(referee).getByRole("button", { name: "Retry" }).click();
    await expect(bar(referee)).toContainText("Recorded Pinning for 101A.");
    await expect(bar(referee)).not.toContainText("Not saved");
    await expect(referee.getByRole("button", { name: "Pinning 1 of 2" })).toBeVisible();
  });

  test("on a 1024px tablet a form's Save stays above the bar and the question, and a long type label keeps the bar thin", async ({ request }) => {
    await teamRow(referee, "102B").click();
    // The last test's confirmation expires first.
    await expect(bar(referee)).toHaveText("Tap a type to record a minor for 102B.", { timeout: 10_000 });
    const save = referee.getByRole("button", { name: "Save", exact: true });
    await referee.getByRole("button", { name: "Yellow card…" }).click();
    await expect(save).toBeVisible();
    await referee.waitForTimeout(600);
    let saveBox = (await save.boundingBox())!;
    expect(saveBox.y + saveBox.height, "Save vs the bar").toBeLessThanOrEqual((await bar(referee).boundingBox())!.y);
    await referee.getByRole("button", { name: "Cancel", exact: true }).click();
    await expect(save).toHaveCount(0);

    // With the question open as well.
    for (const count of [0, 1, 2]) {
      const button = referee.getByRole("button", { name: `Field element held past the line ${count} of 3` });
      await expect(button).toBeEnabled();
      await button.click();
      if (count < 2) await expect(referee.getByRole("button", { name: `Field element held past the line ${count + 1} of 3` })).toBeVisible();
    }
    await expect(bar(referee)).toContainText("3rd Field element held past the line for 102B. Make it a major?");
    await referee.getByRole("button", { name: "Yellow card…" }).click();
    await expect(save).toBeVisible();
    await referee.waitForTimeout(600);
    saveBox = (await save.boundingBox())!;
    expect(saveBox.y + saveBox.height, "Save vs the question bar").toBeLessThanOrEqual((await bar(referee).boundingBox())!.y);
    await referee.getByRole("button", { name: "Cancel", exact: true }).click();
    await bar(referee).getByRole("button", { name: "Undo" }).click();
    await expect(bar(referee)).toHaveText("Tap a type to record a minor for 102B.");
    await deleteEntries(request, "102B", "Field element held past the line");
    await expect(referee.getByRole("button", { name: "Field element held past the line 0 of 3" })).toBeVisible({ timeout: 10_000 });

    // A 40-character label: the bar's message stays on one thin line.
    const label = "Robot leaving the field during the match";
    expect(label).toHaveLength(40);
    await call(request, "post", "/api/violation-types", { label });
    // The workspace reads its types once: open the view again to see the new one.
    await referee.getByRole("button", { name: "← Matches" }).click();
    await openMatchView(referee);
    await teamRow(referee, "102B").click();
    const long = referee.getByRole("button", { name: `${label} 0 of 3` });
    await expect(long).toBeVisible({ timeout: 10_000 });
    await long.click();
    await expect(bar(referee)).toContainText(`Recorded ${label} for 102B.`);
    expect((await bar(referee).boundingBox())!.height).toBeLessThanOrEqual(64);
    await bar(referee).getByRole("button", { name: "Undo" }).click();
    await expect(bar(referee)).toHaveText("Tap a type to record a minor for 102B.");
    // The next test carries on with 101A.
    await teamRow(referee, "101A").click();
    await expect(referee.getByRole("heading", { name: "101A Violation Team 101A" })).toBeVisible();
  });

  test("the scorer tablet sees the match read-only, with a kept minor in the warning style", async ({}, testInfo) => {
    // The referee keeps 101A's third Crossing the line as a minor.
    await referee.getByRole("button", { name: "Crossing the line 1 of 3" }).click();
    await expect(referee.getByRole("button", { name: "Crossing the line 2 of 3" })).toBeVisible();
    await referee.getByRole("button", { name: "Crossing the line 2 of 3" }).click();
    await expect(bar(referee)).toContainText("3rd Crossing the line for 101A. Make it a major?");
    // Leaving with the question open asks again, in a modal that blocks the page behind it.
    await referee.getByRole("button", { name: "← Matches" }).click();
    const leave = referee.getByRole("alertdialog");
    await expect(leave).toHaveText(/Crossing the line for 101A is at 3\/3\. Make it a major\?/);
    const behind = async (target: Locator) => {
      const box = (await target.boundingBox())!;
      return referee.evaluate(
        ([x, y]) => {
          const hit = document.elementFromPoint(x, y);
          return hit?.closest("dialog") ? "dialog" : hit?.outerHTML.slice(0, 80) ?? "nothing";
        },
        [box.x + box.width / 2, box.y + box.height / 2]
      );
    };
    expect(await behind(referee.getByRole("button", { name: "Crossing the line 3 of 3" }))).toBe("dialog");
    expect(await behind(referee.getByTestId("scorer-field-button"))).toBe("dialog");
    await expect(referee.getByRole("button", { name: "Crossing the line 3 of 3" }).click({ trial: true, timeout: 1000 })).rejects.toThrow();
    await leave.getByRole("button", { name: "Stay" }).click();
    await expect(leave).toHaveCount(0);
    await expect(referee.getByRole("heading", { name: "Q1 · Field 1" })).toBeVisible();
    await referee.getByRole("button", { name: "← Matches" }).click();
    await leave.getByRole("button", { name: "Keep as minor" }).click();
    await expect(referee.getByTestId("match-row-Q1")).toBeVisible();

    await openMatchView(scorer);
    // A scorer only reads: there is no bar.
    await expect(teamRow(scorer, "101A")).toBeVisible();
    await expect(scorer.locator(".violations-bar")).toHaveCount(0);
    const chip = teamRow(scorer, "101A").locator(".violations-chip--warn");
    await expect(chip).toHaveText("⚠ Crossing the line 3/3", { timeout: 10_000 });
    await teamRow(scorer, "101A").click();
    await expect(scorer.getByRole("heading", { name: "History" })).toBeVisible();
    await expect(scorer.getByTestId("violation-type-button")).toHaveCount(0);
    // Where the pad would be, a summary of the team's current counts.
    const counts = scorer.getByRole("group", { name: "Current counts" });
    await expect(counts).toContainText("Crossing the line 3/3");
    await expect(counts).toContainText("Pinning 1/2");
    await scorer.screenshot({ path: testInfo.outputPath("scorer-1024.png") });
    await expect(scorer.getByRole("button", { name: "Major…" })).toHaveCount(0);
  });

  test("the match list keeps each team's number and marker apart from the next team's", async () => {
    const row = referee.getByTestId("match-row-Q1");
    await expect(row).toBeVisible();
    await expect(row.locator(".match-row__team").first().locator(".violation-marker")).toBeVisible();
    // One box per team (number plus its marker), left to right on each line: no two may touch.
    const boxes = await row.locator(".match-row__team").evaluateAll((teams) =>
      teams.map((team) => {
        const r = team.getBoundingClientRect();
        return { left: r.left, right: r.right, top: r.top };
      })
    );
    expect(boxes.length).toBe(4);
    for (let i = 1; i < boxes.length; i++) {
      if (Math.abs(boxes[i].top - boxes[i - 1].top) > 4) continue;
      expect(boxes[i].left - boxes[i - 1].right).toBeGreaterThanOrEqual(8);
    }
  });

  test("another device's entry reaches the selected team's panel live: the scorer's counts and the referee's pad", async ({ request }) => {
    await teamRow(scorer, "103C").click();
    const counts = scorer.getByRole("group", { name: "Current counts" });
    await expect(counts).toContainText("Major: Crossing the line");
    await expect(counts).not.toContainText("Crossing the line 1/3");
    await openMatchView(referee);
    await teamRow(referee, "103C").click();
    await referee.getByRole("button", { name: "Crossing the line 0 of 3" }).click();
    await expect(bar(referee)).toContainText("Recorded Crossing the line for 103C.");
    await expect(counts).toContainText("Crossing the line 1/3", { timeout: 10_000 });

    // A minor the referee's tablet did not write (the admin, through the API) reaches its pad.
    const types = (await call(request, "get", "/api/violation-types")) as { id: number; label: string }[];
    const crossing = types.find((type) => type.label === "Crossing the line")!.id;
    await call(request, "post", "/api/violations", { team_id: teams["103C"], level: "minor", type_id: crossing, match_id: match });
    await expect(referee.getByRole("button", { name: "Crossing the line 2 of 3" })).toBeVisible({ timeout: 10_000 });
    await expect(counts).toContainText("Crossing the line 2/3", { timeout: 10_000 });
    await referee.getByRole("button", { name: "← Matches" }).click();
    await scorer.getByRole("button", { name: "← Matches" }).click();
  });

  test("the referee reads the team's inspection comment from the panel", async () => {
    await openMatchView(referee);
    await teamRow(referee, "101A").click();
    // The kept minor stays in the warning style, and the question is not asked again.
    await expect(referee.getByRole("button", { name: "Crossing the line 3 of 3" })).toHaveClass(/violations-type--warn/);
    await expect(bar(referee)).not.toContainText("Make it a major?");
    await referee.getByRole("button", { name: "Inspection: Partial ›" }).click();
    await expect(referee.getByText("Left wheel is loose")).toBeVisible();
    await expect(referee.getByText("Robot fits inside the sizing box")).toBeVisible();
    await referee.getByRole("button", { name: "← 101A" }).click();
    await expect(referee.getByRole("button", { name: "Crossing the line 3 of 3" })).toBeVisible();
  });

  test("Teams… opens a team's panel outside any match, its bar on top of an open match view's", async () => {
    await referee.reload();
    await openMatchView(referee);
    await expect(bar(referee)).toBeVisible();
    await referee.getByRole("button", { name: "Settings" }).click();
    await referee.getByRole("button", { name: "Teams…" }).click();
    const teamsList = referee.getByRole("dialog", { name: "Teams…" });
    await teamsList.getByRole("searchbox").fill("102");
    await teamsList.getByRole("button", { name: /102B/ }).click();
    await teamsList.getByRole("button", { name: "Crossing the line 0 of 3" }).click();
    const teamsBar = teamsList.locator(".violations-bar");
    await expect(teamsBar).toContainText("Recorded Crossing the line for 102B.");
    const undo = teamsBar.getByRole("button", { name: "Undo" });
    const undoBox = (await undo.boundingBox())!;
    const topmost = await referee.evaluate(
      ({ x, y }) => {
        const hit = document.elementFromPoint(x, y);
        return hit?.closest(".teams-violations") ? hit.textContent : hit?.outerHTML.slice(0, 80) ?? "nothing";
      },
      { x: undoBox.x + undoBox.width / 2, y: undoBox.y + undoBox.height / 2 }
    );
    expect(topmost).toBe("Undo");
    await undo.click();
    await expect(teamsBar).toHaveText("Tap a type to record a minor for 102B.");
    await expect(teamsList.getByRole("button", { name: "Crossing the line 0 of 3" })).toBeVisible();
    await teamsList.getByRole("searchbox").fill("104");
    await expect(teamsList.getByRole("button", { name: /103C/ })).toHaveCount(0);
    await teamsList.getByRole("button", { name: /104D/ }).click();
    await expect(referee.getByRole("heading", { name: "104D Violation Team 104D" })).toBeVisible();
    await referee.getByRole("button", { name: "Note", exact: true }).click();
    await referee.getByRole("textbox", { name: "Note" }).fill("Arm loose last match");
    await referee.getByRole("button", { name: "Save", exact: true }).click();
    // A first note reaches the history at once (the panel's note line is decided when the team is selected).
    await expect(referee.getByRole("list", { name: "History" }).getByRole("button", { name: /Note · Arm loose last match/ })).toBeVisible();
    await teamsList.getByRole("button", { name: "← Back" }).click();
    await expect(teamsList).toHaveCount(0);
    // The match view underneath is back as it was.
    await expect(referee.getByRole("heading", { name: "Q1 · Field 1" })).toBeVisible();
    await expect(bar(referee)).toBeVisible();
    await referee.getByRole("button", { name: "← Matches" }).click();
    await expect(referee.getByTestId("match-row-Q1")).toBeVisible();
  });

  test("a field change with Teams… open over a match view's question closes Teams… and asks that question where it can be answered", async () => {
    await openMatchView(referee);
    await teamRow(referee, "103C").click();
    await referee.getByRole("button", { name: "Crossing the line 2 of 3" }).click();
    await expect(bar(referee)).toContainText("3rd Crossing the line for 103C. Make it a major?");
    await referee.getByRole("button", { name: "Settings" }).click();
    await referee.getByRole("button", { name: "Teams…" }).click();
    const teamsList = referee.getByRole("dialog", { name: "Teams…" });
    await expect(teamsList).toBeVisible();
    await referee.getByTestId("scorer-field-button").click();
    await expect(teamsList).toHaveCount(0);
    const leave = referee.locator("dialog.violations-leave");
    await expect(leave).toBeVisible();
    const keep = leave.getByRole("button", { name: "Keep as minor" });
    const box = (await keep.boundingBox())!;
    const topmost = await referee.evaluate(
      ({ x, y }) => document.elementFromPoint(x, y)?.textContent ?? null,
      { x: box.x + box.width / 2, y: box.y + box.height / 2 }
    );
    expect(topmost).toBe("Keep as minor");
    await keep.click();
    // The field change goes ahead once the question is answered.
    const question = referee.getByTestId("field-question");
    await expect(question).toBeVisible();
    await question.getByRole("button", { name: "Field 1", exact: true }).click();
    await expect(referee.getByTestId("scorer-field-button")).toHaveText("Field 1 ▾");
    await expect(referee.getByTestId("match-row-Q1")).toBeVisible();
  });

  test("a check teams marker opens the view with that team selected, and back returns to check teams", async ({}, testInfo) => {
    await referee.getByTestId("match-row-Q1").click();
    await expect(referee.getByRole("button", { name: "Teams are correct → Score" })).toBeVisible();
    await referee.waitForTimeout(500);
    await referee.screenshot({ path: testInfo.outputPath("check-teams-1024.png") });
    // At 1024x768 each team name has room: one or two lines, never one word per line.
    const lineCounts = await referee.locator(".check-teams__name-text").evaluateAll((all) =>
      all.map((element) => {
        const range = document.createRange();
        range.selectNodeContents(element);
        return { text: element.textContent, lines: new Set([...range.getClientRects()].map((rect) => Math.round(rect.top))).size };
      })
    );
    expect(lineCounts.length).toBe(4);
    for (const name of lineCounts) expect(name.lines, `${name.text} lines at 1024`).toBeLessThanOrEqual(2);
    // The marker button draws the one outline; the pill inside it has none of its own.
    const markerBorders = await referee.locator(".check-teams__marker .violation-marker").evaluateAll((all) =>
      all.map((element) => getComputedStyle(element).borderTopWidth)
    );
    expect(markerBorders.length).toBeGreaterThan(0);
    for (const width of markerBorders) expect(width).toBe("0px");
    // On a 768px tablet no team name breaks inside a word.
    await referee.setViewportSize({ width: 768, height: 1024 });
    await referee.waitForTimeout(500);
    await referee.screenshot({ path: testInfo.outputPath("check-teams-768.png") });
    const names = await referee.locator(".check-teams__name-text").evaluateAll((all) =>
      all.map((element) => {
        const text = element.textContent ?? "";
        const words = text.trim().split(/\s+/);
        const range = document.createRange();
        range.selectNodeContents(element);
        const lines = new Set([...range.getClientRects()].map((rect) => Math.round(rect.top))).size;
        // Each word on its own: a word split across two lines has two line tops.
        const node = element.firstChild!;
        let at = 0;
        const splitWords = words.filter((word) => {
          const start = text.indexOf(word, at);
          at = start + word.length;
          range.setStart(node, start);
          range.setEnd(node, start + word.length);
          return new Set([...range.getClientRects()].map((rect) => Math.round(rect.top))).size > 1;
        });
        return { text, words: words.length, lines, splitWords };
      })
    );
    expect(names.length).toBe(4);
    for (const name of names) {
      expect(name.lines, `${name.text} lines`).toBeLessThanOrEqual(name.words);
      expect(name.splitWords, `${name.text} split words`).toEqual([]);
    }
    await referee.setViewportSize({ width: 1024, height: 768 });
    await referee.getByRole("group", { name: "101A Violation Team 101A" }).getByRole("button", { name: /^Violations/ }).click();
    await expect(referee.getByRole("heading", { name: "101A Violation Team 101A", level: 2 })).toBeVisible();
    await expect(teamRow(referee, "101A")).toHaveAttribute("aria-pressed", "true");
    await referee.getByRole("button", { name: "← Check teams" }).click();
    await expect(referee.getByRole("button", { name: "Teams are correct → Score" })).toBeVisible();
    await referee.getByRole("button", { name: "← Matches" }).click();
    await expect(referee.getByTestId("match-row-Q1")).toBeVisible();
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

  /** The share of the marker's pixels that are not the band's colour, read from a screenshot of its box. */
  async function markerContrast(page: Page, marker: string, band: string): Promise<number> {
    const dot = page.locator(marker);
    const png = (await dot.screenshot()).toString("base64");
    const bandColour = await page.locator(band).evaluate((element) => getComputedStyle(element).backgroundColor);
    return page.evaluate(
      async ({ png, bandColour }) => {
        const [r, g, b] = bandColour.match(/\d+/g)!.map(Number);
        const image = new Image();
        image.src = `data:image/png;base64,${png}`;
        await image.decode();
        const canvas = document.createElement("canvas");
        canvas.width = image.width;
        canvas.height = image.height;
        const context = canvas.getContext("2d")!;
        context.drawImage(image, 0, 0);
        const data = context.getImageData(0, 0, image.width, image.height).data;
        let other = 0;
        for (let i = 0; i < data.length; i += 4) {
          const distance = Math.abs(data[i] - r) + Math.abs(data[i + 1] - g) + Math.abs(data[i + 2] - b);
          if (distance > 60) other += 1;
        }
        return other / (data.length / 4);
      },
      { png, bandColour }
    );
  }

  test("the field TV's marker is visible on its band; a yellow card shows the card, never on the audience TV", async ({ request, browser }, testInfo) => {
    fieldTv = await pairTv(browser, request, "Field TV", "field");
    audienceTv = await pairTv(browser, request, "Audience TV", "audience");
    await expect(fieldTv.getByTestId(`band-number-${teams["103C"]}`)).toBeVisible({ timeout: 15_000 });
    // The earlier tests left 103C with two majors (a dot, no card) and 104D with only a note.
    const marked = fieldTv.getByTestId(`band-violation-${teams["103C"]}`);
    await expect(marked.getByRole("img", { name: /violations?$/ })).toBeVisible({ timeout: 15_000 });
    await expect(fieldTv.getByRole("img", { name: "Yellow card" })).toHaveCount(0);
    await expect(fieldTv.getByTestId(`band-violation-${teams["104D"]}`)).toHaveCount(0);

    const dotSelector = `[data-testid=band-violation-${teams["103C"]}] .violation-marker__dot`;
    await fieldTv.screenshot({ path: testInfo.outputPath("field-tv-marker.png") });
    const fill = await fieldTv.locator(dotSelector).evaluate((element) => getComputedStyle(element).backgroundColor);
    expect(fill).not.toBe("rgba(0, 0, 0, 0)");
    expect(fill).not.toBe("transparent");
    expect(await markerContrast(fieldTv, dotSelector, "[data-testid=band-blue]")).toBeGreaterThan(0.3);

    await call(request, "post", "/api/violations", { team_id: teams["101A"], level: "yellow_card", match_id: match });
    const card = fieldTv.getByTestId(`band-violation-${teams["101A"]}`);
    await expect(card.getByRole("img", { name: "Yellow card" })).toBeVisible({ timeout: 15_000 });
    await expect(fieldTv.getByRole("img", { name: "Yellow card" })).toHaveCount(1);
    expect(await markerContrast(fieldTv, `[data-testid=band-violation-${teams["101A"]}] .violation-marker__card`, "[data-testid=band-red]")).toBeGreaterThan(0.3);
    await expect(fieldTv.getByTestId(`band-violation-${teams["104D"]}`)).toHaveCount(0);

    // Once the match is running, the field TV's In Match view keeps the marker; the audience's does not have one.
    await call(request, "post", `/api/matches/${match}/start`, {});
    await expect(fieldTv.getByTestId("clock")).toBeVisible({ timeout: 15_000 });
    await expect(fieldTv.getByTestId(`band-violation-${teams["101A"]}`).getByRole("img", { name: "Yellow card" })).toBeVisible();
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

  /** Opens an entry row's "⋯" menu and picks Edit or Delete. */
  async function rowAction(page: Page, row: Locator, item: "Edit" | "Delete") {
    await row.getByRole("button", { name: /^Actions for / }).click();
    await page.getByRole("menu").getByRole("menuitem", { name: item }).click();
  }

  test("the admin's Violations page: tabs, a Match column, ⋯ then Delete, and recording from the Teams tab", async ({ browser }) => {
    const admin = await adminPage(browser);
    await admin.getByRole("link", { name: "Violations", exact: true }).click();
    await expect(admin).toHaveURL(/\/violations$/);
    await expect(admin.getByRole("tablist").getByRole("tab")).toHaveText(["Entries", "Teams", "Types"]);
    const entries = admin.getByRole("table", { name: "Entries" });
    await expect(entries.getByRole("columnheader", { name: "Match" })).toBeVisible();
    const majorRow = entries.getByRole("row").filter({ hasText: "Major" }).filter({ hasText: "103C" }).filter({ hasText: "Crossing the line" });
    await expect(majorRow).toHaveCount(1);
    await expect(majorRow.getByRole("cell", { name: "Q1", exact: true })).toBeVisible();
    // One "⋯" per row; no inline Delete buttons.
    await expect(entries.getByRole("button", { name: "Delete" })).toHaveCount(0);

    await rowAction(admin, majorRow, "Edit");
    const editRow = entries.getByRole("row").filter({ has: admin.getByLabel("Note") });
    await expect(editRow.getByRole("cell", { name: "103C", exact: true })).toBeVisible();
    await editRow.getByLabel("Note").fill("Pushed twice");
    await editRow.getByRole("button", { name: "Save", exact: true }).click();
    await expect(entries.getByRole("row").filter({ hasText: "Pushed twice" })).toHaveCount(1);

    // The referee tablet shows 102B's Holding count; deleting that minor here updates it live.
    await referee.reload();
    await openMatchView(referee);
    await expect(referee.getByText("Holding 1/3")).toBeVisible();
    const holdingRow = entries.getByRole("row").filter({ hasText: "Holding" }).filter({ hasText: "102B" });
    await expect(holdingRow).toHaveCount(1);
    await rowAction(admin, holdingRow, "Delete");
    await admin.getByRole("alertdialog").getByRole("button", { name: "Yes, delete" }).click();
    await expect(holdingRow).toHaveCount(0);
    await expect(referee.getByText("Holding 1/3")).toHaveCount(0, { timeout: 10_000 });
    await referee.getByRole("button", { name: "← Matches" }).click();

    // The Match filter asks the server for Q1's entries; the Level filter narrows them.
    await admin.getByRole("combobox", { name: /^Match/ }).selectOption({ label: "Q1" });
    await expect(entries.getByRole("row").filter({ hasText: "Pushed twice" })).toHaveCount(1);
    await admin.getByRole("combobox", { name: /^Level/ }).selectOption("yellow_card");
    await expect(entries.getByRole("row")).toHaveCount(2);
    await admin.getByRole("combobox", { name: /^Level/ }).selectOption("");
    await admin.getByRole("combobox", { name: /^Match/ }).selectOption("");

    // Types: archive a type.
    await admin.getByRole("tab", { name: "Types" }).click();
    const typesTable = admin.getByRole("table", { name: "Violation types" });
    await typesTable.getByRole("row").filter({ hasText: "Holding" }).getByRole("button", { name: "Archive" }).click();
    await expect(admin.getByRole("table", { name: "Archived types" }).getByText("Holding")).toBeVisible();

    // Teams: the referee's team note can be corrected, then deleted.
    await admin.getByRole("tab", { name: "Teams" }).click();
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

    // A team in the Teams tab opens its panel in a dialog: the admin records outside a match.
    await admin.getByRole("table", { name: "Team totals" }).getByRole("button", { name: "104D", exact: true }).click();
    const dialog = admin.getByRole("alertdialog");
    await expect(dialog.getByRole("heading", { name: "104D Violation Team 104D", level: 2 })).toBeVisible();
    await dialog.getByRole("button", { name: /^Crossing the line 0 of 3$/ }).click();
    await expect(dialog.locator(".violations-bar")).toContainText("Recorded Crossing the line for 104D.");
    // The bar sits at the dialog's bottom edge, inside it.
    const [dialogBox, barBox] = [await dialog.boundingBox(), await dialog.locator(".violations-bar").boundingBox()];
    expect(Math.abs(dialogBox!.y + dialogBox!.height - (barBox!.y + barBox!.height))).toBeLessThanOrEqual(2);
    await dialog.getByRole("button", { name: "Close", exact: true }).click();
    await expect(dialog).toHaveCount(0);
    await admin.getByRole("tab", { name: "Entries" }).click();
    const outside = entries.getByRole("row").filter({ hasText: "104D" }).filter({ hasText: "Crossing the line" });
    await expect(outside).toHaveCount(1);
    await expect(outside).toContainText("Admin");
  });

  test("the scoring page's Violations button opens the workspace with record rights, and Esc steps back", async ({ browser }) => {
    const admin = await adminPage(browser);
    await admin.goto(`${server.baseUrl}/sessions/${session}/matches/${match}/score`);
    await admin.getByRole("button", { name: "Violations", exact: true }).click();
    const dialog = admin.getByRole("alertdialog");
    await expect(dialog.getByRole("heading", { name: "Q1 · Field 1" })).toBeVisible();
    await expect(dialog.getByRole("heading", { name: "Red", exact: true })).toBeVisible();
    await dialog.getByRole("button", { name: /^103C Violation Team 103C/ }).click();
    await expect(dialog.getByRole("heading", { name: "103C Violation Team 103C", level: 2 })).toBeVisible();
    await expect(dialog.getByTestId("violation-type-button").first()).toBeVisible();

    // Esc: the open form first, then the inspection view, then the dialog.
    await dialog.getByRole("button", { name: "Note", exact: true }).click();
    await expect(dialog.getByRole("textbox", { name: "Note" })).toBeFocused();
    await admin.keyboard.press("Escape");
    await expect(dialog.getByRole("textbox", { name: "Note" })).toHaveCount(0);
    await expect(dialog).toBeVisible();

    await dialog.getByRole("button", { name: /^101A Violation Team 101A/ }).click();
    await dialog.getByRole("button", { name: "Inspection: Partial ›" }).click();
    await expect(dialog.getByText("Left wheel is loose")).toBeVisible();
    await admin.keyboard.press("Escape");
    await expect(dialog.getByText("Left wheel is loose")).toHaveCount(0);
    await expect(dialog.getByTestId("violation-type-button").first()).toBeVisible();

    // Two step-back Escapes in a row, with no click between: each leaves focus on the panel heading.
    await dialog.getByRole("button", { name: /^104D Violation Team 104D/ }).click();
    const heading104 = dialog.getByRole("heading", { name: "104D Violation Team 104D", level: 2 });
    await dialog.getByRole("list", { name: "History" }).getByRole("button").first().click();
    await dialog.getByRole("button", { name: "Edit", exact: true }).click();
    await expect(dialog.getByRole("combobox", { name: "Level" })).toBeVisible();
    await admin.keyboard.press("Escape");
    await expect(dialog.getByRole("combobox", { name: "Level" })).toHaveCount(0);
    await expect(heading104).toBeFocused();
    await admin.keyboard.press("Escape");
    await expect(dialog.getByRole("button", { name: "Edit", exact: true })).toHaveCount(0);
    await expect(heading104).toBeFocused();
    await expect(dialog).toBeVisible();

    await admin.keyboard.press("Escape");
    await expect(dialog).toHaveCount(0);

    // An open question, Major… then two Escapes: the leave question shows on top and takes the tap.
    await admin.getByRole("button", { name: "Violations", exact: true }).click();
    await dialog.getByRole("button", { name: /^102B Violation Team 102B/ }).click();
    await dialog.getByRole("button", { name: /^Pinning 0 of 2$/ }).click();
    await expect(dialog.getByRole("button", { name: /^Pinning 1 of 2$/ })).toBeEnabled();
    await dialog.getByRole("button", { name: /^Pinning 1 of 2$/ }).click();
    const dialogBar = dialog.locator(".violations-bar");
    await expect(dialogBar).toContainText("Make it a major?");
    await dialog.getByRole("button", { name: "Major…" }).click();
    await expect(dialog.getByText("Tap the type for a major")).toBeVisible();
    await admin.keyboard.press("Escape");
    await expect(dialog.getByRole("button", { name: "Major…" })).toBeVisible();
    await admin.keyboard.press("Escape");
    const leave = admin.locator("dialog.violations-leave");
    await expect(leave).toContainText("Pinning for 102B is at 2/2. Make it a major?");
    const keep = leave.getByRole("button", { name: "Keep as minor" });
    const box = (await keep.boundingBox())!;
    const topmost = await admin.evaluate(
      ({ x, y }) => document.elementFromPoint(x, y)?.textContent ?? null,
      { x: box.x + box.width / 2, y: box.y + box.height / 2 }
    );
    expect(topmost).toBe("Keep as minor");
    await keep.click();
    await expect(dialog).toHaveCount(0);
  });

  test("after a real submit the next screen offers Violations for Q1, which opens Q1's view", async ({ request }) => {
    await call(request, "post", `/api/matches/${match}/end`, {});
    await scorer.reload();
    await scorer.getByTestId("match-row-Q1").click();
    await scorer.getByRole("button", { name: "Teams are correct → Score" }).click();
    await scorer.getByRole("button", { name: "Review with teams →" }).click();
    await scorer.getByRole("button", { name: "Teams agree: Submit" }).click();
    // Nobody scored: submit both sides with zero points.
    await scorer.getByRole("alertdialog", { name: "Missing scores" }).getByRole("button", { name: "Save with zero points and submit" }).click();
    await expect(scorer.getByText("Submitted ✓ Q1")).toBeVisible({ timeout: 10_000 });
    // No next match on Field 1: after its jump the saved screen gives way to the list.
    await expect(scorer.getByText("Submitted ✓ Q1")).toHaveCount(0, { timeout: 10_000 });
    await expect(scorer.getByTestId("match-row-Q1")).toBeVisible();
    const link = scorer.getByRole("button", { name: "Violations for Q1" });
    await expect(link).toBeVisible();
    await link.click();
    await expect(scorer.getByRole("heading", { name: "Q1 · Field 1" })).toBeVisible();
    await expect(teamRow(scorer, "103C")).toBeVisible();
    await expect(scorer.getByRole("button", { name: "← Matches" })).toBeVisible();
  });

  test("teams sit in column slots, so a 1-on-1 match lines up under a 2-on-2 one", async ({ request }) => {
    // Last, because a second match changes what the earlier tests' next-match screens show.
    const q1 = (await call(request, "get", `/api/matches/${match}`)) as { field_id: number };
    await call(request, "post", "/api/matches", {
      session_id: session,
      round_type: "qualification",
      match_number: 2,
      field_id: q1.field_id,
      alliances: [
        { station: "red", team_ids: [teams["102B"]] },
        { station: "blue", team_ids: [teams["104D"]] },
      ],
    });
    await referee.reload();
    await expect(referee.getByTestId("match-row-Q2")).toBeVisible();
    const lefts = (label: string) =>
      referee.getByTestId(`match-row-${label}`).locator(".match-row__team").evaluateAll((all) => all.map((team) => Math.round(team.getBoundingClientRect().left)));
    const two = await lefts("Q1");
    const one = await lefts("Q2");
    expect(two).toHaveLength(4);
    expect(one).toHaveLength(2);
    // Q2's red team in Q1's first red slot, its blue team in Q1's first blue slot.
    expect(Math.abs(one[0] - two[0])).toBeLessThanOrEqual(1);
    expect(Math.abs(one[1] - two[2])).toBeLessThanOrEqual(1);
  });

  test("the pad keeps one fixed order: the same in a second match after entries that would have reordered it by use", async ({ request }) => {
    const byId = ((await call(request, "get", "/api/violation-types")) as { id: number; label: string }[]).sort((a, b) => a.id - b.id).map((type) => type.label);
    await openMatchView(referee);
    await teamRow(referee, "102B").click();
    await expect(referee.getByTestId("violation-type-button").first()).toBeVisible();
    const first = await padLabels(referee);
    expect(first).toEqual(byId);
    // Two minors for a type nobody has used yet: by use it would move ahead of the unused ones.
    for (const count of [0, 1]) {
      const button = referee.getByRole("button", { name: `Entanglement with another robot ${count} of 3` });
      await expect(button).toBeEnabled();
      await button.click();
      await expect(referee.getByRole("button", { name: `Entanglement with another robot ${count + 1} of 3` })).toBeVisible();
    }
    expect(await padLabels(referee)).toEqual(first);
    await referee.getByRole("button", { name: "← Matches" }).click();
    await referee.getByTestId("match-row-Q2").locator("..").getByRole("button", { name: /^Violations/ }).click();
    await expect(referee.getByRole("heading", { name: "Q2 · Field 1" })).toBeVisible();
    await teamRow(referee, "102B").click();
    await expect(referee.getByRole("button", { name: "Entanglement with another robot 2 of 3" })).toBeVisible();
    expect(await padLabels(referee)).toEqual(first);
    await referee.getByRole("button", { name: "← Matches" }).click();
  });
});
