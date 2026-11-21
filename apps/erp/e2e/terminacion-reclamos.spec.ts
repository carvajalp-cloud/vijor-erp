import { type Page, expect, test } from "@playwright/test";

/**
 * A2 (owner 2026-11-21), at the owner's phone width (390 px): «Calcular terminación anticipada» on a Conecta contract
 * with a resold link (motive with buttons, last day, the carrier penalty of the site, the breakdown, «Confirmar») and
 * customer claims (ticket → «Marcar como reclamo» RC-YYYY-NNNN, `/reclamos` with the traffic light, «Registrar
 * respuesta escrita» stops the clock, the home counter). clientes refusing a direct cancellation of that contract
 * without `terminationReviewed` (409 `calculo_terminacion_requerido`) is checked through its API.
 * Fixtures: clientes `POST /dev/fixtures/conecta` (TEST E2E account, signed 60 days ago, outside the guarantee; the
 * subscription reaches facturacion through `clientes.contrato.activado`, then it is held) and mesa manual tickets.
 * Screenshots (390 px) land in this test's output folder (`test-results/…`).
 */
const USER = process.env["E2E_ADMIN_USER"] ?? "admin@vijor.test";
const PASS = process.env["E2E_PASSWORD"] ?? "vijor-dev-2026";
const CLIENTES = process.env["CLIENTES_URL"] ?? "http://localhost:3012";
const FACT = process.env["FACTURACION_URL"] ?? "http://localhost:3016";
const MESA = process.env["MESA_URL"] ?? "http://localhost:3013";
const DAY = 86_400_000;

test.use({ viewport: { width: 390, height: 844 }, hasTouch: true });

async function login(page: Page) {
  await page.goto("/login");
  await page.getByTestId("login").click();
  await page.waitForURL(/realms\/vijor/);
  await page.locator("#username").fill(USER);
  await page.locator("#password").fill(PASS);
  await page.locator("#kc-login").click();
  await page.waitForURL(/localhost:3101\/?$/);
}

async function api<T>(url: string, init: { method?: string; body?: unknown } = {}): Promise<{ status: number; body: T }> {
  const res = await fetch(url, {
    method: init.method ?? "GET",
    headers: { "content-type": "application/json" },
    ...(init.body !== undefined ? { body: JSON.stringify(init.body) } : {}),
    signal: AbortSignal.timeout(30_000),
  });
  const text = await res.text();
  return { status: res.status, body: (text ? JSON.parse(text) : null) as T };
}

async function shot(page: Page, name: string) {
  await page.screenshot({ path: test.info().outputPath(`${name}.png`), fullPage: true });
}

/** A Panamá calendar day `days` from now ("YYYY-MM-DD"). */
const paDay = (days: number) => new Date(Date.now() - 5 * 3_600_000 + days * DAY).toISOString().slice(0, 10);

