import { expect, test } from "@playwright/test";

import { BILLING_UNAVAILABLE, LOCK_COBRO, LOCK_GARANTIA, LOCK_PAC, NETOPS_FLAG_CONTROLS, NO_CONTROL_FLAGS, type BillingLockStatus, billingLock } from "../src/lib/flags";

/**
 * Phase 4 (CONTRACT §14.3, §10.1, §17 B5, M13): an admin logs in, finds the dev billing fixture's invoice with the
 * "Prueba" pill, records a manual payment until it is "Pagada", sees the frozen prices on the account's "Facturación"
 * tab and gets a termination preview from the cancellation form. The billingLock table is asserted here too (Phase 8
 * also runs the locks as vitest unit tests, `src/lib/flags.test.ts`). The fixture account is held (§17 H1b), so the real sweep never touches it.
 */
const USER = process.env["E2E_ADMIN_USER"] ?? "admin@vijor.test";
const PASS = process.env["E2E_PASSWORD"] ?? "vijor-dev-2026";
const FACT = process.env["FACTURACION_URL"] ?? "http://localhost:3016";

interface Fixture { accountId: string; subscriptionId: string; invoiceId: string; invoiceToken: string; setupId: string; setupToken: string }

test.describe("billingLock (§10.1 table)", () => {
  const prod = (x: Partial<BillingLockStatus> = {}): BillingLockStatus => ({
    envName: "prod",
    billingEnabled: true,
    paymentsMode: "real",
    pacMode: "real",
    gateways: ["tarjeta", "ach", "yappy"],
    ...x,
  });

  test("dev/test unlocks the billing flags; /status failing locks them", () => {
    for (const env of ["dev", "test"]) {
      for (const f of ["cobro_automatico", "garantia_primer_mes", "combo_10", "precio_congelado_12m", "salida_por_sla"]) {
        expect(billingLock(f, prod({ envName: env, paymentsMode: "simulated", pacMode: "simulated", gateways: [] }))).toBeNull();
      }
    }
    expect(billingLock("cobro_automatico", null)).toBe(BILLING_UNAVAILABLE);
    expect(billingLock("combo_10", null)).toBe(BILLING_UNAVAILABLE);
    // flags outside the table are never locked by billing
    expect(billingLock("mfa_cuentas", null)).toBeNull();
    expect(billingLock("usuario_adicional_automatico", prod({ pacMode: "simulated" }))).toBeNull();
  });

  test("cobro_automatico needs billing on, real payments + PAC and tarjeta and ach", () => {
    expect(billingLock("cobro_automatico", prod())).toBeNull();
    expect(billingLock("cobro_automatico", prod({ gateways: ["tarjeta"] }))).toBe(LOCK_COBRO);
    expect(billingLock("cobro_automatico", prod({ gateways: ["ach", "yappy"] }))).toBe(LOCK_COBRO);
    expect(billingLock("cobro_automatico", prod({ paymentsMode: "simulated" }))).toBe(LOCK_COBRO);
    expect(billingLock("cobro_automatico", prod({ pacMode: "simulated" }))).toBe(LOCK_COBRO);
    expect(billingLock("cobro_automatico", prod({ billingEnabled: false }))).toBe(LOCK_COBRO);
  });

  test("garantia_primer_mes needs real payments + PAC and at least one gateway", () => {
    expect(billingLock("garantia_primer_mes", prod({ gateways: ["yappy"] }))).toBeNull();
    expect(billingLock("garantia_primer_mes", prod({ gateways: [] }))).toBe(LOCK_GARANTIA);
    expect(billingLock("garantia_primer_mes", prod({ paymentsMode: "simulated" }))).toBe(LOCK_GARANTIA);
    expect(billingLock("garantia_primer_mes", prod({ billingEnabled: false }))).toBe(LOCK_GARANTIA);
  });

  test("combo_10, precio_congelado_12m and salida_por_sla need billing on and a real PAC", () => {
    for (const f of ["combo_10", "precio_congelado_12m", "salida_por_sla"]) {
      expect(billingLock(f, prod({ paymentsMode: "simulated", gateways: [] }))).toBeNull();
      expect(billingLock(f, prod({ pacMode: "simulated" }))).toBe(LOCK_PAC);
      expect(billingLock(f, prod({ billingEnabled: false }))).toBe(LOCK_PAC);
    }
  });

  test("lock lists: mfa_cuentas has no control; usuario_adicional_automatico waits for the NetOps monthly count (Phase 8)", () => {
    expect(NO_CONTROL_FLAGS).toEqual(["mfa_cuentas"]);
    expect(NETOPS_FLAG_CONTROLS["usuario_adicional_automatico"]).toEqual(["usage.monthly_count"]);
  });
});

