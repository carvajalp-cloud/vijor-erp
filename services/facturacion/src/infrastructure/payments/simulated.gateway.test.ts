import { describe, expect, it } from "vitest";

import {
  SIM_LABELS,
  SIM_REJECTION_MESSAGE,
  SIM_SIGNATURE_HEADER,
  SimulatedGateway,
  attemptOfKey,
  behaviourOfRef,
  parseSimSessionRef,
  parseSimToken,
  simGatewayRef,
  simToken,
  simulatedWebhook,
  simulatedYappyQuery,
} from "./simulated.gateway.js";
import { type ChargeInput, GatewayUnsupportedError, WebhookPayloadError, WebhookSignatureError } from "./types.js";
import { signHeaderHmac } from "./webhook-signature.js";

const INVOICE = "7a1c3e2b-1111-4a4a-9b9b-000000000001";
const customer = { accountId: "7a1c3e2b-2222-4a4a-9b9b-000000000002", company: "TEST Empresa, S.A.", email: "pagos@test.pa", whatsapp: "+50760000000" };

function chargeOf(tokenRef: string, attempt: number): ChargeInput {
  return { idempotencyKey: `charge:${INVOICE}:${attempt}`, tokenRef, amount: "484.18", currency: "USD", description: "Factura FAC-2026-000001", invoiceNumber: "FAC-2026-000001", attempt, customer };
}

const tarjeta = new SimulatedGateway("tarjeta");
const ach = new SimulatedGateway("ach");
const yappy = new SimulatedGateway("yappy");

describe("simulated gateways: shape (§6.1, §17 B4)", () => {
  it("tarjeta and ach are pull, yappy is page; all simulated; labels", () => {
    expect([tarjeta.mode, ach.mode, yappy.mode]).toEqual(["pull", "pull", "page"]);
    expect([tarjeta.simulated, ach.simulated, yappy.simulated]).toEqual([true, true, true]);
    expect(tarjeta.label).toBe("Tarjeta de prueba •••• 4242");
    expect(ach.label).toBe("Cuenta ACH de prueba •••• 0001");
    expect(yappy.label).toBe("Yappy de prueba 6000-0000");
    expect(SIM_LABELS.yappy).toBe(yappy.label);
  });

  it("tokens and session refs round-trip; garbage is rejected", () => {
    expect(parseSimToken(simToken("tarjeta", "rechazar_1", "abc"))).toEqual({ gateway: "tarjeta", behaviour: "rechazar_1", id: "abc" });
    expect(parseSimToken("sim:tarjeta:explotar:abc")).toBeNull();
    expect(parseSimToken("sim:paypal:aprobar:abc")).toBeNull();
    expect(parseSimToken("tok_123")).toBeNull();
    expect(parseSimToken("sim:tarjeta:aprobar:")).toBeNull();
    expect(parseSimSessionRef("sim-set:ach:s1")).toEqual({ kind: "setup", gateway: "ach", id: "s1" });
    expect(parseSimSessionRef("sim-pay:yappy:p1")).toEqual({ kind: "payment", gateway: "yappy", id: "p1" });
    expect(parseSimSessionRef("sim-pay:bitcoin:p1")).toBeNull();
    expect(parseSimSessionRef("other:tarjeta:p1")).toBeNull();
  });

  it("gatewayRef = SIM- + 16 hex, deterministic per key, carrying the behaviour", () => {
    const a = simGatewayRef("charge:x:1", "rechazar");
    expect(a).toMatch(/^SIM-[0-9a-f]{16}$/);
    expect(simGatewayRef("charge:x:1", "rechazar")).toBe(a);
    expect(simGatewayRef("charge:x:2", "rechazar")).not.toBe(a);
    expect(behaviourOfRef(a)).toBe("rechazar");
    expect(behaviourOfRef(simGatewayRef("k", "colgar"))).toBe("colgar");
    expect(behaviourOfRef(simGatewayRef("k", null))).toBeNull();
    expect(behaviourOfRef("TX-123")).toBeNull();
    expect(attemptOfKey(`charge:${INVOICE}:3`)).toBe(3);
    expect(attemptOfKey(`pay:${INVOICE}:s`)).toBe(1);
  });
});

