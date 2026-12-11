import { type Page, expect, test } from "@playwright/test";

/**
 * Home page 2027 and its section pages (phase 10, split in p31; free-diagnosis offer in phase 11). The promise flags
 * are switched per browser through the `vijor_test_flags` cookie, which the site honours only with ENV_NAME=dev|test
 * (src/lib/flag-overrides.ts) — production never reads it.
 */
const BASE = process.env["E2E_BASE_URL"] ?? "http://localhost:3100";
const FLAGS = [
  "bono_primer_mes_2027",
  "garantia_30_dias",
  "instalacion_3_cuotas",
  "asistente_whatsapp_24_7",
  "reporte_mensual_automatico",
  "instalacion_gratis_fundadores",
] as const;
type Flag = (typeof FLAGS)[number];

const WA_DIAGNOSTICO = "Hola, tengo un negocio y quiero el diagnóstico gratis de mi internet";

async function open(page: Page, path = "/", off: Flag[] = []): Promise<void> {
  const value = FLAGS.map((f) => `${f}:${off.includes(f) ? 0 : 1}`).join("|");
  await page.context().addCookies([{ name: "vijor_test_flags", value, url: BASE }]);
  await page.goto(path);
  await expect(page.locator("[data-home='2027']")).toBeVisible();
}

/** Text a visitor can read (SVG labels included). */
async function visibleText(page: Page): Promise<string> {
  return page.evaluate(() => document.body.innerText);
}

/** What each flag controls on the home page: a marker that must disappear when the flag is OFF. */
const PROMISE: Record<Flag, RegExp> = {
  bono_primer_mes_2027: /1er mes GRATIS|primer mes es GRATIS|el primero va gratis/,
  garantia_30_dias: /garantía de 30 días/i,
  instalacion_3_cuotas: /3 cuotas/,
  asistente_whatsapp_24_7: /a cualquier hora/i,
  reporte_mensual_automatico: /reporte mensual|Cada mes, todo por escrito/i,
  instalacion_gratis_fundadores: /primeros 10 negocios/,
};

test("the home page parts appear in order, with a single h1", async ({ page }) => {
  await open(page);
  const order = await page
    .locator("[data-home-section]")
    .evaluateAll((els) => els.map((e) => e.getAttribute("data-home-section")));
  expect(order).toEqual(["header", "inicio", "confianza", "precios", "calculadora", "bono", "explorar", "final", "footer"]);
  await expect(page.locator("h1")).toHaveCount(1);
  await expect(page.locator("#inicio")).toContainText("Solo negocios · Funciona con tu internet actual");
  await expect(page.locator("#inicio")).toContainText("15 minutos en tu local · sin compromiso · solo negocios");
  await expect(page.locator("[data-home-section='final']")).toContainText("Solo negocios.");
});

test("one package up front: Vigilado from the catalogue, the others in one line, no badge", async ({ page }) => {
  await open(page);
  await expect(page.locator("[data-package]")).toHaveCount(1);
  await expect(page.locator("[data-package='vigilado']")).toContainText("US$25/mes");
  await expect(page.locator("[data-package-more]")).toContainText("Negocio seguro (US$116/mes)");
  await expect(page.locator("[data-package-more]")).toContainText("Siempre abierto (+ segundo enlace)");
  await expect(page.locator("[data-package-more] a").first()).toHaveAttribute("href", "/nuestros-servicios");
  await expect(page.locator("#inicio")).toContainText("US$26.75 con ITBMS");
  const text = await visibleText(page);
  expect(text).not.toMatch(/MÁS ELEGIDO/);
  expect(text).not.toMatch(/desde 2010/);
  expect(text).toMatch(/desde 2009/);
  expect(text).toMatch(/= US\$400 \+ ITBMS/);
  expect(text).toMatch(/la instalación es gratis: US\$275 \+ ITBMS el primer año/);
});

test("every WhatsApp link carries a prewritten message; the general one asks for the diagnosis", async ({ page }) => {
  await open(page);
  const links = await page
    .locator("a[href*='wa.me']")
    .evaluateAll((els) => els.map((e) => e.getAttribute("href") ?? ""));
  expect(links.length).toBeGreaterThanOrEqual(5);
  for (const href of links) {
    expect(href).toMatch(/^https:\/\/wa\.me\/50761124242\?text=.+/);
    expect(href).not.toMatch(/ /);
    expect(decodeURIComponent(href.split("?text=")[1]!)).toBe(WA_DIAGNOSTICO);
  }
});

test("the services page keeps each service's own message", async ({ page }) => {
  await open(page, "/nuestros-servicios");
  const links = await page
    .locator("a[href*='wa.me']")
    .evaluateAll((els) => els.map((e) => decodeURIComponent((e.getAttribute("href") ?? "").split("?text=")[1] ?? "")));
  expect(links).toContain("Hola, me interesa Seguridad administrada para mi negocio");
  expect(links).toContain(WA_DIAGNOSTICO);
});

