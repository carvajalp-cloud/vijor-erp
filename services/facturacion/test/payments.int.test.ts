import { eq } from "drizzle-orm";
import request from "supertest";
import { afterAll, beforeAll, describe, expect, it } from "vitest";

import { MethodsService } from "../src/application/methods.service.js";
import { nextChargeAt } from "../src/domain/dunning.js";
import { estimatedFee } from "../src/domain/fees.js";
import * as schema from "../src/infrastructure/db/index.js";
import { simulatedWebhook } from "../src/infrastructure/payments/index.js";

import { type Booted, bootFact, cleanup, cleanupLeftovers, forAccount, invoicesOf, outboxPayloads, registerMethod, seedSubscription, stubPdf } from "./support.js";

/** §14.2 payments: setup + consent, charge, retries, final failure, H1a, webhooks, manual payments + withholding, public pay, H3, dev gates. */
let b: Booted;
const since = new Date();
const accounts: string[] = [];
const T0 = new Date("2026-11-07T15:00:00Z");
const at = (min: number) => new Date(T0.getTime() + min * 60_000);
const http = () => request(b.app.getHttpServer());

async function seeded(opts: Parameters<typeof seedSubscription>[2] = { start: T0 }) {
  const s = await seedSubscription(b.app, b.db, opts);
  accounts.push(s.accountId);
  return s;
}

beforeAll(async () => {
  b = await bootFact();
  stubPdf(b.app);
  await cleanupLeftovers(b.db);
});
afterAll(async () => {
  await cleanup(b.app, b.db, accounts, since);
  await b.app.close();
});

describe("payment methods (F10.1)", () => {
  it("the setup page offers only tarjeta and ACH; consent and gateway are checked; the method keeps the consent evidence", async () => {
    const s = await seeded();
    const [setup] = await b.db.select().from(schema.paymentSetups).where(eq(schema.paymentSetups.accountId, s.accountId));
    const view = await http().get(`/api/v1/public/payment-setups/${setup!.id}?token=${setup!.publicToken}`).expect(200);
    expect(view.body).toMatchObject({ company: s.company, status: "pendiente", gateways: ["tarjeta", "ach"] });
    expect(view.body.consentText).toContain("Autorizo a Vijor Networks");
    await http().get(`/api/v1/public/payment-setups/${setup!.id}?token=${"0".repeat(48)}`).expect(404);
    const yappy = await http().post(`/api/v1/public/payment-setups/${setup!.id}/start?token=${setup!.publicToken}`).send({ gateway: "yappy", consent: true }).expect(400);
    expect(yappy.body.errors[0].code).toBe("pasarela_no_disponible");
    const noConsent = await http().post(`/api/v1/public/payment-setups/${setup!.id}/start?token=${setup!.publicToken}`).send({ gateway: "tarjeta", consent: false }).expect(400);
    expect(noConsent.body.errors[0].code).toBe("consentimiento_requerido");
    const started = await http().post(`/api/v1/public/payment-setups/${setup!.id}/start?token=${setup!.publicToken}`).set("user-agent", "TEST navegador").send({ gateway: "tarjeta", consent: true }).expect(200);
    expect(started.body.mode).toBe("simulated");
    await http().post(`/api/v1/dev/pagos/sessions/${encodeURIComponent(started.body.sessionId)}/complete`).send({ outcome: "aprobado", behaviour: "aprobar", at: at(2).toISOString() }).expect(200);
    const [mth] = await b.db.select().from(schema.paymentMethods).where(eq(schema.paymentMethods.accountId, s.accountId));
    expect(mth).toMatchObject({ gateway: "tarjeta", status: "activo", isDefault: true, simulated: true, label: "Tarjeta de prueba •••• 4242" });
    expect(mth?.consent).toMatchObject({ textVersion: expect.any(String), userAgent: "TEST navegador", at: at(2).toISOString(), setupId: setup!.id });
    const [done] = await b.db.select().from(schema.paymentSetups).where(eq(schema.paymentSetups.id, setup!.id));
    expect(done?.status).toBe("completado");
  });
});

