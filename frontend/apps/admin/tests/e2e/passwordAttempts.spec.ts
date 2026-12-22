import { test, expect, type Page } from "@playwright/test";
import { startIsolatedServer, type IsolatedServer } from "./fixtures/isolatedServer";

// Wrong passwords slow down after five tries. Its own server: every spec
// connects from 127.0.0.1, so wrong tries on the shared one would slow the
// other specs' sign-ins.
const PASSWORD = "attempts-e2e-pw";

test.describe.serial("password attempts", () => {
  test.describe.configure({ timeout: 90_000 });

  let server: IsolatedServer;

  test.beforeAll(async ({ request }) => {
    server = await startIsolatedServer({ backendPort: 8313, frontendPort: 5374 });
    const created = await request.post(`${server.apiUrl}/api/event`, { data: { name: "Attempts", password: PASSWORD } });
    expect(created.status()).toBe(201);
  });

  test.afterAll(() => server?.stop());

  /** Signs in once and waits for the server's answer, returning its status. */
  async function tryPassword(page: Page, password: string) {
    await page.getByLabel("Password").fill(password);
    const answer = page.waitForResponse((response) => response.url().endsWith("/api/auth/login"));
    await page.getByRole("button", { name: "Log in" }).click();
    return (await answer).status();
  }

  test("the sixth wrong sign-in says to wait, even with the right password", async ({ page }) => {
    await page.goto(`${server.baseUrl}/login`);
    await page.getByLabel("Role").fill("admin");
    for (let attempt = 1; attempt <= 5; attempt++) {
      expect(await tryPassword(page, `wrong-${attempt}`)).toBe(401);
      await expect(page.getByRole("alert")).toHaveText("Invalid role or password.");
    }
    expect(await tryPassword(page, "wrong-6")).toBe(429);
    await expect(page.getByRole("alert")).toHaveText("Too many tries. Try again in 30 seconds.");
    expect(await tryPassword(page, PASSWORD)).toBe(429);
    await expect(page.getByRole("alert")).toHaveText(/Too many tries\. Try again in \d+ seconds\./);
    await expect(page).toHaveURL(/\/login/);
  });
});