describe("simulated charge behaviours", () => {
  it("aprobar approves every attempt with an immediate tarjeta outcome", async () => {
    const out = await tarjeta.charge(chargeOf(simToken("tarjeta", "aprobar", "m1"), 1));
    expect(out).toEqual({ status: "aprobado", gatewayRef: simGatewayRef(`charge:${INVOICE}:1`, "aprobar") });
  });

  it("rechazar_1 rejects attempt 1 and approves attempt 2", async () => {
    const token = simToken("tarjeta", "rechazar_1", "m1");
    const first = await tarjeta.charge(chargeOf(token, 1));
    expect(first).toMatchObject({ status: "rechazado", message: SIM_REJECTION_MESSAGE, methodInvalid: false });
    expect(first.gatewayRef).toMatch(/^SIM-/);
    expect(await tarjeta.charge(chargeOf(token, 2))).toMatchObject({ status: "aprobado" });
    expect(await tarjeta.charge(chargeOf(token, 4))).toMatchObject({ status: "aprobado" });
  });

  it("rechazar rejects every attempt and sets methodInvalid on attempt 4", async () => {
    const token = simToken("tarjeta", "rechazar", "m1");
    for (const attempt of [1, 2, 3]) {
      expect(await tarjeta.charge(chargeOf(token, attempt))).toMatchObject({ status: "rechazado", methodInvalid: false, message: "Pago de prueba rechazado" });
    }
    expect(await tarjeta.charge(chargeOf(token, 4))).toMatchObject({ status: "rechazado", methodInvalid: true });
  });

  it("colgar leaves the tarjeta payment pending, and getStatus keeps it pending", async () => {
    const out = await tarjeta.charge(chargeOf(simToken("tarjeta", "colgar", "m1"), 1));
    expect(out.status).toBe("pendiente");
    expect(await tarjeta.getStatus({ gatewayRef: out.gatewayRef ?? "", idempotencyKey: `charge:${INVOICE}:1` })).toMatchObject({ status: "pendiente" });
  });

  it("ach is always pending at charge time; getStatus settles it per behaviour and attempt", async () => {
    const token = simToken("ach", "rechazar_1", "m2");
    const one = await ach.charge(chargeOf(token, 1));
    expect(one.status).toBe("pendiente");
    expect(await ach.getStatus({ gatewayRef: one.gatewayRef ?? "", idempotencyKey: `charge:${INVOICE}:1` })).toMatchObject({ status: "rechazado", methodInvalid: false });
    const two = await ach.charge(chargeOf(token, 2));
    expect(await ach.getStatus({ gatewayRef: two.gatewayRef ?? "", idempotencyKey: `charge:${INVOICE}:2` })).toEqual({ status: "aprobado", gatewayRef: two.gatewayRef });
    const bad = await ach.charge(chargeOf(simToken("ach", "rechazar", "m3"), 4));
    expect(await ach.getStatus({ gatewayRef: bad.gatewayRef ?? "", idempotencyKey: `charge:${INVOICE}:4` })).toMatchObject({ status: "rechazado", methodInvalid: true });
  });

  it("getStatus of a page session nobody completed answers pendiente (still no answer, §17 H3)", async () => {
    expect(await yappy.getStatus({ gatewayRef: "sim-pay:yappy:p1", idempotencyKey: `pay:${INVOICE}:p1` })).toEqual({ status: "pendiente", gatewayRef: "sim-pay:yappy:p1" });
  });

  it("a token of another gateway or garbage is an invalid method", async () => {
    expect(await tarjeta.charge(chargeOf(simToken("ach", "aprobar", "m1"), 1))).toMatchObject({ status: "rechazado", code: "token_invalido", methodInvalid: true });
    expect(await tarjeta.charge(chargeOf("tok_live_123", 1))).toMatchObject({ status: "rechazado", methodInvalid: true });
  });

  it("Yappy is page only: charge and startSetup reject; startPayment works", async () => {
    await expect(yappy.charge(chargeOf(simToken("yappy", "aprobar", "m1"), 1))).rejects.toBeInstanceOf(GatewayUnsupportedError);
    await expect(yappy.startSetup({ setupId: "s1", customer, returnUrl: "http://localhost:3100/x" })).rejects.toBeInstanceOf(GatewayUnsupportedError);
    expect(await yappy.startPayment({ paymentId: "p1", amount: "10.00", description: "d", invoiceNumber: "FAC-2026-000001", customer, returnUrl: "http://localhost:3100/x" })).toEqual({ sessionRef: "sim-pay:yappy:p1" });
  });

  it("startSetup returns a simulated session without a redirect", async () => {
    expect(await tarjeta.startSetup({ setupId: "s1", customer, returnUrl: "http://localhost:3100/x" })).toEqual({ sessionRef: "sim-set:tarjeta:s1" });
  });
});

