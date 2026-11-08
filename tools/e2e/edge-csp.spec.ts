import { type Page, expect, test } from "@playwright/test";

/**
 * Edge CSP smoke (Phase 7, CONTRACT D13, §11.3, §21): the public site served by the rehearsal edge
 * (`infra/compose/rehearsal.sh up`, project vijor-rehearsal, loopback 127.0.0.1:18443, `CADDY_MODE=internal`) must
 * raise **zero** `securitypolicyviolation` events on /, /internet and /soporte-ti, and the Turnstile iframe must load
 * under the enforced CSP (SKIPPED when the host has no egress to challenges.cloudflare.com).
 * Run only through `tools/e2e/run-e2e.sh edge-csp` (copies this file into a scratch directory of the Playwright
 * container). The rehearsal hostname is mapped to 127.0.0.1 by Chromium's host resolver; the internal CA of the
 * rehearsal edge is not trusted, so HTTPS errors are ignored (only for this smoke).
 */
const PORT = process.env["EDGE_HTTPS_PORT"] ?? "18443";
const HOST = "rehearsal.vijor.test";
const BASE = `https://${HOST}:${PORT}`;
const PAGES = ["/", "/internet", "/soporte-ti"];

test.use({
  baseURL: BASE,
  ignoreHTTPSErrors: true,
  locale: "es-PA",
  timezoneId: "America/Panama",
  launchOptions: { args: [`--host-resolver-rules=MAP ${HOST} 127.0.0.1`] },
});
test.describe.configure({ mode: "serial" });

type Violation = { directive: string; blocked: string; source: string };

async function collectViolations(page: Page): Promise<() => Promise<Violation[]>> {
  await page.addInitScript(() => {
    const w = window as unknown as { __csp: Violation[] };
    w.__csp = [];
    document.addEventListener("securitypolicyviolation", (e) => {
      w.__csp.push({ directive: e.violatedDirective, blocked: e.blockedURI, source: e.sourceFile });
    });
  });
  const consoleCsp: Violation[] = [];
  page.on("console", (m) => {
    if (/Content Security Policy/i.test(m.text())) consoleCsp.push({ directive: "console", blocked: m.text(), source: "" });
  });
  return async () => {
    const fromPage = await page.evaluate(() => (window as unknown as { __csp: Violation[] }).__csp ?? []);
    return [...fromPage, ...consoleCsp];
  };
}

async function hasEgress(page: Page): Promise<boolean> {
  try {
    const r = await page.request.get("https://challenges.cloudflare.com/turnstile/v0/api.js", { timeout: 8_000 });
    return r.ok();
  } catch {
    return false;
  }
}

for (const path of PAGES) {
  test(`no CSP violation on ${path}`, async ({ page }) => {
    const violations = await collectViolations(page);
    const res = await page.goto(path, { waitUntil: "load" });
    expect(res?.status(), `${path} through the edge`).toBe(200);
    const csp = res?.headers()["content-security-policy"] ?? "";
    expect(csp, "the edge sets an enforced CSP").not.toBe("");
    // lazy scripts (Turnstile uses strategy lazyOnload) and hydration: give them time, then scroll the forms into view
    await page.waitForLoadState("networkidle", { timeout: 20_000 }).catch(() => undefined);
    await page.mouse.wheel(0, 4000);
    await page.waitForTimeout(3_000);
    const found = await violations();
    expect(found, `CSP violations on ${path}: ${JSON.stringify(found)}`).toEqual([]);
  });
}

test("Turnstile iframe loads under the CSP", async ({ page }) => {
  test.skip(!(await hasEgress(page)), "SKIPPED: no egress to challenges.cloudflare.com from this host");
  const violations = await collectViolations(page);
  let target = "";
  for (const path of PAGES) {
    await page.goto(path, { waitUntil: "load" });
    await page.waitForLoadState("networkidle", { timeout: 20_000 }).catch(() => undefined);
    if ((await page.locator('script[src*="challenges.cloudflare.com"]').count()) > 0 || (await page.locator("form").count()) > 0) {
      target = path;
      break;
    }
  }
  test.skip(target === "", "no page of the smoke renders a public form (empty rehearsal catalogue)");
  await page.locator("form").first().scrollIntoViewIfNeeded().catch(() => undefined);
  await expect
    .poll(() => page.frames().some((f) => f.url().includes("challenges.cloudflare.com")), { timeout: 30_000 })
    .toBe(true);
  expect(await violations()).toEqual([]);
});
