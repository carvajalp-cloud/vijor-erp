import { randomUUID } from "node:crypto";

import { expect, test } from "@playwright/test";

import { type Fixtures, fixtures, login } from "./fixtures";

let fx: Fixtures;

/** Session rules (CONTRACT F1, §12.1, §16.3): no token in the browser, 401 JSON for the API, safe callback URLs. */
test.beforeAll(async ({ playwright }) => {
  test.setTimeout(240_000);
  const api = await playwright.request.newContext();
  fx = await fixtures(api);
  await api.dispose();
});

test("/api/auth/session carries no Keycloak token", async ({ page }) => {
  await login(page, fx.a.email);
  const res = await page.request.get("/api/auth/session");
  expect(res.status()).toBe(200);
  const text = await res.text();
  expect(text).not.toMatch(/accessToken|refreshToken|idToken|eyJ/);
  expect((JSON.parse(text) as { roles?: string[] }).roles).toContain("cliente");
});

test("the API without a session answers 401 JSON, never a redirect", async ({ playwright, baseURL }) => {
  const anon = await playwright.request.newContext({ baseURL: baseURL ?? "http://localhost:3102" });
  const res = await anon.post("/api/tickets", { data: { clientRequestId: randomUUID(), subject: "TEST E2E sin sesión" }, maxRedirects: 0 });
  expect(res.status()).toBe(401);
  const body = (await res.json()) as { errors: { code: string }[] };
  expect(body.errors[0]?.code).toBe("session_expired");
  expect((await anon.get("/api/descargas/reportes/x", { maxRedirects: 0 })).status()).toBe(401);
  await anon.dispose();
});

test("a page without a session goes to /login with its callback", async ({ page }) => {
  await page.goto("/facturas");
  await expect(page).toHaveURL(/\/login\?callbackUrl=%2Ffacturas$/);
  await expect(page.getByTestId("login")).toHaveText("Entrar con tu usuario de Vijor");
});

test("callbackUrl=//evil lands on the portal's home", async ({ page }) => {
  await page.goto("/login?callbackUrl=//evil.example");
  await page.getByTestId("login").click();
  await page.waitForURL(/realms\/vijor/);
  await page.locator("#username").fill(fx.a.email);
  await page.locator("#password").fill(process.env["E2E_PASSWORD"] ?? "vijor-dev-2026");
  await page.locator("#kc-login").click();
  await page.waitForURL(/localhost:3102\/?$/);
  expect(new URL(page.url()).host).toBe("localhost:3102");
});
