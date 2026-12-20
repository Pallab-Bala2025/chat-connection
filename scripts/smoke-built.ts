import { spawn } from "node:child_process";
import { once } from "node:events";
import { randomBytes, randomUUID } from "node:crypto";
import { setTimeout as delay } from "node:timers/promises";
import { chromium, expect } from "@playwright/test";
import { startDatabase } from "./database";

const database = await startDatabase(true);
const origin = "http://127.0.0.1:3003";
const server = spawn(process.execPath, ["dist/server/main.js"], {
  windowsHide: true,
  stdio: ["ignore", "pipe", "pipe"],
  env: {
    ...process.env,
    NODE_ENV: "development",
    APP_ORIGIN: origin,
    PORT: "3003",
    DATABASE_URL: database.url,
    DB_POOL_SIZE: "1",
    AUTH_SECRET: randomBytes(32).toString("hex"),
  },
});
let startupError = "";
server.stderr.on("data", (chunk) => {
  startupError += String(chunk);
});
const exited = once(server, "exit");
const browser = await chromium.launch();
try {
  let healthy = false;
  for (let attempt = 0; attempt < 100; attempt++) {
    if (server.exitCode !== null)
      throw new Error(`Built server exited: ${startupError}`);
    try {
      healthy = (await fetch(`${origin}/ready`)).ok;
    } catch {}
    if (healthy) break;
    await delay(200);
  }
  if (!healthy)
    throw new Error(`Built server did not become ready: ${startupError}`);
  const page = await browser.newPage();
  const errors: string[] = [];
  page.on("pageerror", (error) => errors.push(error.message));
  page.on("console", (message) => {
    if (
      message.type() === "error" &&
      /Content Security Policy|Refused to|WebAssembly/i.test(message.text())
    )
      errors.push(message.text());
  });
  const response = await page.goto(origin);
  expect(response?.headers()["content-security-policy"]).toContain(
    "script-src 'self' 'wasm-unsafe-eval'",
  );
  const username = `built_${randomUUID().replaceAll("-", "").slice(0, 12)}`;
  const password = "A disposable compiled-build password";
  await page
    .getByRole("button", { name: "New here? Create an account" })
    .click();
  await page.getByLabel("Username", { exact: true }).fill(username);
  await page.getByLabel("Password", { exact: true }).fill(password);
  await page
    .getByRole("button", { name: "Create account", exact: true })
    .click();
  await expect(page.getByRole("status")).toContainText("Account created");
  await expect(page.getByLabel("Username", { exact: true })).toHaveValue(
    username,
  );
  await page.getByLabel("Password", { exact: true }).fill(password);
  await page.getByRole("button", { name: "Sign in", exact: true }).click();
  await page
    .getByRole("button", { name: "Privacy and security", exact: true })
    .click();
  const phrase = "A separate compiled-build vault passphrase";
  await page.getByLabel("Vault passphrase", { exact: true }).fill(phrase);
  await page
    .getByLabel("Confirm vault passphrase", { exact: true })
    .fill(phrase);
  await page
    .getByRole("button", { name: "Create encrypted vault", exact: true })
    .click();
  await expect(
    page.getByText("Unlocked on this device", { exact: true }),
  ).toBeVisible();
  expect(errors).toEqual([]);
  console.info(
    "Compiled server, static frontend, CSP, registration, login and encrypted vault smoke test passed.",
  );
} finally {
  await browser.close();
  server.kill();
  await exited;
  await database.stop();
}
