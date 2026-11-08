import { type Page, expect, test } from "@playwright/test";

import { base32Encode, secondsToNextPeriod, totp } from "./totp";

/**
 * Portal MFA (Phase 7, CONTRACT F6, §11.2, §21): runs only with `E2E_PORTAL_MFA=1`, against a portal started with
 * `PORTAL_MFA_ENFORCED=true` (`pnpm e2e:portal-mfa` / `tools/e2e/run-e2e.sh portal-mfa`; the gate restarts the portal
 * with the variable false afterwards). The user is a portal customer without OTP, created before the run and deleted
 * after it by the caller: `E2E_MFA_USER` / `E2E_MFA_PASSWORD`.
 * 1. first sign-in: the login page shows the MFA notice, Keycloak asks for the password and then shows the OTP setup
 *    (secret read from `#kc-totp-secret-key`, spaces removed), a valid code reaches the portal (middleware: acr=mfa);
 * 2. second sign-in (fresh browser context): a wrong code is refused, the right one reaches the portal.
 * Before every new correct code the spec waits for the next 30-s period (critique M16).
 */
const USER = process.env["E2E_MFA_USER"] ?? "";
const PASSWORD = process.env["E2E_MFA_PASSWORD"] ?? "";
const PORTAL_HOME = /localhost:3102\/?(\?.*)?$/;

test.describe.configure({ mode: "serial" });
test.skip(!process.env["E2E_PORTAL_MFA"], "E2E_PORTAL_MFA=1 runs this suite (portal restarted with PORTAL_MFA_ENFORCED=true)");

let secret = "";

async function waitNextPeriod(page: Page): Promise<void> {
  await page.waitForTimeout(secondsToNextPeriod() * 1000);
}

async function password(page: Page): Promise<void> {
  await page.goto("/login");
  await expect(page.getByTestId("mfa-aviso")).toBeVisible();
  await page.getByTestId("login").click();
  await page.waitForURL(/realms\/vijor/);
  await page.locator("#username").fill(USER);
  await page.locator("#password").fill(PASSWORD);
  await page.locator("#kc-login").click();
}

async function landedOnPortal(page: Page): Promise<void> {
  await page.waitForURL(PORTAL_HOME, { timeout: 30_000 });
  await expect(page.getByTestId("nav-inicio").first()).toBeVisible();
  expect(page.url()).not.toContain("mfa=1");
}

test("first sign-in configures OTP and reaches the portal", async ({ page }) => {
  test.setTimeout(150_000);
  expect(USER && PASSWORD, "E2E_MFA_USER and E2E_MFA_PASSWORD are required").toBeTruthy();
  await password(page);
  // Keycloak required action "Configure OTP": the manual key is shown after "Unable to scan?"
  const key = page.locator("#kc-totp-secret-key");
  if (!(await key.isVisible().catch(() => false))) {
    const manual = page.locator("#mode-manual");
    if (await manual.isVisible().catch(() => false)) await manual.click();
  }
  if (await key.isVisible().catch(() => false)) {
    secret = ((await key.textContent()) ?? "").replace(/\s+/g, "");
  } else {
    // fallback: the form's raw secret (Keycloak shows its base32 form as the manual key)
    const raw = (await page.locator('input[name="totpSecret"]').getAttribute("value")) ?? "";
    secret = base32Encode(Buffer.from(raw, "utf8"));
  }
  expect(secret, "OTP setup key").toMatch(/^[A-Z2-7]{16,}$/);
  await waitNextPeriod(page);
  await page.locator("#totp").fill(totp(secret));
  const label = page.locator("#userLabel");
  if (await label.isVisible().catch(() => false)) await label.fill("e2e");
  await page.locator('#saveTOTPBtn, #kc-totp-settings-form [type="submit"]').first().click();
  await landedOnPortal(page);
});

// every test gets a fresh browser context: no portal session and no Keycloak SSO cookie from the first sign-in
test("second sign-in with a wrong then right code", async ({ page }) => {
  test.setTimeout(150_000);
  expect(secret, "the first test configured OTP").not.toBe("");
  await password(page);
  const otp = page.locator("#otp");
  await expect(otp).toBeVisible();
  const good = totp(secret);
  await otp.fill(good === "000000" ? "111111" : "000000");
  await page.locator("#kc-login").click();
  // refused: still on Keycloak's OTP form (a wrong code never consumes the period)
  await expect(page.locator("#otp")).toBeVisible();
  expect(page.url()).toMatch(/realms\/vijor/);
  await waitNextPeriod(page);
  await page.locator("#otp").fill(totp(secret));
  await page.locator("#kc-login").click();
  await landedOnPortal(page);
});
