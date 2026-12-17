import { expect, test } from "@playwright/test";

/**
 * Phase 14: the seven datasheets at /servicios/<slug>, their PDFs, the links from /nuestros-servicios and the server
 * inventory on /cotizar. The server promises (24/7 person, response times, 48-hour report) stay hidden while the
 * `servidores_tiempos` flag is off; the servers PDF is not published yet.
 */
const BASE = process.env["E2E_BASE_URL"] ?? "http://localhost:3100";
const SERVICES = ["internet-vigilado", "siempre-en-linea", "seguridad-administrada", "asistente-microsoft-365", "wifi-portal-resenas", "internet-vijor"];
const SERVERS = "servidores-vigilados";

test.beforeEach(async ({ page }) => {
  await page.context().addCookies([{ name: "vijor_test_flags", value: "servidores_tiempos:0", url: BASE }]);
});

test("every datasheet renders with its heading and quote action", async ({ page }) => {
  await page.goto("/nuestros-servicios");
  const links = page.locator("a[href^='/servicios/']");
  const hrefs = [...new Set(await links.evaluateAll((as) => as.map((a) => a.getAttribute("href") ?? "")))];
  expect(hrefs.length).toBe(7);
  for (const href of hrefs) {
    await page.goto(href);
    await expect(page.locator("h1")).toBeVisible();
    await expect(page.locator("a[href^='/cotizar?plan=']").first()).toBeVisible();
  }
});

test("service PDFs are served; the servers PDF is not linked", async ({ page, request }) => {
  await page.goto(`/servicios/${SERVERS}`);
  await expect(page.locator("a[href$='.pdf']")).toHaveCount(0);
  await expect(page.getByText("24/7")).toHaveCount(0);
  await expect(page.getByText("48 horas")).toHaveCount(0);
  for (const slug of SERVICES) {
    const res = await request.get(`/fichas/${slug}.pdf`);
    expect(res.status()).toBe(200);
    expect(res.headers()["content-type"]).toContain("pdf");
  }
});

test("cotizar asks for the server inventory when servers are chosen", async ({ page }) => {
  await page.goto("/cotizar?plan=servidores");
  await page.getByRole("radio", { name: "Servidores vigilados y parchados con IA" }).check({ force: true });
  await page.locator("#serverCount").fill("2");
  await expect(page.locator("#srvOs1")).toBeVisible();
  await expect(page.locator("#srvName1")).toBeVisible();
  await expect(page.locator("#srvRole1")).toBeVisible();
  await page.locator("#planCode label").last().click();
  await expect(page.locator("#serverCount")).toHaveCount(0);
});