test("the downtime calculator: zero, decimals and large numbers", async ({ page }) => {
  await open(page);
  const sales = page.locator("[data-calc='sales']");
  const hours = page.locator("[data-calc='hours']");
  const result = page.locator("[data-calc='result']");
  await expect(hours).toHaveValue("1");
  await expect(result).toHaveText("Escribe cuánto vendes en una hora.");
  await sales.fill("0");
  await expect(result).toHaveText("Escribe cuánto vendes en una hora.");
  await sales.fill("12.5");
  await hours.fill("1.5");
  await expect(result).toHaveText("Pierdes cerca de US$18.75 al mes. Vigilado cuesta US$25.");
  await sales.fill("1500");
  await hours.fill("4");
  await expect(result).toHaveText("Pierdes cerca de US$6,000 al mes. Vigilado cuesta US$25.");
  await sales.fill("99999999999");
  await hours.fill("99999");
  await expect(result).toHaveText("Pierdes cerca de US$744,000,000 al mes. Vigilado cuesta US$25.");
  const cta = await page.locator("[data-home-section='calculadora'] a[href*='wa.me']").getAttribute("href");
  expect(decodeURIComponent(cta!.split("?text=")[1]!)).toBe(WA_DIAGNOSTICO);
});

test("with every flag ON each promise is shown", async ({ page }) => {
  await open(page);
  const text = await visibleText(page);
  for (const flag of FLAGS) expect(text, flag).toMatch(PROMISE[flag]);
});

for (const flag of FLAGS) {
  test(`with ${flag} OFF its promise disappears and nothing is left empty`, async ({ page }) => {
    await open(page, "/", [flag]);
    const text = await visibleText(page);
    expect(text).not.toMatch(PROMISE[flag]);
    for (const other of FLAGS.filter((f) => f !== flag)) {
      // the founders' lines inside the bonus section go away with it
      if (flag === "bono_primer_mes_2027" && other === "instalacion_gratis_fundadores") continue;
      expect(text, other).toMatch(PROMISE[other]);
    }
    if (flag === "bono_primer_mes_2027") await expect(page.locator("[data-home-section='bono']")).toHaveCount(0);
    if (flag === "reporte_mensual_automatico") await expect(page.locator("[data-promise='reporte']")).toHaveCount(0);
    if (flag === "instalacion_gratis_fundadores") {
      await expect(page.locator("[data-promise='fundadores']")).toHaveCount(0);
      expect(text).toMatch(/La instalación de US\$125 se paga una sola vez\./);
    }
    const empty = await page
      .locator("[data-home='2027'] li, [data-home='2027'] [data-package], [data-home='2027'] details")
      .evaluateAll((els) => els.filter((e) => e.textContent?.trim() === "").length);
    expect(empty).toBe(0);
  });
}

test("/contrato: the bonus, the founders and the diagnosis together; cancellation text unchanged", async ({ page }) => {
  await open(page, "/contrato");
  const bono = page.locator("[data-home-section='bono']");
  await expect(bono).toContainText("Tu primer mes es GRATIS");
  await expect(bono).toContainText("Y si eres de los primeros 10 negocios, también la instalación es GRATIS.");
  await expect(bono).toContainText("Antes te hacemos un diagnóstico gratis de 15 minutos en tu local");
  await expect(bono).toContainText("Pide tu diagnóstico gratis →");
  await expect(page.locator("[data-home-section='contrato']")).toContainText("el mes que te regalamos con el bono");
});

test("/preguntas: the diagnosis and the free installation, in the page and in the FAQPage JSON-LD", async ({ page }) => {
  await open(page, "/preguntas");
  await expect(page.locator("[data-faq='diagnostico']")).toHaveCount(1);
  await expect(page.locator("[data-faq='instalacionGratis']")).toContainText("Después cuesta US$125 una sola vez, o 3 cuotas sin recargo.");
  await expect(page.locator("[data-faq='instalacion']")).toContainText("Para los primeros 10 negocios que firmen contrato anual, es gratis.");
  const ld = await page.locator("script[type='application/ld+json']").allTextContents();
  const faq = ld.join("\n");
  expect(faq).toContain("¿Qué es el diagnóstico gratis?");
  expect(faq).toContain("¿La instalación es gratis?");

  await open(page, "/preguntas", ["instalacion_gratis_fundadores"]);
  await expect(page.locator("[data-faq='diagnostico']")).toHaveCount(1);
  await expect(page.locator("[data-faq='instalacionGratis']")).toHaveCount(0);
  expect(await visibleText(page)).not.toMatch(/primeros 10 negocios/);
});

test("/cotizar offers the free diagnosis first and ?plan=diagnostico selects it", async ({ page }) => {
  await open(page, "/cotizar");
  const plans = page.getByRole("radiogroup", { name: "Plan de interés" }).getByRole("radio");
  await expect(plans.first()).toHaveAccessibleName("Quiero el diagnóstico gratis");
  await expect(plans.first()).toBeChecked();
  await open(page, "/cotizar?plan=vigilado");
  // the Vigilado package and the "Internet vigilado" service share the code `vigilado`: check the value, not the label
  await expect(page.locator("input[name='planCode']:checked")).toHaveValue("vigilado");
  await open(page, "/cotizar?plan=diagnostico");
  await expect(page.getByRole("radio", { name: "Quiero el diagnóstico gratis" })).toBeChecked();
});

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

for (const path of ["/", "/contrato", "/preguntas"]) {
  test(`no text on ${path} names an internet provider`, async ({ page }) => {
    await open(page, path);
    const html = await page.content();
    const text = await visibleText(page);
    for (const word of BANNED) {
      expect(text, String(word)).not.toMatch(word);
      expect(html, String(word)).not.toMatch(word);
    }
  });
}
