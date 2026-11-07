import { describe, expect, it, vi } from "vitest";

import { billingEnvSchema } from "../env.js";

import { AchGateway } from "./ach.gateway.js";
import { CardGateway } from "./card.gateway.js";
import { SimulatedGateway } from "./simulated.gateway.js";
import { GatewayNotConfiguredError, GatewayUnsupportedError, WebhookSignatureError, isPullGateway } from "./types.js";
import { hmacSha256Hex, safeEqual, signHeaderHmac, verifyHeaderHmac, yappyQueryHash } from "./webhook-signature.js";
import { YappyGateway } from "./yappy.gateway.js";

import { buildGateways, simulatorsAllowed } from "./index.js";

const BASE = { SERVICE_NAME: "facturacion", DATABASE_URL: "postgresql://f:x@localhost:5432/f", AUTH_DISABLED: "true" };
const CARD = { CARD_PROVIDER: "procesador", CARD_API_URL: "https://card.example.test/api/", CARD_API_KEY: "card-key", CARD_WEBHOOK_SECRET: "card-secret" };
const ACH = { ACH_PROVIDER: "banco", ACH_API_URL: "https://ach.example.test/api/", ACH_API_KEY: "ach-key", ACH_WEBHOOK_SECRET: "ach-secret" };
const YAPPY = { YAPPY_API_URL: "https://yappy.example.test/", YAPPY_MERCHANT_ID: "merchant", YAPPY_SECRET_KEY: "yappy-key", YAPPY_WEBHOOK_SECRET: "yappy-secret" };
const parse = (extra: Record<string, string>) => billingEnvSchema.parse({ ...BASE, ...extra });

const customer = { accountId: "a", company: "TEST", email: "x@test.pa", whatsapp: "+5076" };
const body = Buffer.from(JSON.stringify({ id: "evt_1", status: "approved" }));

describe("webhook-signature helpers", () => {
  it("header HMAC: valid (with and without the sha256= prefix), tampered, missing header", () => {
    const sig = hmacSha256Hex("s", body);
    expect(() => verifyHeaderHmac({ secret: "s", rawBody: body, headers: { "x-signature": sig }, header: "x-signature" })).not.toThrow();
    expect(() => verifyHeaderHmac({ secret: "s", rawBody: body, headers: { "X-Signature": signHeaderHmac("s", body) }, header: "x-signature" })).not.toThrow();
    expect(() => verifyHeaderHmac({ secret: "s", rawBody: Buffer.from(`${body.toString()} `), headers: { "x-signature": sig }, header: "x-signature" })).toThrow(WebhookSignatureError);
    expect(() => verifyHeaderHmac({ secret: "other", rawBody: body, headers: { "x-signature": sig }, header: "x-signature" })).toThrow(WebhookSignatureError);
    expect(() => verifyHeaderHmac({ secret: "s", rawBody: body, headers: {}, header: "x-signature" })).toThrow("falta la firma del webhook");
  });

  it("safeEqual never throws on another length or non-hex input", () => {
    expect(safeEqual("abc", "abc")).toBe(true);
    expect(safeEqual("ABC", "abc")).toBe(true);
    expect(safeEqual("zz", "abc")).toBe(false);
    expect(safeEqual("zzz", "abc")).toBe(false);
    expect(safeEqual("", "abc")).toBe(false);
  });
});