test.describe("terminación anticipada con enlace revendido", () => {
  let accountId: string;
  let internetId: string;

  test.beforeAll(async () => {
    const stamp = Date.now().toString(36);
    const fx = await api<{ accountId: string; contracts: { id: string; kind: string; resoldLinkSites: string[] }[] }>(`${CLIENTES}/api/v1/dev/fixtures/conecta`, {
      method: "POST",
      body: {
        company: `TEST E2E Conecta ${stamp}, S.A.`,
        startDaysAgo: 60,
        sites: ["Sede principal", "Sucursal"],
        internetLinks: [{ site: "Sede principal", monthlyPrice: "95.00", speedMbps: 200, carrier: "TEST Operador" }],
      },
    });
    if (fx.status !== 201) throw new Error(`POST /dev/fixtures/conecta answered ${fx.status}: ${JSON.stringify(fx.body)}`);
    accountId = fx.body.accountId;
    const net = fx.body.contracts.find((c) => c.kind === "internet");
    if (!net || net.resoldLinkSites.join() !== "Sede principal") throw new Error(`fixture without the resold link: ${JSON.stringify(fx.body.contracts)}`);
    internetId = net.id;
    // facturacion gets the subscription from clientes.contrato.activado (NATS): wait for it, then hold the account
    let ready = false;
    for (let i = 0; i < 30 && !ready; i++) {
      ready = (await api(`${FACT}/api/v1/contracts/${internetId}/termination-preview?exit=no_renovacion`)).status === 200;
      if (!ready) await new Promise((r) => setTimeout(r, 1000));
    }
    if (!ready) throw new Error("facturacion never received the fixture's contract");
    const hold = await api(`${FACT}/api/v1/dev/billing/hold`, { method: "POST", body: { on: true, accountId } });
    if (hold.status >= 300) throw new Error(`hold answered ${hold.status}`);
  });

  test("clientes refuses a direct cancellation without the calculation (409 calculo_terminacion_requerido)", async () => {
    const r = await api<{ errors: { path: string; code: string }[] }>(`${CLIENTES}/api/v1/contracts/${internetId}/cancel`, {
      method: "POST",
      body: { exit: "anticipada", effectiveDate: paDay(30) },
    });
    expect(r.status).toBe(409);
    expect(r.body.errors[0]).toMatchObject({ path: "terminationReviewed", code: "calculo_terminacion_requerido" });
  });

  test("motivo con botones → último día → penalidad del operador → desglose → confirmar", async ({ page }) => {
    await login(page);
    await page.goto(`/clientes/${accountId}`);
    const form = page.getByTestId(`cancel-form-${internetId}`);
    await page.locator("details", { has: form }).locator("summary").click();
    await expect(form).toBeVisible();

    // the motive is a group of big buttons (radios), never a drop-down list
    await expect(form.locator("select")).toHaveCount(0);
    await form.getByLabel("Motivo de la salida").locator('input[type="radio"][value="anticipada"]').check({ force: true });
    await form.getByLabel("Último día de servicio").fill(paDay(30));
    await form.getByTestId("termination-calc").click();

    // first calculation: the resold site asks for the carrier penalty; Confirmar stays off
    const preview = form.getByTestId("termination-preview");
    await expect(preview).toBeVisible();
    await expect(form.getByTestId("termination-line-enlace-0")).toContainText("Falta la penalidad");
    await expect(form.getByTestId("termination-confirm")).toBeDisabled();

    const site = form.locator('[data-testid^="termination-site-"]').first();
    await expect(site).toContainText("Sede principal");
    await site.getByLabel("Penalidad que cobra el operador").fill("300.00");
    await site.getByLabel("Comprobante (número o archivo)").fill("TEST-COMP-001");
    await form.getByTestId("termination-calc").click();

    const link = form.getByTestId("termination-line-enlace-0");
    await expect(link).toContainText("$300.00");
    await expect(link).toContainText("Cláusula «");
    await expect(form.getByTestId("termination-total")).toContainText("$");
    await expect(form.getByTestId("termination-confirm")).toBeEnabled();
    await form.scrollIntoViewIfNeeded();
    await form.screenshot({ path: test.info().outputPath("01-terminacion-desglose.png") });
    await shot(page, "01b-terminacion-pagina");

    page.once("dialog", (d) => void d.accept());
    await form.getByTestId("termination-confirm").click();
    await expect(form.getByTestId("cancel-result")).toContainText("Terminación registrada", { timeout: 20_000 });
    await form.screenshot({ path: test.info().outputPath("02-terminacion-confirmada.png") });

    // facturacion kept the penalty; clientes recorded the cancellation
    const saved = await api<{ sites: { site: string; carrierPenalty: string | null }[] }>(`${FACT}/api/v1/contracts/${internetId}/termination-inputs`);
    expect(saved.status).toBe(200);
    expect(saved.body.sites[0]).toMatchObject({ site: "Sede principal", carrierPenalty: "300.00" });
    const acct = await api<{ contracts: { id: string; status: string; cancelledAt: string | null }[] }>(`${CLIENTES}/api/v1/accounts/${accountId}`);
    expect(acct.body.contracts.find((c) => c.id === internetId)?.cancelledAt).toBeTruthy();
  });
});

