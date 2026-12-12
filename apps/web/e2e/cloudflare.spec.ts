import { readFileSync } from "node:fs";

import { type APIRequestContext, type Page, expect, test } from "@playwright/test";

/**
 * Phase 13 — the site as Cloudflare runs it: the OpenNext build served by `opennextjs-cloudflare preview` (workerd),
 * catalogue from the fixture snapshot, leads relayed to e2e/support/mock-erp.mjs (MOCK_ERP_URL) which verifies the HMAC
 * like ventas. Run with tools/e2e/run-web-cf.sh (no ERP service, no database).
 */
const MOCK = process.env["MOCK_ERP_URL"] ?? "http://127.0.0.1:18790";
const PORTAL = "https://portal.vijornetworks.com";
const ID = "0193f0c2-7a10-7c3e-9b61-3f2a5d8e9c01";
const TOKEN = "a".repeat(48);
const snapshot = JSON.parse(readFileSync(new URL("./fixtures/catalog-snapshot.json", import.meta.url), "utf8")) as { services: { code: string; price: string | null }[] };

async function mode(request: APIRequestContext, m: "up" | "down" | "slow") {
  await request.post(`${MOCK}/__mode`, { data: { mode: m } });
}

async function leads(request: APIRequestContext) {
  return (await (await request.get(`${MOCK}/__leads`)).json()) as { id: string; delivery: string; lead: Record<string, unknown>; client: Record<string, unknown>; turnstile: Record<string, unknown> }[];
}

async function fillContact(page: Page, name: string) {
  await page.goto("/cotizar");
  const form = page.locator("form[data-testid^='lead-form-']").first();
  await form.getByLabel("Nombre").fill(name);
  await form.getByLabel("Empresa").fill("Empresa E2E CF");
  await form.getByLabel("WhatsApp o teléfono").fill("6112-4242");
  await form.getByLabel(/Acepto que Vijor Networks/).check();
  // Turnstile test key auto-passes; give the widget a moment to hand over the token
  await page.waitForTimeout(2000);
  return form;
}

test.describe("site on Cloudflare Workers (phase 13)", () => {
  test.afterEach(async ({ request }) => mode(request, "up"));

  test("static pages render from the catalogue snapshot, with the security headers", async ({ page, request }) => {
    const res = await request.get("/");
    expect(res.status()).toBe(200);
    expect(res.headers()["content-security-policy"]).toContain("https://challenges.cloudflare.com");
    expect(res.headers()["strict-transport-security"]).toBe("max-age=31536000; includeSubDomains");
    await page.goto("/");
    await expect(page.getByRole("heading", { level: 1 })).toHaveCount(1);
    const vigilado = snapshot.services.find((s) => s.code === "vigilado")?.price;
    expect(vigilado).toBeTruthy();
    await expect(page.locator("body")).toContainText(String(Math.trunc(Number(vigilado))));
    await expect(page.locator("body")).not.toContainText("localhost");
  });

  test("guides, sitemap, robots and llms.txt are served without a file system", async ({ request }) => {
    for (const path of ["/guias", "/sitemap.xml", "/robots.txt", "/llms.txt", "/nuestros-servicios", "/preguntas", "/privacidad"]) {
      const res = await request.get(path);
      expect(res.status(), path).toBe(200);
    }
    const sitemap = await (await request.get("/sitemap.xml")).text();
    expect(sitemap).not.toContain("/agenda");
    const guide = /<loc>https:\/\/vijornetworks\.com(\/(?:internet|wifi|redes|ciberseguridad|microsoft|equipos|videovigilancia|problemas)\/[^<]+)<\/loc>/.exec(sitemap)?.[1];
    expect(guide).toBeTruthy();
    expect((await request.get(guide as string)).status()).toBe(200);
  });

  test("/agenda is retired: 301 to the contact form", async ({ request }) => {
    const res = await request.get("/agenda", { maxRedirects: 0 });
    expect(res.status()).toBe(301);
    expect(res.headers()["location"]).toMatch(/\/cotizar$/);
  });

  test("tokenized document links go to the portal with their token (301 pages, 308 handlers)", async ({ request }) => {
    for (const page of ["cotizacion", "firma", "factura", "cobro-automatico", "agenda"]) {
      const res = await request.get(`/${page}/${ID}?token=${TOKEN}`, { maxRedirects: 0 });
      expect(res.status(), page).toBe(301);
      expect(res.headers()["location"]).toBe(`${PORTAL}/${page}/${ID}?token=${TOKEN}`);
    }
    const api = await request.post(`/api/cotizaciones/${ID}?token=${TOKEN}`, { maxRedirects: 0, data: {} });
    expect(api.status()).toBe(308);
    expect(api.headers()["location"]).toBe(`${PORTAL}/api/cotizaciones/${ID}?token=${TOKEN}`);
  });

  // wrangler's local preview rewrites the host to the first route, so www runs on a second preview started with
  // --local-upstream www.vijornetworks.com (E2E_WWW_URL, tools/e2e/run-web-cf.sh)
  test("www answers a 301 to the apex", async ({ request }) => {
    const www = process.env["E2E_WWW_URL"];
    test.skip(!www, "E2E_WWW_URL not set");
    const res = await request.get(`${www}/cotizar?x=1`, { maxRedirects: 0 });
    expect(res.status()).toBe(301);
    expect(res.headers()["location"]).toBe("https://vijornetworks.com/cotizar?x=1");
  });

  test("the form relays a signed lead to the ERP, without the Turnstile token", async ({ page, request }) => {
    const before = (await leads(request)).length;
    const form = await fillContact(page, "E2E CF Relay");
    await form.getByRole("button", { name: /Enviar|Cotizar|Quiero/ }).click();
    await expect(page.getByTestId("lead-success")).toBeVisible();
    const all = await leads(request);
    expect(all.length).toBe(before + 1);
    const last = all[all.length - 1];
    expect(last?.lead["name"]).toBe("E2E CF Relay");
    expect(last?.lead).not.toHaveProperty("turnstileToken");
    expect(last?.turnstile).toMatchObject({ verified: true });
    expect(last?.delivery).toMatch(/^[0-9a-f-]{36}$/);
  });

  test("ERP down: nothing is lost silently, the form offers WhatsApp with the visitor's data", async ({ page, request }) => {
    await mode(request, "down");
    const form = await fillContact(page, "E2E CF Caido");
    await form.getByRole("button", { name: /Enviar|Cotizar|Quiero/ }).click();
    await expect(page.getByTestId("lead-whatsapp-fallback")).toBeVisible();
    const href = await page.getByTestId("lead-whatsapp-link").getAttribute("href");
    expect(href).toMatch(/^https:\/\/wa\.me\/\d+\?text=/);
    expect(decodeURIComponent(href ?? "")).toContain("E2E CF Caido");
  });

  test("ERP too slow (past the Worker's 8 s timeout): WhatsApp as well", async ({ page, request }) => {
    test.setTimeout(60_000);
    await mode(request, "slow");
    const form = await fillContact(page, "E2E CF Lento");
    await form.getByRole("button", { name: /Enviar|Cotizar|Quiero/ }).click();
    await expect(page.getByTestId("lead-whatsapp-fallback")).toBeVisible({ timeout: 20_000 });
  });

  test("the honeypot gets a success and nothing is relayed", async ({ request }) => {
    const before = (await leads(request)).length;
    const res = await request.post("/api/leads", { data: { kind: "contacto", name: "Bot", phone: "61124242", consent: true, website: "http://spam" } });
    expect(res.status()).toBe(201);
    expect((await leads(request)).length).toBe(before);
  });
});
