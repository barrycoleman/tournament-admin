import fs from "node:fs";
import { test, expect, type APIRequestContext, type Page } from "@playwright/test";
import { buildCooperativeGamePluginZip, buildSampleCooperativePluginZip } from "./fixtures/buildPluginZip";
import { startIsolatedServer, type IsolatedServer } from "./fixtures/isolatedServer";

const PASSWORD = "inspection-setup-e2e-pw";
const ALL_KEYS = ["size", "weight", "edges", "parts", "number", "start"];

interface Settings {
  mode: string;
  game_items: { key: string; text: string }[] | null;
  items: { key: string; text: string }[];
}

/** Event Setup's Inspection section (robot inspections spec): the shipped sample game's checklist. */
test.describe.serial("inspection setup", () => {
  test.describe.configure({ timeout: 120_000 });

  let server: IsolatedServer;
  let token = "";
  let session = 0;
  let team = 0;
  const api = (route: string) => `${server.apiUrl}${route}`;

  async function call(request: APIRequestContext, method: "get" | "post" | "put", route: string, data?: unknown) {
    const response = await request[method](api(route), { headers: { Authorization: `Bearer ${token}` }, data });
    const text = await response.text();
    expect(response.ok(), `${method.toUpperCase()} ${route}: ${text}`).toBeTruthy();
    return text ? JSON.parse(text) : null;
  }
  const settingsOf = (request: APIRequestContext) => call(request, "get", "/api/event/inspection") as Promise<Settings>;

  async function openSetup(page: Page) {
    await page.goto(`${server.baseUrl}/events/setup`);
    await page.getByLabel("Role").fill("admin");
    await page.getByLabel("Password").fill(PASSWORD);
    await page.getByRole("button", { name: "Log in" }).click();
    await expect(page.getByRole("heading", { name: "Robot inspection", level: 2 })).toBeVisible({ timeout: 20_000 });
  }

  test.beforeAll(async ({ request }) => {
    server = await startIsolatedServer({ backendPort: 8263, frontendPort: 5324, devicePort: 5325 });
    expect((await request.post(api("/api/event"), { data: { name: "Inspection Setup League", password: PASSWORD } })).status()).toBe(201);
    token = (await (await request.post(api("/api/auth/login"), { data: { role: "admin", password: PASSWORD } })).json()).access_token;
    const uploaded = await request.post(api("/api/plugins/games"), {
      headers: { Authorization: `Bearer ${token}` },
      multipart: { file: { name: "plugin.zip", mimeType: "application/zip", buffer: fs.readFileSync(await buildSampleCooperativePluginZip()) } },
    });
    expect(uploaded.status()).toBe(201);
    await call(request, "post", "/api/event/game-plugin", { name: "sample_cooperative" });
    session = (await call(request, "post", "/api/sessions", { label: "Saturday" })).id;
    await call(request, "post", "/api/event/active-session", { session_id: session });
    team = (await call(request, "post", "/api/teams", { number: "71A", name: "Arrow" })).id;
    await call(request, "post", `/api/sessions/${session}/participants`, { team_id: team, checked_in: true });
    await call(request, "put", `/api/sessions/${session}/inspections/${team}`, { action: "complete", checked_keys: ALL_KEYS, notes: "" });
  });

  test.afterAll(() => server?.stop());

  test("the organiser customises the game's checklist, and an inspection keeps its status", async ({ page, request }) => {
    const before = await settingsOf(request);
    expect(before.mode).toBe("game");
    await openSetup(page);
    await page.getByRole("radio", { name: "Customise" }).click();
    await expect(page.getByRole("radio", { name: "Customise" })).toBeChecked();
    await expect(page.getByRole("textbox", { name: "Item 1" })).toHaveValue(before.items[0].text, { timeout: 10_000 });

    await page.getByRole("textbox", { name: "Item 1" }).fill("Fits the sizing box with the arm folded");
    await page.getByRole("button", { name: "Add item" }).click();
    await page.getByRole("textbox", { name: `Item ${before.items.length + 1}` }).fill("Team number plate fitted");
    await page.getByRole("button", { name: "Save checklist" }).click();
    await expect(page.getByRole("status")).toHaveText("Saved.");

    const after = await settingsOf(request);
    expect(after.mode).toBe("custom");
    expect(after.items).toHaveLength(before.items.length + 1);
    expect(after.items[0]).toEqual({ key: before.items[0].key, text: "Fits the sizing box with the arm folded" });
    expect(after.items.at(-1)!.text).toBe("Team number plate fitted");

    const list = await call(request, "get", `/api/sessions/${session}/inspections`);
    expect(list.teams.find((row: { team_id: number }) => row.team_id === team).status).toBe("passed");
  });

  test("a downloaded checklist can be imported back", async ({ page, request }) => {
    const current = await settingsOf(request);
    await openSetup(page);
    const downloading = page.waitForEvent("download");
    await page.getByRole("button", { name: "Download" }).click();
    const download = await downloading;
    expect(download.suggestedFilename()).toBe("inspection-checklist.json");
    const path = await download.path();

    await page.getByRole("radio", { name: "Off" }).click();
    await expect(page.getByRole("radio", { name: "Off" })).toBeChecked();
    await expect(page.getByRole("button", { name: "Download" })).toHaveCount(0);
    expect((await settingsOf(request)).mode).toBe("off");

    await page.getByLabel("Import a checklist (.json)").setInputFiles(path);
    await page.getByRole("alertdialog").getByRole("button", { name: "Import" }).click();
    await expect(page.getByRole("textbox", { name: "Item 1" })).toBeVisible({ timeout: 10_000 });

    const imported = await settingsOf(request);
    expect(imported.mode).toBe("custom");
    expect(imported.items.map((item) => item.text)).toEqual(current.items.map((item) => item.text));
  });

  test("switching games warns about the customised list, and a game without a list can still be customised", async ({ page, request }) => {
    const uploaded = await request.post(api("/api/plugins/games"), {
      headers: { Authorization: `Bearer ${token}` },
      multipart: { file: { name: "plugin.zip", mimeType: "application/zip", buffer: fs.readFileSync(await buildCooperativeGamePluginZip()) } },
    });
    expect(uploaded.status()).toBe(201);
    expect((await settingsOf(request)).mode).toBe("custom");
    await openSetup(page);
    await page.getByRole("listitem").filter({ hasText: "Cooperative Scoring Game" }).getByRole("button", { name: "Switch to this" }).click();
    const dialog = page.getByRole("alertdialog");
    await expect(dialog).toContainText("Your customised inspection checklist will be thrown away.");
    await dialog.getByRole("button", { name: "Switch plugin" }).click();
    await expect(dialog).toHaveCount(0);

    // The new game has no list: inspection is off, and Customise starts an empty list saved only with items.
    await expect(page.getByRole("radio", { name: "Off" })).toBeChecked({ timeout: 10_000 });
    await expect(page.getByRole("radio", { name: "Use the game's checklist" })).toBeDisabled();
    await page.getByRole("radio", { name: "Customise" }).click();
    await expect(page.getByRole("radio", { name: "Customise" })).toBeChecked();
    await expect(page.getByRole("textbox", { name: "Item 1" })).toHaveValue("");
    expect((await settingsOf(request)).mode).toBe("off");
    await expect(page.getByRole("alert")).toHaveCount(0);

    await page.getByRole("textbox", { name: "Item 1" }).fill("Bumpers on");
    await page.getByRole("button", { name: "Save checklist" }).click();
    await expect(page.getByRole("status")).toHaveText("Saved.");
    const saved = await settingsOf(request);
    expect(saved.mode).toBe("custom");
    expect(saved.game_items).toBeNull();
    expect(saved.items.map((item) => item.text)).toEqual(["Bumpers on"]);

    // Off and then Customise again brings the saved list back rather than a blank editor.
    await page.getByRole("radio", { name: "Off" }).click();
    await expect.poll(async () => (await settingsOf(request)).mode).toBe("off");
    await expect(page.getByRole("textbox", { name: "Item 1" })).toHaveCount(0);
    await page.getByRole("radio", { name: "Customise" }).click();
    await expect(page.getByRole("textbox", { name: "Item 1" })).toHaveValue("Bumpers on");
    await expect(page.getByRole("textbox", { name: "Item 2" })).toHaveCount(0);
    const restored = await settingsOf(request);
    expect(restored.mode).toBe("custom");
    expect(restored.items.map((item) => item.text)).toEqual(["Bumpers on"]);
  });
});
