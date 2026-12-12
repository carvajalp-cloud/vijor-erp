import { expect, test } from "@playwright/test";

/**
 * Phase 13 — the document pages moved from apps/web open in the portal without a session (tokenized links), while the
 * customer area still asks for the sign-in. ventas and facturacion are e2e/support/mock-docs.mjs
 * (tools/e2e/run-portal-docs.sh); nothing reaches the ERP.
 */
const ID = "0193f0c2-7a10-7c3e-9b61-3f2a5d8e9c01";
const TOKEN = "a".repeat(48);
const q = `?token=${TOKEN}`;

test.describe("public document pages in the portal (phase 13)", () => {
  test("quote: renders without signing in, with the Turnstile widget for the acceptance", async ({ page }) => {
    await page.goto(`/cotizacion/${ID}${q}`);
    expect(new URL(page.url()).pathname).toBe(`/cotizacion/${ID}`);
    await expect(page.getByRole("heading", { level: 1 })).toContainText("COT-2026-0042");
    await expect(page.getByTestId("turnstile")).toBeAttached();
  });

  test("contract signature page renders without signing in", async ({ page }) => {
    await page.goto(`/firma/${ID}${q}`);
    await expect(page.getByRole("heading", { level: 1 })).toContainText("CTR-2026-0042");
  });

  test("invoice page renders without signing in", async ({ page }) => {
    await page.goto(`/factura/${ID}${q}`);
    await expect(page.getByRole("heading", { level: 1 })).toContainText("FAC-2026-000042");
  });

  test("payment-method page renders without signing in", async ({ page }) => {
    await page.goto(`/cobro-automatico/${ID}${q}`);
    await expect(page.getByRole("heading", { level: 1 })).toBeVisible();
    await expect(page.locator("body")).toContainText("Ferretería E2E");
  });

  test("visit status page renders and offers WhatsApp instead of the retired booking page", async ({ page }) => {
    await page.goto(`/agenda/${ID}${q}`);
    await expect(page.getByRole("heading", { level: 1 })).toBeVisible();
    await expect(page.locator('a[href="/agenda"]')).toHaveCount(0);
  });

  test("route handlers answer without a session; a wrong token is a 404", async ({ request }) => {
    expect((await request.get(`/api/visitas/${ID}${q}`)).status()).toBe(200);
    expect((await request.get(`/api/cobro-automatico/${ID}${q}`)).status()).toBe(200);
    expect((await request.get(`/api/visitas/${ID}?token=${"b".repeat(48)}`)).status()).toBe(404);
  });

  test("the customer area still needs the sign-in", async ({ page, request }) => {
    await page.goto("/facturas");
    expect(new URL(page.url()).pathname).toBe("/login");
    expect((await request.get(`/api/facturas/${ID}/pdf`, { maxRedirects: 0 })).status()).toBe(401);
  });

  test("pages are not indexed", async ({ page }) => {
    await page.goto(`/factura/${ID}${q}`);
    await expect(page.locator('meta[name="robots"]')).toHaveAttribute("content", /noindex/);
  });
});
