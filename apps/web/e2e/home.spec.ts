import { type Page, expect, test } from "@playwright/test";

/**
 * Home page 2027 (phase 10). The promise flags are switched per browser through the `vijor_test_flags` cookie, which
 * the site honours only with ENV_NAME=dev|test (src/lib/flag-overrides.ts) — production never reads it.
 */
const BASE = process.env["E2E_BASE_URL"] ?? "http://localhost:3100";
const FLAGS = [
  "bono_primer_mes_2027",
  "garantia_30_dias",
  "instalacion_3_cuotas",
  "asistente_whatsapp_24_7",
  "reporte_mensual_automatico",
] as const;
type Flag = (typeof FLAGS)[number];

async function openHome(page: Page, off: Flag[] = []): Promise<void> {
  const value = FLAGS.map((f) => `${f}:${off.includes(f) ? 0 : 1}`).join("|");
  await page.context().addCookies([{ name: "vijor_test_flags", value, url: BASE }]);
  await page.goto("/");
  await expect(page.locator("[data-home='2027']")).toBeVisible();
}

/** Text a visitor can read (SVG labels included). */
async function visibleText(page: Page): Promise<string> {
  return page.evaluate(() => document.body.innerText);
}

/** What each flag controls on the page: a marker that must disappear when the flag is OFF. */
const PROMISE: Record<Flag, RegExp> = {
  bono_primer_mes_2027: /GRATIS|el primero va gratis|te regalamos con el bono/,
  garantia_30_dias: /garantía de 30 días/i,
  instalacion_3_cuotas: /3 cuotas/,
  asistente_whatsapp_24_7: /asistente 24\/7|a cualquier hora/i,
  reporte_mensual_automatico: /reporte mensual|recibes tu reporte|reporte al mes|Cada mes, todo por escrito/i,
};

const SECTIONS = [
  "header",
  "inicio",
  "confianza",
  "te-suena",
  "como-funciona",
  "servicios",
  "rubros",
  "videos",
  "precios",
  "contrato",
  "bono",
  "preguntas",
  "final",
  "footer",
];

test("the 13 parts of the home page appear in order, with a single h1", async ({ page }) => {
  await openHome(page);
  const order = await page
    .locator("[data-home-section]")
    .evaluateAll((els) => els.map((e) => e.getAttribute("data-home-section")));
  expect(order).toEqual(SECTIONS);
  await expect(page.locator("h1")).toHaveCount(1);
  await expect(page.locator("h1")).toHaveText(
    "Si tu internet se cae, nosotros reclamamos. Tú sigues cobrando.",
  );
});

test("prices come from the catalogue: Negocio seguro is 116 and ITBMS is shown", async ({ page }) => {
  await openHome(page);
  await expect(page.locator("[data-package='negocio-seguro']")).toContainText("US$116/mes");
  await expect(page.locator("#inicio")).toContainText("US$26.75 con ITBMS");
  await expect(page.locator("#contrato")).toContainText("3 cuotas mensuales de US$41.67");
});

test("the business selector changes the panel for each of the 8 types", async ({ page }) => {
  await openHome(page);
  const pills = page.locator("[data-rubro]");
  await expect(pills).toHaveCount(8);
  for (let i = 0; i < 8; i++) {
    const pill = pills.nth(i);
    const key = await pill.getAttribute("data-rubro");
    const name = (await pill.innerText()).trim();
    await pill.click();
    await expect(pill).toHaveAttribute("aria-pressed", "true");
    await expect(pills.locator("xpath=self::*[@aria-pressed='true']")).toHaveCount(1);
    const panel = page.locator("[data-rubro-panel]");
    await expect(panel).toHaveAttribute("data-rubro-panel", key!);
    await expect(panel).toContainText(name);
    const wa = await panel.locator("a[href^='https://wa.me/']").getAttribute("href");
    expect(decodeURIComponent(wa!.split("?text=")[1]!)).toBe(
      `Hola, tengo un negocio de ${name.toLowerCase()} y quiero saber cuánto pagaría`,
    );
  }
});

test("every WhatsApp link carries a prewritten message", async ({ page }) => {
  await openHome(page);
  const links = await page
    .locator("a[href*='wa.me']")
    .evaluateAll((els) => els.map((e) => e.getAttribute("href") ?? ""));
  expect(links.length).toBeGreaterThan(10);
  for (const href of links) {
    expect(href).toMatch(/^https:\/\/wa\.me\/50761124242\?text=.+/);
    expect(href).not.toMatch(/ /);
  }
  expect(links).toContain(
    `https://wa.me/50761124242?text=${encodeURIComponent("Hola, quiero Internet vigilado y el bono del primer mes gratis")}`,
  );
  expect(links).toContain(
    `https://wa.me/50761124242?text=${encodeURIComponent("Hola, me interesa Seguridad administrada para mi negocio")}`,
  );
});

test("with every flag ON each promise is shown", async ({ page }) => {
  await openHome(page);
  const text = await visibleText(page);
  for (const flag of FLAGS) expect(text, flag).toMatch(PROMISE[flag]);
  await expect(page.locator("[data-promise='garantia']")).toHaveCount(1);
});

for (const flag of FLAGS) {
  test(`with ${flag} OFF its promise disappears and nothing is left empty`, async ({ page }) => {
    await openHome(page, [flag]);
    const text = await visibleText(page);
    expect(text).not.toMatch(PROMISE[flag]);
    // every other promise is still there
    for (const other of FLAGS.filter((f) => f !== flag)) expect(text, other).toMatch(PROMISE[other]);
    if (flag === "garantia_30_dias") await expect(page.locator("[data-promise='garantia']")).toHaveCount(0);
    if (flag === "bono_primer_mes_2027")
      await expect(page.locator("[data-home-section='bono']")).toHaveCount(0);
    if (flag === "reporte_mensual_automatico")
      await expect(page.locator("[data-promise='reporte']")).toHaveCount(0);
    if (flag === "asistente_whatsapp_24_7")
      await expect(page.locator("[data-faq='asistente']")).toHaveCount(0);
    // no empty card or list item
    const empty = await page
      .locator("[data-home='2027'] li, [data-home='2027'] [data-package], [data-home='2027'] details")
      .evaluateAll((els) => els.filter((e) => e.textContent?.trim() === "").length);
    expect(empty).toBe(0);
  });
}

/** Commercial names of Panama's telecom operators. They live only here, never in the page. */
const BANNED = [
  /Cable\s*&\s*Wireless/i,
  /\bC&W\b/,
  /Cable\s*Onda/i,
  /\bTigo\b/i,
  /\bClaro\b/,
  /Digicel/i,
  /Movistar/i,
  /Telef[oó]nica/i,
  /M[aá]s\s*M[oó]vil/i,
  /\+M[oó]vil/i,
  /Liberty/i,
  /Telecarrier/i,
  /Ufinet/i,
  /Columbus/i,
  /Starlink/i,
  /Hughes\s*Net/i,
];

test("no page text names an internet provider", async ({ page }) => {
  await openHome(page);
  const html = await page.content();
  const text = await visibleText(page);
  const alts = await page
    .locator("[alt], [aria-label], title")
    .evaluateAll((els) =>
      els
        .map(
          (e) =>
            `${e.getAttribute("alt") ?? ""} ${e.getAttribute("aria-label") ?? ""} ${e.textContent ?? ""}`,
        )
        .join(" "),
    );
  for (const word of BANNED) {
    expect(text, String(word)).not.toMatch(word);
    expect(alts, String(word)).not.toMatch(word);
    expect(html, String(word)).not.toMatch(word);
  }
});
