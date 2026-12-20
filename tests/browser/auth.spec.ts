import { test, expect } from "@playwright/test";
import AxeBuilder from "@axe-core/playwright";

test("registers and signs in with only a username and password", async ({
  page,
}) => {
  const username =
    "name_" + crypto.randomUUID().replaceAll("-", "").slice(0, 14);
  const password = "A username browser test password";
  await page.goto("/");
  await expect(page.getByLabel("Email address")).toHaveCount(0);
  await expect(
    page.getByRole("button", {
      name: /Forgot password|Verify email|Resend code/,
    }),
  ).toHaveCount(0);
  await page
    .getByRole("button", { name: "New here? Create an account" })
    .click();
  await expect(page.locator("form input")).toHaveCount(2);
  await page.getByLabel("Username", { exact: true }).fill(username);
  await page.getByLabel("Password", { exact: true }).fill(password);
  const accessibility = await new AxeBuilder({ page })
    .withTags(["wcag2a", "wcag2aa", "wcag21aa"])
    .analyze();
  expect(accessibility.violations).toEqual([]);
  await page
    .getByRole("button", { name: "Create account", exact: true })
    .click();
  await expect(page.getByRole("status")).toContainText("Account created");
  await expect(page.getByLabel("Username", { exact: true })).toHaveValue(
    username,
  );
  await page.getByLabel("Password", { exact: true }).fill("wrong");
  await page.getByRole("button", { name: "Sign in", exact: true }).click();
  await expect(page.getByRole("status")).toContainText("Sign-in failed");
  await page
    .getByLabel("Username", { exact: true })
    .fill(username.toUpperCase());
  await page.getByLabel("Password", { exact: true }).fill(password);
  await page.getByRole("button", { name: "Sign in", exact: true }).click();
  await expect(
    page.getByRole("button", { name: "Privacy and security", exact: true }),
  ).toBeVisible();
  await page.reload();
  await expect(
    page.getByRole("button", { name: "Privacy and security", exact: true }),
  ).toBeVisible();
});