describe("simulated sessions, refunds and webhooks", () => {
  it("completing a setup returns a medio with a token carrying the behaviour and the label", () => {
    const n = tarjeta.completeSession({ sessionRef: "sim-set:tarjeta:s1", outcome: "aprobado", behaviour: "rechazar_1" });
    expect(n).toEqual({ kind: "medio", externalId: "sim-set:tarjeta:s1:aprobado", sessionRef: "sim-set:tarjeta:s1", status: "aprobado", tokenRef: "sim:tarjeta:rechazar_1:s1", label: "Tarjeta de prueba •••• 4242" });
    expect(tarjeta.completeSession({ sessionRef: "sim-set:tarjeta:s1", outcome: "aprobado" })).toMatchObject({ tokenRef: "sim:tarjeta:aprobar:s1" });
    expect(tarjeta.completeSession({ sessionRef: "sim-set:tarjeta:s1", outcome: "rechazado" })).toEqual({ kind: "medio", externalId: "sim-set:tarjeta:s1:rechazado", sessionRef: "sim-set:tarjeta:s1", status: "rechazado" });
  });

  it("completing a payment returns a pago; wrong gateway or unknown session → payload error", () => {
    expect(yappy.completeSession({ sessionRef: "sim-pay:yappy:p1", outcome: "aprobado" })).toMatchObject({ kind: "pago", status: "aprobado", sessionRef: "sim-pay:yappy:p1" });
    expect(yappy.completeSession({ sessionRef: "sim-pay:yappy:p1", outcome: "rechazado" })).toMatchObject({ kind: "pago", status: "rechazado", message: SIM_REJECTION_MESSAGE });
    expect(() => tarjeta.completeSession({ sessionRef: "sim-pay:yappy:p1", outcome: "aprobado" })).toThrow(WebhookPayloadError);
    expect(() => tarjeta.completeSession({ sessionRef: "nope", outcome: "aprobado" })).toThrow(WebhookPayloadError);
  });

  it("refunds approve, except for a payment whose behaviour is rechazar (reembolso_fallido hook)", async () => {
    const paid = tarjeta.completeSession({ sessionRef: "sim-pay:tarjeta:p9", outcome: "aprobado", behaviour: "rechazar" });
    if (paid.kind !== "pago") throw new Error("expected pago");
    const r = await tarjeta.refund({ idempotencyKey: "refund:cn:p9", gatewayRef: paid.gatewayRef, amount: "10.00" });
    expect(r).toMatchObject({ status: "rechazado", message: "Reembolso de prueba rechazado" });
    const ok = await tarjeta.refund({ idempotencyKey: "refund:cn:p1", gatewayRef: simGatewayRef("charge:x:1", "aprobar"), amount: "10.00" });
    expect(ok.status).toBe("aprobado");
    expect(ok.gatewayRef).toMatch(/^SIM-[0-9a-f]{16}$/);
    expect((await tarjeta.refund({ idempotencyKey: "refund:cn:p2", gatewayRef: "manual-ref", amount: "1.00" })).status).toBe("aprobado");
  });

  it("parseWebhook: a signed POST round-trips; tampered body, wrong or missing header → WebhookSignatureError", () => {
    const n = tarjeta.completeSession({ sessionRef: "sim-set:tarjeta:s1", outcome: "aprobado" });
    const req = simulatedWebhook(n);
    expect(tarjeta.parseWebhook(req)).toEqual(n);
    expect(() => tarjeta.parseWebhook({ ...req, rawBody: Buffer.from(req.rawBody.toString().replace("aprobado", "rechazado")) })).toThrow(WebhookSignatureError);
    expect(() => tarjeta.parseWebhook({ ...req, headers: { [SIM_SIGNATURE_HEADER]: "sha256=00" } })).toThrow(WebhookSignatureError);
    expect(() => tarjeta.parseWebhook({ ...req, headers: {} })).toThrow(WebhookSignatureError);
  });

  it("parseWebhook: a signed body that is not a notification → WebhookPayloadError", () => {
    for (const body of ["not json", JSON.stringify({ kind: "pago", externalId: "x" }), JSON.stringify({ kind: "medio", externalId: "x", sessionRef: "s", status: "aprobado", extra: 1 })]) {
      const rawBody = Buffer.from(body);
      expect(() => ach.parseWebhook({ method: "POST", headers: { [SIM_SIGNATURE_HEADER]: signHeaderHmac("vijor-simulated-webhook", rawBody) }, query: {}, rawBody })).toThrow(WebhookPayloadError);
    }
  });

  it("parseWebhook: Yappy GET with the query hash; tampered or missing hash → WebhookSignatureError; GET on tarjeta refused", () => {
    const q = simulatedYappyQuery("sim-pay:yappy:p1", "E");
    const ok = yappy.parseWebhook({ method: "GET", headers: {}, query: q, rawBody: Buffer.alloc(0) });
    expect(ok).toMatchObject({ kind: "pago", status: "aprobado", sessionRef: "sim-pay:yappy:p1", externalId: "sim-pay:yappy:p1:E" });
    expect(yappy.parseWebhook({ method: "GET", headers: {}, query: simulatedYappyQuery("sim-pay:yappy:p1", "R"), rawBody: Buffer.alloc(0) })).toMatchObject({ status: "rechazado" });
    expect(() => yappy.parseWebhook({ method: "GET", headers: {}, query: { ...q, status: "R" }, rawBody: Buffer.alloc(0) })).toThrow(WebhookSignatureError);
    const { hash: _h, ...noHash } = q;
    expect(() => yappy.parseWebhook({ method: "GET", headers: {}, query: noHash, rawBody: Buffer.alloc(0) })).toThrow(WebhookSignatureError);
    expect(() => tarjeta.parseWebhook({ method: "GET", headers: {}, query: q, rawBody: Buffer.alloc(0) })).toThrow(WebhookSignatureError);
  });
});