describe("charges (F4)", () => {
  it("a method on file is charged right after emission: pagada, factura.pagada, pago.registrado with the card fee", async () => {
    const s = await seeded();
    await registerMethod(b.app, b.db, s.accountId, "aprobar");
    await b.sweep.run(at(1), { accountId: s.accountId });
    const [inv] = await invoicesOf(b.db, s.accountId);
    expect(inv).toMatchObject({ status: "pagada", balance: "0.00" });
    const [p] = await b.db.select().from(schema.payments).where(eq(schema.payments.invoiceId, inv!.id));
    const fee = estimatedFee("tarjeta", "387.34", { cardPercent: "3.50", cardFixed: "0.50", cardItbmsWithholding: "0.50", yappyPercent: "1.00", yappyMin: "0.02", yappyCap: "10.70", achFixed: "0.00", itbmsRate: "0.07" });
    expect(p).toMatchObject({ status: "aprobado", kind: "automatico", attempt: 1, feeEstimated: fee, itbmsWithheld: "12.67" });
    expect(await outboxPayloads(b.db, "facturacion.factura.pagada.v1", since, forAccount(s.accountId))).toHaveLength(1);
    const [reg] = await outboxPayloads(b.db, "facturacion.pago.registrado.v1", since, forAccount(s.accountId));
    expect(reg).toMatchObject({ partial: false, kind: "automatico", balanceAfter: { amount: "0.00", currency: "USD" } });
  });

  it("rechazar_1: attempt 1 rejected (cobro.fallido with the next attempt), attempt 2 approved", async () => {
    const s = await seeded();
    await registerMethod(b.app, b.db, s.accountId, "rechazar_1");
    await b.sweep.run(at(1), { accountId: s.accountId });
    const [fail1] = await outboxPayloads(b.db, "facturacion.cobro.fallido.v1", since, forAccount(s.accountId));
    const next = nextChargeAt(at(1), 1)!;
    expect(fail1).toMatchObject({ attempt: 1, final: false, nextAttemptAt: next.toISOString(), gateway: "tarjeta" });
    await b.sweep.run(next, { accountId: s.accountId });
    const [inv] = await invoicesOf(b.db, s.accountId);
    expect(inv?.status).toBe("pagada");
  });

  it("rechazar: four attempts, the last final; the method fails and a new setup is requested {fallo}", async () => {
    const s = await seeded();
    await registerMethod(b.app, b.db, s.accountId, "rechazar");
    await b.sweep.run(at(1), { accountId: s.accountId });
    for (let n = 1; n <= 3; n++) await b.sweep.run(nextChargeAt(at(1), n)!, { accountId: s.accountId });
    const fails = await outboxPayloads(b.db, "facturacion.cobro.fallido.v1", since, forAccount(s.accountId));
    expect(fails.map((f) => [f["attempt"], f["final"]]).sort()).toEqual([
      [1, false],
      [2, false],
      [3, false],
      [4, true],
    ]);
    const [mth] = await b.db.select().from(schema.paymentMethods).where(eq(schema.paymentMethods.accountId, s.accountId));
    expect(mth?.status).toBe("fallido");
    const asked = await outboxPayloads(b.db, "facturacion.medio_pago.solicitado.v1", since, forAccount(s.accountId));
    expect(asked.map((a) => a["reason"])).toContain("fallo");
    const [inv] = await invoicesOf(b.db, s.accountId);
    expect(inv).toMatchObject({ status: "emitida", nextChargeAt: null });
  });

  it("H1a: a method registered after emission schedules the charge at once", async () => {
    const s = await seeded();
    await b.sweep.run(at(1), { accountId: s.accountId });
    let [inv] = await invoicesOf(b.db, s.accountId);
    expect(inv).toMatchObject({ status: "emitida", nextChargeAt: null });
    await registerMethod(b.app, b.db, s.accountId, "aprobar", at(30));
    [inv] = await invoicesOf(b.db, s.accountId);
    expect(inv?.nextChargeAt?.toISOString()).toBe(at(30).toISOString());
    await b.sweep.run(at(31), { accountId: s.accountId });
    [inv] = await invoicesOf(b.db, s.accountId);
    expect(inv?.status).toBe("pagada");
  });

  it("H3: a payment that never gets an answer is rejected sin_respuesta after the timeout and the schedule continues", async () => {
    const s = await seeded();
    await registerMethod(b.app, b.db, s.accountId, "colgar");
    await b.sweep.run(at(1), { accountId: s.accountId });
    const [inv] = await invoicesOf(b.db, s.accountId);
    let [p] = await b.db.select().from(schema.payments).where(eq(schema.payments.invoiceId, inv!.id));
    expect(p?.status).toBe("pendiente");
    await b.sweep.run(at(60 * 71), { accountId: s.accountId });
    [p] = await b.db.select().from(schema.payments).where(eq(schema.payments.invoiceId, inv!.id));
    expect(p?.status).toBe("pendiente");
    await b.sweep.run(at(60 * 73), { accountId: s.accountId });
    [p] = await b.db.select().from(schema.payments).where(eq(schema.payments.invoiceId, inv!.id));
    expect(p).toMatchObject({ status: "rechazado", errorCode: "sin_respuesta", methodInvalid: false });
    const [f] = await outboxPayloads(b.db, "facturacion.cobro.fallido.v1", since, forAccount(s.accountId));
    expect(f).toMatchObject({ attempt: 1, final: false });
  });
});