describe("real gateways: config validation (§6.1)", () => {
  it("fromEnv builds a gateway only when all its variables are set", () => {
    expect(CardGateway.fromEnv(parse(CARD))).toBeInstanceOf(CardGateway);
    expect(CardGateway.fromEnv(parse({ ...CARD, CARD_WEBHOOK_SECRET: "" }))).toBeUndefined();
    expect(AchGateway.fromEnv(parse(ACH))).toBeInstanceOf(AchGateway);
    expect(AchGateway.fromEnv(parse({ ACH_PROVIDER: "banco" }))).toBeUndefined();
    expect(YappyGateway.fromEnv(parse(YAPPY))).toBeInstanceOf(YappyGateway);
    expect(YappyGateway.fromEnv(parse({ ...YAPPY, YAPPY_MERCHANT_ID: "" }))).toBeUndefined();
  });

  it("modes and names: tarjeta/ach pull, yappy page, none simulated", () => {
    const [c, a, y] = [CardGateway.fromEnv(parse(CARD)), AchGateway.fromEnv(parse(ACH)), YappyGateway.fromEnv(parse(YAPPY))];
    expect([c?.name, c?.mode, c?.simulated]).toEqual(["tarjeta", "pull", false]);
    expect([a?.name, a?.mode, a?.simulated]).toEqual(["ach", "pull", false]);
    expect([y?.name, y?.mode, y?.simulated]).toEqual(["yappy", "page", false]);
    expect(isPullGateway("tarjeta") && isPullGateway("ach") && !isPullGateway("yappy")).toBe(true);
  });

  it("the provider mapping is not chosen yet: GatewayNotConfiguredError, and no HTTP call is made", async () => {
    const fetchImpl = vi.fn<typeof fetch>();
    const card = CardGateway.fromEnv(parse(CARD), fetchImpl);
    const charge = { idempotencyKey: "charge:i:1", tokenRef: "tok", amount: "1.00", currency: "USD" as const, description: "d", invoiceNumber: "FAC-2026-000001", attempt: 1, customer };
    await expect(card?.charge(charge)).rejects.toThrow(new GatewayNotConfiguredError("tarjeta: proveedor por definir"));
    await expect(card?.startSetup({ setupId: "s", customer, returnUrl: "http://x.test" })).rejects.toBeInstanceOf(GatewayNotConfiguredError);
    await expect(card?.startPayment({ paymentId: "p", amount: "1.00", description: "d", invoiceNumber: "n", customer, returnUrl: "http://x.test" })).rejects.toBeInstanceOf(GatewayNotConfiguredError);
    await expect(card?.refund({ idempotencyKey: "r", gatewayRef: "g", amount: "1.00" })).rejects.toBeInstanceOf(GatewayNotConfiguredError);
    const ach = AchGateway.fromEnv(parse(ACH), fetchImpl);
    await expect(ach?.charge(charge)).rejects.toThrow("ach: proveedor por definir");
    expect(fetchImpl).not.toHaveBeenCalled();
  });

  it("getStatus calls the provider with the timeout and idempotency header, then needs the mapping", async () => {
    const fetchImpl = vi.fn<typeof fetch>(() => Promise.resolve(new Response(JSON.stringify({ ok: true }), { status: 200 })));
    const ach = AchGateway.fromEnv(parse(ACH), fetchImpl);
    await expect(ach?.getStatus({ gatewayRef: "g", idempotencyKey: "charge:i:1" })).rejects.toThrow("ach: proveedor por definir");
    expect(fetchImpl).toHaveBeenCalledTimes(1);
    const [url, init] = fetchImpl.mock.calls[0] ?? [];
    expect(url instanceof URL ? url.href : url).toBe("https://ach.example.test/api/status");
    const headers = init?.headers as Record<string, string>;
    expect(headers["idempotency-key"]).toBe("charge:i:1");
    expect(init?.signal).toBeInstanceOf(AbortSignal);
  });

  it("a provider HTTP error names the gateway and the status only", async () => {
    const fetchImpl = vi.fn<typeof fetch>(() => Promise.resolve(new Response("ach-key leaked?", { status: 502 })));
    const ach = AchGateway.fromEnv(parse(ACH), fetchImpl);
    await expect(ach?.getStatus({ gatewayRef: "g", idempotencyKey: "k" })).rejects.toThrow(/^ach: HTTP 502$/);
  });

  it("Yappy (page) rejects charge and startSetup", async () => {
    const y = YappyGateway.fromEnv(parse(YAPPY));
    await expect(y?.charge({ idempotencyKey: "k", tokenRef: "t", amount: "1.00", currency: "USD", description: "d", invoiceNumber: "n", attempt: 1, customer })).rejects.toBeInstanceOf(GatewayUnsupportedError);
    await expect(y?.startSetup({ setupId: "s", customer, returnUrl: "http://x.test" })).rejects.toBeInstanceOf(GatewayUnsupportedError);
  });
});