test.describe("facturación en el ERP", () => {
  let fx: Fixture;

  test.beforeAll(async () => {
    // §14.3: the dev fixture (held account, sample S1 subscription, one emitted simulated invoice, open setup)
    const res = await fetch(`${FACT}/api/v1/dev/fixtures/billing`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ company: `TEST E2E erp ${Date.now().toString(36)}` }),
      signal: AbortSignal.timeout(30_000),
    });
    if (res.status !== 201) throw new Error(`POST /dev/fixtures/billing answered ${res.status}: ${await res.text()}`);
    fx = (await res.json()) as Fixture;
  });

  test("factura de prueba → pago manual → Pagada; precios congelados; vista previa de cancelación", async ({ page }) => {
    await page.goto("/login");
    await page.getByTestId("login").click();
    await page.waitForURL(/realms\/vijor/);
    await page.locator("#username").fill(USER);
    await page.locator("#password").fill(PASS);
    await page.locator("#kc-login").click();
    await page.waitForURL(/localhost:3101\/?$/);

    // the list shows the fixture invoice with the "Prueba" pill (simulated PAC) and the simulated-mode banner
    await page.goto(`/facturacion?accountId=${fx.accountId}`);
    await expect(page.getByTestId("billing-simulated")).toContainText("Modo simulado");
    const row = page.getByTestId("invoice-row").first();
    await expect(row).toBeVisible();
    await expect(row.locator("span.pill", { hasText: "Prueba" })).toBeVisible();

    // detail → manual payment of the whole balance → "Pagada"
    await row.getByRole("link").first().click();
    await page.waitForURL(new RegExp(`/facturacion/${fx.invoiceId}$`));
    await expect(page.getByTestId("invoice-cufe")).not.toHaveText("—");
    const form = page.getByTestId("manual-payment");
    // the withholding cap comes from facturacion (`maxWithholding`)
    await form.locator("summary", { hasText: "Retención de ITBMS" }).click();
    await expect(form).toContainText(/Máximo: \$\d+\.\d{2} \(50 % del ITBMS pendiente\)\./);
    await form.getByLabel("Referencia").fill(`E2E-${Date.now().toString(36)}`);
    await form.getByRole("button", { name: "Registrar pago manual" }).click();
    // the server action revalidates the page: the paid invoice re-renders without the payment form
    await expect(form).toHaveCount(0, { timeout: 20_000 });
    await expect(page.locator("span.pill", { hasText: "Pagada" }).first()).toBeVisible();
    await expect(page.getByTestId("invoice-balance")).toHaveText("$0.00");

    // the account's billing tab shows the signed (frozen) prices
    await page.goto(`/clientes/${fx.accountId}?tab=facturacion`);
    await expect(page.getByTestId("frozen-prices").first()).toContainText("Precios firmados (congelados)");

    // A2: «Calcular terminación anticipada»: motive (buttons) + date → breakdown from facturacion (basis + clause per line)
    const cancel = page.getByTestId("component-cancel").first();
    await cancel.locator("summary").click();
    // "No renovar" (the default) needs no date: facturacion previews at the current term end
    await expect(cancel.getByLabel("Último día de servicio")).toHaveCount(0);
    await cancel.getByTestId("termination-calc").click();
    await expect(cancel.getByTestId("termination-preview")).toContainText("Sin cargo");
    // Select renders as buttons (radios) since 2026-11-08: pick the option by its value
    await cancel.getByLabel("Motivo de la salida").locator('input[type="radio"][value="anticipada"]').check({ force: true });
    const inTwoMonths = new Date(Date.now() + 60 * 86_400_000).toISOString().slice(0, 10);
    await cancel.getByLabel("Último día de servicio").fill(inTwoMonths);
    await cancel.getByTestId("termination-calc").click();
    await expect(cancel.getByTestId("termination-preview")).toContainText(/Cargo por terminación|Sin cargo/);
    await expect(cancel.getByTestId("termination-preview")).toContainText("Cláusula «Terminación anticipada»");
  });
});
