import { type Page, expect, test } from "@playwright/test";

/**
 * The PWA shell on its own (CONTRACT §10.1, §10.5, N26, §10.4 rule 8): login, the service worker controlling the page,
 * what it caches (only user-independent responses, never /api/* or /login), the cached shell offline, and "Salir"
 * emptying the caches. Needs Keycloak and `next start` only, not mesa's data.
 */
const USER = process.env["E2E_USER"] ?? "tecnico@vijor.test";
const PASS = process.env["E2E_PASSWORD"] ?? "vijor-dev-2026";
const PRECACHE = ["/offline", "/manifest.webmanifest", "/icons/192", "/icons/512"];

async function login(page: Page): Promise<void> {
  await page.goto("/login");
  await page.getByTestId("login").click();
  await page.waitForURL(/realms\/vijor/);
  await page.locator("#username").fill(USER);
  await page.locator("#password").fill(PASS);
  await page.locator("#kc-login").click();
  await page.waitForURL(/localhost:3103\/?$/);
}

/** Every cached request path, over all caches of the origin. */
function cachedPaths(page: Page): Promise<string[]> {
  return page.evaluate(async () => {
    const paths: string[] = [];
    for (const name of await caches.keys()) {
      const cache = await caches.open(name);
      for (const request of await cache.keys()) paths.push(new URL(request.url).pathname);
    }
    return paths;
  });
}

test("shell: service worker, user-independent cache, offline shell, logout clears", async ({ page, context }) => {
  await login(page);
  const nav = page.getByRole("navigation", { name: "Navegación principal" });
  await expect(nav).toBeVisible();
  await expect(page.getByTestId("sync-badge")).toHaveAttribute("data-state", /^(synced|pending|error)$/);

  // shell responses are marked for the service worker, the API never is and is never cacheable
  const shell = await page.request.get("/pendientes");
  expect(shell.headers()["x-vijor-shell"]).toBe("1");
  expect(shell.headers()["permissions-policy"]).toBe("geolocation=(self), camera=(self)");
  const session = await page.request.get("/api/session");
  expect(session.status()).toBe(200);
  expect(session.headers()["cache-control"]).toContain("no-store");
  expect(session.headers()["x-vijor-shell"]).toBeUndefined();
  expect(JSON.stringify(await session.json())).not.toMatch(/eyJ|accessToken|refreshToken|idToken/);
  // Auth.js's own session endpoint is reachable by any script on the origin: it never carries a Keycloak token either
  const authSession = await page.request.get("/api/auth/session");
  expect(authSession.status()).toBe(200);
  const authBody = JSON.stringify(await authSession.json());
  expect(authBody).toContain("roles");
  expect(authBody).not.toMatch(/eyJ|accessToken|refreshToken|idToken/);

  // the worker controls the page after a reload and has the precache plus the visited shell
  await expect
    .poll(() => page.evaluate(async () => (await navigator.serviceWorker.getRegistration())?.active?.state ?? "none"), { timeout: 15_000 })
    .toBe("activated");
  await page.reload();
  expect(await page.evaluate(() => navigator.serviceWorker.ready.then(() => !!navigator.serviceWorker.controller))).toBe(true);
  await expect.poll(() => cachedPaths(page)).toEqual(expect.arrayContaining([...PRECACHE, "/"]));
  const cached = await cachedPaths(page);
  expect(cached.filter((p) => p.startsWith("/api/") || p.startsWith("/login"))).toEqual([]);

  // without signal the cached shell renders (bottom nav + offline badge), not the browser's error page
  await context.setOffline(true);
  await page.reload();
  await expect(nav).toBeVisible();
  await expect(page.getByTestId("sync-badge")).toHaveAttribute("data-state", "offline");
  await context.setOffline(false);

  // "Salir": nothing queued, so the caches are emptied and Auth.js signs out
  await page.goto("/cuenta");
  await page.getByRole("button", { name: "Salir" }).click();
  await page.waitForURL(/\/login/);
  await expect(page.getByTestId("login")).toBeVisible();
  await expect
    .poll(async () => (await cachedPaths(page)).filter((p) => !PRECACHE.includes(p) && !p.startsWith("/_next/static/")))
    .toEqual([]);
  const after = await page.request.get("/", { maxRedirects: 0 });
  expect(after.status()).toBe(307);
  expect(after.headers()["location"]).toContain("/login");
});