describe("real gateways: webhook verification (§17 M14)", () => {
  it("card: header HMAC valid → passes the signature, then the mapping is not configured; tampered/missing → 401 error", () => {
    const card = CardGateway.fromEnv(parse(CARD));
    const ok = { method: "POST" as const, headers: { "x-signature": signHeaderHmac("card-secret", body) }, query: {}, rawBody: body };
    expect(card?.verifyWebhook(ok)).toEqual({ id: "evt_1", status: "approved" });
    expect(() => card?.parseWebhook(ok)).toThrow(GatewayNotConfiguredError);
    expect(() => card?.verifyWebhook({ ...ok, rawBody: Buffer.from("{}") })).toThrow(WebhookSignatureError);
    expect(() => card?.verifyWebhook({ ...ok, headers: { "x-signature": signHeaderHmac("ach-secret", body) } })).toThrow(WebhookSignatureError);
    expect(() => card?.parseWebhook({ ...ok, headers: {} })).toThrow(WebhookSignatureError);
    expect(() => card?.verifyWebhook({ ...ok, method: "GET" })).toThrow(WebhookSignatureError);
  });

  it("ach: header HMAC with its own secret", () => {
    const ach = AchGateway.fromEnv(parse(ACH));
    const req = { method: "POST" as const, headers: { "x-signature": signHeaderHmac("ach-secret", "plain text") }, query: {}, rawBody: Buffer.from("plain text") };
    expect(ach?.verifyWebhook(req)).toBe("plain text");
    expect(() => ach?.verifyWebhook({ ...req, headers: { "x-signature": signHeaderHmac("card-secret", "plain text") } })).toThrow(WebhookSignatureError);
  });

  it("yappy: GET query hash valid, tampered, missing hash; POST refused", () => {
    const y = YappyGateway.fromEnv(parse(YAPPY));
    const q = { orderId: "FAC-2026-000001-1", status: "E", domain: "vijornetworks.com" };
    const query = { ...q, hash: yappyQueryHash("yappy-secret", q) };
    const get = { method: "GET" as const, headers: {}, query, rawBody: Buffer.alloc(0) };
    expect(y?.verifyWebhook(get)).toEqual(query);
    expect(() => y?.parseWebhook(get)).toThrow("yappy: proveedor por definir");
    expect(() => y?.verifyWebhook({ ...get, query: { ...query, status: "R" } })).toThrow(WebhookSignatureError);
    expect(() => y?.verifyWebhook({ ...get, query: { ...query, hash: yappyQueryHash("other", q) } })).toThrow(WebhookSignatureError);
    expect(() => y?.verifyWebhook({ ...get, query: { orderId: q.orderId, status: q.status, domain: q.domain } })).toThrow(WebhookSignatureError);
    expect(() => y?.verifyWebhook({ ...get, method: "POST" })).toThrow(WebhookSignatureError);
  });
});

describe("buildGateways", () => {
  it("simulated (dev): the three simulated gateways in the order tarjeta, ach, yappy", () => {
    const map = buildGateways(parse({ ENV_NAME: "dev", BILLING_ENABLED: "true" }));
    expect([...map.keys()]).toEqual(["tarjeta", "ach", "yappy"]);
    for (const g of map.values()) expect(g).toBeInstanceOf(SimulatedGateway);
  });

  it("prod with billing disabled in simulated mode boots with no gateway at all", () => {
    expect(buildGateways(parse({ ENV_NAME: "prod", BILLING_ENABLED: "false" })).size).toBe(0);
  });

  it("prod + enabled + simulated is refused (validateBillingEnv runs first)", () => {
    expect(() => buildGateways(parse({ ENV_NAME: "prod", BILLING_ENABLED: "true" }))).toThrow("PAYMENTS_MODE=simulated is not allowed in prod");
  });

  it("real: only the configured gateways; none → refused", () => {
    const map = buildGateways(parse({ PAYMENTS_MODE: "real", ...YAPPY, ...ACH }));
    expect([...map.keys()]).toEqual(["ach", "yappy"]);
    expect(map.get("ach")).toBeInstanceOf(AchGateway);
    expect(map.get("yappy")).toBeInstanceOf(YappyGateway);
    expect(buildGateways(parse({ PAYMENTS_MODE: "real", ...CARD })).get("tarjeta")).toBeInstanceOf(CardGateway);
    expect(() => buildGateways(parse({ PAYMENTS_MODE: "real" }))).toThrow("PAYMENTS_MODE=real requires at least one configured gateway");
  });

  it("simulatorsAllowed: dev_only outside dev/test, modo_real with real payments", () => {
    expect(simulatorsAllowed({ ENV_NAME: "dev", PAYMENTS_MODE: "simulated" })).toBe("ok");
    expect(simulatorsAllowed({ ENV_NAME: "test", PAYMENTS_MODE: "simulated" })).toBe("ok");
    expect(simulatorsAllowed({ ENV_NAME: "staging", PAYMENTS_MODE: "simulated" })).toBe("dev_only");
    expect(simulatorsAllowed({ ENV_NAME: "dev", PAYMENTS_MODE: "real" })).toBe("modo_real");
  });
});
