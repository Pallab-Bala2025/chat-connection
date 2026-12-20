import { test, expect, type Page } from "@playwright/test";
import AxeBuilder from "@axe-core/playwright";
async function accessible(page: Page) {
  const result = await new AxeBuilder({ page })
    .withTags(["wcag2a", "wcag2aa", "wcag21aa"])
    .analyze();
  expect(
    result.violations.map((v) => ({
      id: v.id,
      nodes: v.nodes.map((n) => ({
        target: n.target,
        summary: n.failureSummary,
      })),
    })),
  ).toEqual([]);
}
const password = "A long browser-test password";
const vault = "A separate browser-test vault phrase";
async function api(page: Page, path: string, body?: unknown) {
  return page.evaluate(
    async ({ path, body }) => {
      const csrf = (await (await fetch("/api/auth/csrf")).json()).csrf;
      const response = await fetch(`/api${path}`, {
        method: body ? "POST" : "GET",
        headers: { "Content-Type": "application/json", "X-CSRF-Token": csrf },
        ...(body ? { body: JSON.stringify(body) } : {}),
      });
      return response.status === 204 ? {} : response.json();
    },
    { path, body },
  );
}
async function account(page: Page, displayName: string) {
  const username = `${displayName.toLowerCase()}_${crypto.randomUUID().replaceAll("-", "").slice(0, 10)}`;
  await page.addInitScript(() => {
    (window as any).__notificationRequests = 0;
    if ("Notification" in window)
      Notification.requestPermission = async () => {
        (window as any).__notificationRequests++;
        return "denied";
      };
  });
  await page.goto("/");
  await accessible(page);
  await api(page, "/auth/register", { username, password });
  await page.getByLabel("Username", { exact: true }).fill(username);
  await page.getByLabel("Password", { exact: true }).fill(password);
  await page.getByRole("button", { name: "Sign in", exact: true }).click();
  await expect(
    page.getByRole("button", { name: "Privacy and security", exact: true }),
  ).toBeVisible();
  return (await api(page, "/auth/me")).user;
}
async function setupVault(page: Page) {
  await page
    .getByRole("button", { name: "Privacy and security", exact: true })
    .click();
  await page.getByLabel("Vault passphrase", { exact: true }).fill(vault);
  await page
    .getByLabel("Confirm vault passphrase", { exact: true })
    .fill(vault);
  await page
    .getByRole("button", { name: "Create encrypted vault", exact: true })
    .click();
  await expect(
    page.getByText("Unlocked on this device", { exact: true }),
  ).toBeVisible();
}
test("two users exchange encrypted messages, reload history and use the mobile layout", async ({
  browser,
}) => {
  const ca = await browser.newContext({
    viewport: { width: 1440, height: 960 },
  });
  const cb = await browser.newContext({
    viewport: { width: 1440, height: 960 },
  });
  const a = await ca.newPage();
  const b = await cb.newPage();
  const errors: string[] = [];
  a.on("pageerror", (e) => errors.push(e.message));
  b.on("pageerror", (e) => errors.push(e.message));
  const alice = await account(a, "alice");
  const bob = await account(b, "bob");
  await setupVault(a);
  await setupVault(b);
  await accessible(a);
  for (const page of [a, b]) {
    await page
      .getByRole("switch", { name: /Allow direct WebRTC connections/ })
      .click();
    await expect(
      page.getByRole("switch", { name: /Allow direct WebRTC connections/ }),
    ).toBeChecked();
  }
  await a.getByRole("button", { name: "Shared spaces", exact: true }).click();
  await a.getByRole("button", { name: "Create a room", exact: true }).click();
  await expect(a.locator(".room-panel h3")).toBeVisible();
  const code = await a.locator(".room-panel h3").innerText();
  await b.getByRole("button", { name: "Shared spaces", exact: true }).click();
  await b.getByLabel("Room code", { exact: true }).fill(code);
  await b.getByRole("button", { name: "Join room", exact: true }).click();
  await expect(
    b.getByRole("button", { name: "Say hello", exact: true }),
  ).toBeVisible();
  await expect(
    a.getByRole("button", { name: "Say hello", exact: true }),
  ).toBeVisible({ timeout: 20_000 });
  await a.getByRole("button", { name: "Say hello", exact: true }).click();
  await b.getByRole("button", { name: "Invitations", exact: true }).click();
  await b.getByRole("button", { name: "Accept", exact: true }).click();
  await a
    .locator(".conversation-item")
    .filter({ hasText: bob.displayName })
    .click();
  await expect(
    a.getByRole("button", { name: "Verify identity", exact: true }),
  ).toBeEnabled();
  await a.getByRole("button", { name: "Verify identity", exact: true }).click();
  await accessible(a);
  await b.getByRole("button", { name: "Verify identity", exact: true }).click();
  expect(await a.locator(".safety-number").innerText()).toBe(
    await b.locator(".safety-number").innerText(),
  );
  for (const p of [a, b]) {
    await p
      .getByLabel("I independently compared the full number with my partner.")
      .check();
    await p
      .getByRole("button", { name: "Confirm matching identities" })
      .click();
  }
  await expect(a.getByLabel("Message", { exact: true })).toBeEnabled();
  await expect(a.getByText("Peer channel ready", { exact: true })).toBeVisible({
    timeout: 20_000,
  });
  await expect(b.getByText("Peer channel ready", { exact: true })).toBeVisible({
    timeout: 20_000,
  });
  const requests: string[] = [];
  a.on("request", (r) => {
    if (r.method() === "POST" && r.url().endsWith("/messages"))
      requests.push(r.postData() ?? "");
  });
  const message = "A private hello, from one browser to another.";
  await a.getByLabel("Message", { exact: true }).fill(message);
  await a.getByRole("button", { name: "Send encrypted message" }).click();
  await expect(
    b.locator(".message-bubble").getByText(message, { exact: true }),
  ).toBeVisible();
  expect(requests.length).toBeGreaterThan(0);
  expect(requests.join("")).not.toContain(message);
  expect(requests.join("")).not.toContain("privateKey");
  await b.reload();
  await b
    .locator(".conversation-item")
    .filter({ hasText: alice.displayName })
    .click();
  await b.getByLabel("Vault passphrase", { exact: true }).fill(vault);
  await b.getByRole("button", { name: "Unlock vault", exact: true }).click();
  await expect(
    b.locator(".message-bubble").getByText(message, { exact: true }),
  ).toBeVisible();
  await a.screenshot({
    path: "test-results/haven-chat-desktop.png",
    fullPage: true,
  });
  await accessible(a);
  await b.setViewportSize({ width: 390, height: 844 });
  expect(
    await b.evaluate(() => document.documentElement.scrollWidth <= innerWidth),
  ).toBe(true);
  await b.screenshot({
    path: "test-results/haven-chat-mobile.png",
    fullPage: true,
  });
  await accessible(b);
  await a.getByRole("button", { name: "Use dark mode" }).click();
  await accessible(a);
  await a.screenshot({
    path: "test-results/haven-chat-dark.png",
    fullPage: true,
  });
  expect(await a.evaluate(() => (window as any).__notificationRequests)).toBe(
    0,
  );
  expect(await b.evaluate(() => (window as any).__notificationRequests)).toBe(
    0,
  );
  expect(errors).toEqual([]);
  await ca.close();
  await cb.close();
});