test.describe("reclamos de clientes", () => {
  const extra: string[] = [];

  async function ticket(subject: string): Promise<{ id: string; number: string }> {
    const r = await api<{ id: string; number: string }>(`${MESA}/api/v1/tickets`, { method: "POST", body: { channel: "manual", subject, requester: { name: "E2E Cliente" } } });
    if (r.status !== 201) throw new Error(`POST /tickets answered ${r.status}: ${JSON.stringify(r.body)}`);
    return r.body;
  }

  test.afterAll(async () => {
    // the back-dated claims get their written answer so they do not stay open in dev
    for (const id of extra) await api(`${MESA}/api/v1/tickets/${id}/claim/response`, { method: "POST", body: { text: "E2E respuesta de cierre de la prueba" } });
  });

  test("marcar como reclamo → semáforo en /reclamos → respuesta escrita detiene el reloj → contador del inicio", async ({ page }) => {
    const stamp = Date.now().toString(36);
    // two back-dated claims through the API: one past the 10 business days, one with 3 or fewer left
    const late = await ticket(`E2E reclamo vencido ${stamp}`);
    const lateClaim = await api<{ number: string; display: string }>(`${MESA}/api/v1/tickets/${late.id}/claim`, { method: "POST", body: { category: "facturacion", receivedAt: new Date(Date.now() - 25 * DAY).toISOString() } });
    expect(lateClaim.status).toBe(201);
    expect(lateClaim.body.display).toBe("vencido");
    extra.push(late.id);
    let soon: { number: string; display: string } | undefined;
    for (let d = 9; d <= 15 && soon?.display !== "por_vencer"; d++) {
      const t = await ticket(`E2E reclamo por vencer ${stamp}-${d}`);
      const r = await api<{ number: string; display: string }>(`${MESA}/api/v1/tickets/${t.id}/claim`, { method: "POST", body: { category: "servicio", receivedAt: new Date(Date.now() - d * DAY).toISOString() } });
      expect(r.status).toBe(201);
      extra.push(t.id);
      soon = r.body;
    }
    expect(soon?.display).toBe("por_vencer");

    // the one under test: marked from the ticket in the ERP
    await login(page);
    const own = await ticket(`E2E reclamo del enlace ${stamp}`);
    await page.goto(`/tickets/${own.id}`);
    const panel = page.getByTestId("ticket-claim");
    await expect(panel).toContainText("Reclamo del cliente");
    await expect(panel.locator("select")).toHaveCount(0);
    await panel.getByLabel("Sobre qué es el reclamo").locator('input[type="radio"][value="enlace"]').check({ force: true });
    page.once("dialog", (d) => void d.accept());
    await panel.getByRole("button", { name: "Marcar como reclamo" }).click();
    await expect(page.getByTestId("ticket-claim")).toContainText(/Reclamo RC-\d{4}-\d{4}/, { timeout: 20_000 });
    const number = /RC-\d{4}-\d{4}/.exec((await page.getByTestId("ticket-claim").innerText()) ?? "")?.[0];
    expect(number).toMatch(new RegExp(`^RC-${new Date().getFullYear()}-\\d{4}$`));
    await expect(page.getByTestId("ticket-claim").locator("span.pill", { hasText: "En plazo" })).toBeVisible();
    await page.getByTestId("ticket-claim").scrollIntoViewIfNeeded();
    await page.getByTestId("ticket-claim").screenshot({ path: test.info().outputPath("04-reclamo-detalle.png") });

    // the list: the three traffic lights
    await page.goto("/reclamos");
    await expect(page.getByTestId("claims-counts")).toBeVisible();
    await expect(page.getByTestId(`claim-${number}`).locator("span.pill")).toContainText("En plazo");
    await expect(page.getByTestId(`claim-${soon!.number}`).locator("span.pill")).toContainText("Por vencer");
    await expect(page.getByTestId(`claim-${lateClaim.body.number}`).locator("span.pill")).toContainText("Vencido");
    await shot(page, "03-reclamos-lista");

    // the home counter matches mesa's counts
    const counts = (await api<{ abiertos: number; por_vencer: number; vencido: number }>(`${MESA}/api/v1/claims/counts`)).body;
    expect(counts.vencido).toBeGreaterThanOrEqual(1);
    expect(counts.por_vencer).toBeGreaterThanOrEqual(1);
    await page.goto("/");
    const counter = page.getByTestId("claims-counter");
    await expect(counter).toContainText("Reclamos de clientes");
    await expect(counter).toContainText(String(counts.abiertos));
    await expect(counter).toContainText(String(counts.vencido));
    await counter.scrollIntoViewIfNeeded();
    await counter.screenshot({ path: test.info().outputPath("06-inicio-contador.png") });
    await shot(page, "06b-inicio-pagina");

    // the written answer stops the clock
    await page.goto(`/tickets/${own.id}`);
    const open = page.getByTestId("ticket-claim");
    await open.getByLabel("Respuesta enviada al cliente").fill(`E2E le explicamos por escrito la falla del enlace ${stamp}`);
    await open.getByRole("button", { name: "Registrar respuesta escrita" }).click();
    await expect(page.getByText("Respuesta registrada dentro del plazo: el reloj se detuvo.")).toBeVisible({ timeout: 20_000 });
    await page.reload();
    await expect(page.getByTestId("ticket-claim").locator("span.pill", { hasText: "Respondido" })).toBeVisible();
    await expect(page.getByRole("button", { name: "Registrar respuesta escrita" })).toHaveCount(0);
    await page.getByTestId("ticket-claim").screenshot({ path: test.info().outputPath("05-reclamo-respondido.png") });
    const after = await api<{ status: string; respondedAt: string | null; answeredOnTime: boolean | null }>(`${MESA}/api/v1/tickets/${own.id}/claim`);
    expect(after.body).toMatchObject({ status: "respondido", answeredOnTime: true });

    await page.goto("/reclamos?status=respondido");
    await expect(page.getByTestId(`claim-${number}`)).toContainText("Respondido");
  });
});