describe("page payments, webhooks and manual payments", () => {
  it("public pay: wrong token 404; Yappy session completed by a signed webhook; a redelivery is a no-op; a bad signature is 401", async () => {
    const s = await seeded();
    await b.sweep.run(at(1), { accountId: s.accountId });
    const [inv] = await invoicesOf(b.db, s.accountId);
    await http().post(`/api/v1/public/invoices/${inv!.id}/pay?token=${"a".repeat(48)}`).send({ gateway: "yappy" }).expect(404);
    await http().get(`/api/v1/public/invoices/${inv!.id}?token=nope`).expect(404);
    const bad = await http().post(`/api/v1/public/invoices/${inv!.id}/pay?token=${inv!.publicToken}`).send({ gateway: "ach" }).expect(400);
    expect(bad.body.errors[0].code).toBe("pasarela_no_disponible");
    const started = await http().post(`/api/v1/public/invoices/${inv!.id}/pay?token=${inv!.publicToken}`).send({ gateway: "yappy" }).expect(200);
    expect(started.body.mode).toBe("simulated");
    const n = { kind: "pago" as const, externalId: `TEST-${inv!.id}`, sessionRef: started.body.sessionId as string, gatewayRef: "SIM-0123456789abcdef", status: "aprobado" as const };
    const w = simulatedWebhook(n);
    const post = () => http().post("/api/v1/webhooks/pagos/yappy").set(w.headers).send(w.rawBody.toString());
    expect((await post().expect(200)).body).toMatchObject({ duplicate: false });
    expect((await post().expect(200)).body).toMatchObject({ duplicate: true });
    await http().post("/api/v1/webhooks/pagos/yappy").set({ ...w.headers, "x-vijor-sim-signature": "sha256=00" }).send(w.rawBody.toString()).expect(401);
    const [paid] = await invoicesOf(b.db, s.accountId);
    expect(paid?.status).toBe("pagada");
    const view = await http().get(`/api/v1/public/invoices/${inv!.id}?token=${inv!.publicToken}`).expect(200);
    expect(view.body).toMatchObject({ status: "pagada", balance: "0.00", pacSimulated: true, overdueDays: null });
    expect(view.body.accountId).toBeUndefined();
  });

  it("manual payment partial then total with an ITBMS withholding (M15): two pago.registrado, caps enforced", async () => {
    const s = await seeded();
    await b.sweep.run(at(1), { accountId: s.accountId });
    const [inv] = await invoicesOf(b.db, s.accountId);
    const url = `/api/v1/invoices/${inv!.id}/manual-payments`;
    const paidAt = at(60).toISOString();
    const over = await http().post(url).send({ amount: "400.00", paidAt, reference: "TEST TR-1", channel: "transferencia" }).expect(400);
    expect(over.body.errors[0].code).toBe("monto_invalido");
    await http().post(url).send({ amount: "100.00", paidAt, reference: "TEST TR-1", channel: "transferencia" }).expect(201);
    expect((await http().get(`/api/v1/invoices/${inv!.id}`).expect(200)).body).toMatchObject({ maxWithholding: "12.67" });
    const tooMuch = await http().post(url).send({ amount: "200.00", paidAt, reference: "TEST TR-2", channel: "transferencia", withholdingAmount: "12.68", withholdingCertificate: "CERT-1" }).expect(400);
    expect(tooMuch.body.errors[0].code).toBe("retencion_invalida");
    const done = await http().post(url).send({ amount: "274.67", paidAt, reference: "TEST TR-2", channel: "transferencia", withholdingAmount: "12.67", withholdingCertificate: "CERT-1" }).expect(201);
    expect(done.body).toMatchObject({ balance: "0.00", status: "pagada" });
    expect((await http().get(`/api/v1/invoices/${inv!.id}`).expect(200)).body).toMatchObject({ maxWithholding: "0.00" });
    const regs = await outboxPayloads(b.db, "facturacion.pago.registrado.v1", since, forAccount(s.accountId));
    expect(regs.map((r) => [r["kind"], (r["amount"] as { amount: string }).amount, r["partial"]]).sort()).toEqual([
      ["manual", "100.00", true],
      ["manual", "274.67", false],
      ["retencion", "12.67", true],
    ]);
    expect(await outboxPayloads(b.db, "facturacion.factura.pagada.v1", since, forAccount(s.accountId))).toHaveLength(1);
  });

  it("charge endpoint: 409 sin_medio_pago without a method; dev simulators: 403 dev_only outside dev/test, 403 modo_real with real payments", async () => {
    const s = await seeded();
    await b.sweep.run(at(1), { accountId: s.accountId });
    const [inv] = await invoicesOf(b.db, s.accountId);
    const r = await http().post(`/api/v1/invoices/${inv!.id}/charge`).send({}).expect(409);
    expect(r.body.errors[0].code).toBe("sin_medio_pago");
    const env = b.env as { ENV_NAME: string; PAYMENTS_MODE: string };
    try {
      env.ENV_NAME = "staging";
      expect((await http().post("/api/v1/dev/billing/run").send({ accountId: s.accountId }).expect(403)).body.errors[0].code).toBe("dev_only");
      expect((await http().post("/api/v1/dev/pagos/sessions/sim-pay:yappy:x/complete").send({ outcome: "aprobado" }).expect(403)).body.errors[0].code).toBe("dev_only");
      env.ENV_NAME = "test";
      env.PAYMENTS_MODE = "real";
      expect((await http().post("/api/v1/dev/pagos/sessions/sim-pay:yappy:x/complete").send({ outcome: "aprobado" }).expect(403)).body.errors[0].code).toBe("modo_real");
    } finally {
      env.ENV_NAME = "test";
      env.PAYMENTS_MODE = "simulated";
    }
    expect(b.app.get(MethodsService).pullGateways()).toEqual(["tarjeta", "ach"]);
  });
});
