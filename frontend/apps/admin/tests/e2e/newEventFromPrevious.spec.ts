import fs from "node:fs";
import path from "node:path";
import { test, expect, type APIRequestContext, type Page } from "@playwright/test";
import { buildSampleCooperativePluginZip } from "./fixtures/buildPluginZip";
import { startIsolatedServer, type IsolatedServer } from "./fixtures/isolatedServer";

const SOURCE_PASSWORD = "previous-event-admin-pw";
const NEW_PASSWORD = "new-event-admin-pw";

/** Builds the previous event's file on server A and returns a paired device's token. */
async function buildSourceEvent(request: APIRequestContext, source: IsolatedServer): Promise<string> {
  const api = (route: string) => `${source.apiUrl}${route}`;
  expect((await request.post(api("/api/event"), { data: { name: "Fall Open", password: SOURCE_PASSWORD } })).status()).toBe(201);
  const token = (await (await request.post(api("/api/auth/login"), { data: { role: "admin", password: SOURCE_PASSWORD } })).json())
    .access_token;
  const headers = { Authorization: `Bearer ${token}` };
  const call = async (method: "get" | "post" | "put", route: string, data?: unknown) => {
    const response = await request[method](api(route), { headers, data });
    const text = await response.text();
    expect(response.ok(), `${method.toUpperCase()} ${route}: ${text}`).toBeTruthy();
    return text ? JSON.parse(text) : null;
  };

  const uploaded = await request.post(api("/api/plugins/games"), {
    headers,
    multipart: {
      file: { name: "plugin.zip", mimeType: "application/zip", buffer: fs.readFileSync(await buildSampleCooperativePluginZip()) },
    },
  });
  expect(uploaded.status()).toBe(201);
  await call("post", "/api/event/game-plugin", { name: "sample_cooperative" });

  const divisions = (await call("get", "/api/divisions")) as { id: number }[];
  const second = await call("post", "/api/divisions", { name: "Division 2" });
  await call("post", "/api/teams", { number: "11A", name: "Alpha", division_id: divisions[0].id });
  await call("post", "/api/teams", { number: "22B", name: "Bravo", division_id: second.id });

  const session = await call("post", "/api/sessions", { label: "Saturday", session_date: "2026-11-07", timezone: "America/New_York" });
  await call("put", `/api/sessions/${session.id}/playing-windows`, {
    windows: [{ date: "2026-11-07", start_time: "09:00", end_time: "12:00" }],
  });
  const set = await call("post", "/api/field-sets", { session_id: session.id, name: "Main Fields" });
  await call("post", "/api/fields", { session_id: session.id, field_set_id: set.id, name: "Field 1" });

  // Pair a tablet: the device opens a code, the admin claims it, the device collects its token.
  const code = await call("post", "/api/pairing");
  await call("post", "/api/devices/pair", { code: code.code, role: "scorer", name: "Field 1 Tablet" });
  const polled = await request.get(api(`/api/pairing/${code.id}`), { headers: { "X-Pairing-Key": code.poll_key } });
  const deviceToken = (await polled.json()).device_token as string;
  expect(deviceToken).toBeTruthy();
  return deviceToken;
}

test.describe.serial("new event from a previous event file", () => {
  test.describe.configure({ timeout: 180_000 });

  let source: IsolatedServer;
  let target: IsolatedServer;
  let deviceToken = "";
  let dir = "";

  test.beforeAll(async ({ request }) => {
    source = await startIsolatedServer({ backendPort: 8303, frontendPort: 5364, dbFile: "source.db" });
    dir = source.dir;
    deviceToken = await buildSourceEvent(request, source);
    source.stop();
    // Let the first backend release its port and finish writing the file.
    await new Promise((resolve) => setTimeout(resolve, 1500));
  });

  test.afterAll(() => {
    source?.stop();
    target?.stop();
  });

  async function startTarget() {
    target?.stop();
    await new Promise((resolve) => setTimeout(resolve, 1500));
    // A fresh file for each scenario, beside the source in the allowed folder.
    for (const suffix of ["", "-wal", "-shm"]) fs.rmSync(path.join(dir, `new.db${suffix}`), { force: true });
    target = await startIsolatedServer({ backendPort: 8303, frontendPort: 5365, dir, dbFile: "new.db", allowedDirectories: [dir] });
  }

  async function fillBasics(page: Page) {
    await page.goto(`${target.baseUrl}/events/new`);
    await page.getByLabel("Event name").fill("Spring Regional");
    await page.getByLabel(/Initial password/).fill(NEW_PASSWORD);
    await page.getByLabel("Copy setup from").selectOption({ label: "Fall Open — source.db" });
  }

  async function adminToken(request: APIRequestContext) {
    return (await (await request.post(`${target.apiUrl}/api/auth/login`, { data: { role: "admin", password: NEW_PASSWORD } })).json())
      .access_token as string;
  }

  test("copies setup and paired devices, with a wrong previous password refused first", async ({ page, request }) => {
    await startTarget();
    await fillBasics(page);
    await expect(page.getByLabel("Copy teams")).not.toBeChecked();
    await expect(page.getByLabel("Copy paired devices")).toBeChecked();
    await page.getByLabel("New event starts on").fill("2027-03-06");
    await expect(page.getByText("Was 2026-11-07; every session date moves 119 days")).toBeVisible();

    await page.getByLabel("Admin password of that event").fill("not-the-password");
    await page.getByRole("button", { name: "Create event" }).click();
    await expect(page.getByRole("alert")).toContainText("That isn't the admin password for the event you're copying from.");
    // No event was created, and the form kept what was typed.
    expect((await request.get(`${target.apiUrl}/api/event/copy-sources`)).status()).toBe(200);
    await expect(page.getByLabel("Event name")).toHaveValue("Spring Regional");

    await page.getByLabel("Admin password of that event").fill(SOURCE_PASSWORD);
    await page.getByRole("button", { name: "Create event" }).click();
    await expect(page).not.toHaveURL(/\/events\/new/, { timeout: 20_000 });

    await page.goto(`${target.baseUrl}/sessions`);
    await expect(page.getByText("2027-03-06")).toBeVisible();
    await page.goto(`${target.baseUrl}/teams`);
    await expect(page.getByText("Alpha")).toHaveCount(0);
    await expect(page.getByText("Bravo")).toHaveCount(0);

    const token = await adminToken(request);
    const divisions = (await (await request.get(`${target.apiUrl}/api/divisions`, { headers: { Authorization: `Bearer ${token}` } })).json()) as {
      name: string;
    }[];
    expect(divisions.map((division) => division.name)).toContain("Division 2");
    // The copied device token signs in on the new event.
    const device = await request.post(`${target.apiUrl}/api/auth/device`, { data: { device_token: deviceToken } });
    expect(device.status()).not.toBe(401);
    expect(device.ok()).toBeTruthy();
  });

  test("the sixth wrong previous password says to wait", async ({ page, request }) => {
    await startTarget();
    await fillBasics(page);
    await page.getByLabel("New event starts on").fill("2027-03-06");
    await page.getByLabel("Admin password of that event").fill("not-the-password");
    const createOnce = async () => {
      const answer = page.waitForResponse((response) => response.url().endsWith("/api/event") && response.request().method() === "POST");
      await page.getByRole("button", { name: "Create event" }).click();
      return (await answer).status();
    };
    for (let attempt = 1; attempt <= 5; attempt++) {
      expect(await createOnce()).toBe(403);
    }
    expect(await createOnce()).toBe(429);
    await expect(page.getByRole("alert")).toHaveText("Too many tries. Try again in 30 seconds.");
    // Still no event: the copy list only answers before one exists.
    expect((await request.get(`${target.apiUrl}/api/event/copy-sources`)).status()).toBe(200);
  });

  test("copying teams brings the team list across", async ({ page, request }) => {
    await startTarget();
    await fillBasics(page);
    await page.getByLabel("New event starts on").fill("2027-03-06");
    await page.getByLabel("Admin password of that event").fill(SOURCE_PASSWORD);
    await page.getByLabel("Copy teams").check();
    await page.getByRole("button", { name: "Create event" }).click();
    await expect(page).not.toHaveURL(/\/events\/new/, { timeout: 20_000 });

    const token = await adminToken(request);
    const teams = (await (await request.get(`${target.apiUrl}/api/teams`, { headers: { Authorization: `Bearer ${token}` } })).json()) as {
      name: string;
    }[];
    expect(teams.map((team) => team.name).sort()).toEqual(["Alpha", "Bravo"]);
    await page.goto(`${target.baseUrl}/teams`);
    await expect(page.getByText("Alpha")).toBeVisible();
  });
});
