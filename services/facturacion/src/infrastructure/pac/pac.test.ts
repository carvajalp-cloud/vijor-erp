import { createHash } from "node:crypto";

import { describe, expect, it, vi } from "vitest";

import { billingEnvSchema } from "../env.js";
import { WebhookPayloadError, WebhookSignatureError } from "../payments/types.js";
import { signHeaderHmac } from "../payments/webhook-signature.js";

import { PAC_SIGNATURE_HEADER, RealPac, assertNoNegativeItems, dgiDocumentType, dgiReceiverType, requireCafe } from "./real.pac.js";
import { SIM_PAC_SIGNATURE_HEADER, SIM_PAC_XML_MARKER, SimulatedPac, simulatedCufe, simulatedPacWebhook } from "./simulated.pac.js";
import { type FiscalDocument, type PacOutcome, PacNotConfiguredError } from "./types.js";

import { DisabledPac, buildPac } from "./index.js";

const BASE = { SERVICE_NAME: "facturacion", DATABASE_URL: "postgresql://f:x@localhost:5432/f", AUTH_DISABLED: "true" };
const PAC = { PAC_PROVIDER: "pac-elegido", PAC_API_URL: "https://pac.example.test/api/", PAC_API_KEY: "pac-key", PAC_WEBHOOK_SECRET: "pac-secret" };
const parse = (extra: Record<string, string>) => billingEnvSchema.parse({ ...BASE, ...extra });

function doc(over: Partial<FiscalDocument> = {}, ruc = "155700000-1-2020"): FiscalDocument {
  return {
    docKind: "factura",
    docId: "3f0c9a52-6d1e-4f5b-9a77-1b2c3d4e5f60",
    number: "FAC-2026-000123",
    issuedAt: "2026-12-01T12:00:00.000Z",
    fiscalNumber: "FE-01-001-0000000123",
    issuer: { ruc: "155586305-2-2014", dv: "26", name: "Vijor Networks, S.A.", branch: "0000", pointOfSale: "001", address: "San Francisco, Ciudad de Panamá" },
    receiver: { ruc, dv: "45", name: "TEST <Fase> & Cía", email: "pagos@test.pa", kind: "contribuyente" },
    currency: "USD",
    itbmsRate: "0.07",
    items: [{ code: "negocio", description: "Plan Negocio", qty: "1", unitPrice: "375.00", amount: "375.00", discount: "37.50", itemItbms: "23.63" }],
    discounts: [{ description: "Descuento combo", amount: "37.50" }],
    subtotal: "375.00",
    discount: "37.50",
    taxable: "337.50",
    itbms: "23.63",
    total: "361.13",
    paymentTerm: "credito",
    dueAt: "2026-12-06T05:00:00.000Z",
    ...over,
  };
}

describe("simulated PAC (§6.2)", () => {
  const pac = new SimulatedPac();

  it("authorizes synchronously with a FE-SIM- CUFE, our own fiscal number and the DGI query link", async () => {
    const d = doc();
    const out = await pac.issue(d);
    if (out.status !== "autorizado") throw new Error(`expected autorizado, got ${out.status}`);
    const expected = `FE-SIM-${createHash("sha256").update(d.docId + d.number).digest("hex").slice(0, 56)}`;
    expect(out.cufe).toBe(expected);
    expect(out.cufe.startsWith("FE-SIM-")).toBe(true);
    expect(out.cufe).toHaveLength(7 + 56);
    expect(simulatedCufe(d.docId, d.number)).toBe(expected);
    expect(out.fiscalNumber).toBe("FE-01-001-0000000123");
    expect(out.fiscalNumberSource).toBe("emisor");
    expect(out.protocol).toBe("SIM-FAC-2026-000123");
    expect(out.qrUrl).toBe(`https://dgi-fep.mef.gob.pa/Consultas/FacturasPorCUFE?cufe=${expected}`);
    expect(out.simulated).toBe(true);
    expect(out.cafePdf).toBeUndefined();
    expect(pac.simulated).toBe(true);
  });

  it("the XML carries the test marker, the data, escaped values, and the credit-note reference", async () => {
    const out = await pac.issue(doc({ docKind: "nota_credito", number: "NC-2026-000001", reference: { cufe: "FE-SIM-abc", number: "FAC-2026-000123", issuedAt: "2026-12-01T12:00:00.000Z" } }));
    if (out.status !== "autorizado") throw new Error("expected autorizado");
    expect(out.xml).toContain(SIM_PAC_XML_MARKER);
    expect(out.xml).toContain("<Prueba>SIN VALIDEZ FISCAL</Prueba>");
    expect(out.xml).toContain('tipo="04"');
    expect(out.xml).toContain("<CUFE>FE-SIM-abc</CUFE>");
    expect(out.xml).toContain("TEST &lt;Fase&gt; &amp; Cía");
    expect(out.xml).not.toContain("<Fase>");
    expect(out.xml).toContain("<Total>361.13</Total>");
  });

  it("deterministic hooks: RECHAZO → rejected SIM-RUC; PACCAIDO → technical error; every call the same", async () => {
    const r1 = await pac.issue(doc({}, "RECHAZO-1-2020"));
    expect(r1).toEqual({ status: "rechazado", code: "SIM-RUC", message: "RUC del receptor no válido (simulado)" });
    expect(await pac.issue(doc({}, "RECHAZO-1-2020"))).toEqual(r1);
    expect(await pac.issue(doc({}, "paccaido-9"))).toEqual({ status: "error", message: "PAC simulado no disponible" });
  });

  it("the query URL comes from PAC_QUERY_URL", async () => {
    const out = await new SimulatedPac("https://consulta.example.test/q").issue(doc());
    expect(out.status === "autorizado" && out.qrUrl.startsWith("https://consulta.example.test/q?cufe=FE-SIM-")).toBe(true);
  });

  it("parseWebhook: signed body round-trips; tampered or unsigned → WebhookSignatureError; bad body → WebhookPayloadError", () => {
    const body = { externalId: "e1", docId: doc().docId, outcome: { status: "rechazado" as const, code: "X", message: "y" } };
    const req = simulatedPacWebhook(body);
    expect(pac.parseWebhook(req)).toEqual(body);
    expect(() => pac.parseWebhook({ ...req, rawBody: Buffer.from(req.rawBody.toString().replace('"y"', '"z"')) })).toThrow(WebhookSignatureError);
    expect(() => pac.parseWebhook({ ...req, headers: {} })).toThrow(WebhookSignatureError);
    const bad = Buffer.from(JSON.stringify({ externalId: "e1", docId: "not-a-uuid", outcome: { status: "error", message: "m" } }));
    expect(() => pac.parseWebhook({ method: "POST", headers: { [SIM_PAC_SIGNATURE_HEADER]: signHeaderHmac("vijor-simulated-pac", bad) }, query: {}, rawBody: bad })).toThrow(WebhookPayloadError);
    const notJson = Buffer.from("<xml/>");
    expect(() => pac.parseWebhook({ method: "POST", headers: { [SIM_PAC_SIGNATURE_HEADER]: signHeaderHmac("vijor-simulated-pac", notJson) }, query: {}, rawBody: notJson })).toThrow(WebhookPayloadError);
  });
});

describe("real PAC skeleton", () => {
  it("DGI mapping helpers: document 01/04, receiver types", () => {
    expect(dgiDocumentType("factura")).toBe("01");
    expect(dgiDocumentType("nota_credito")).toBe("04");
    expect(["contribuyente", "consumidor_final", "gobierno", "extranjero"].map((k) => dgiReceiverType(k as FiscalDocument["receiver"]["kind"]))).toEqual(["01", "02", "03", "04"]);
  });

  it("never sends a negative item", () => {
    expect(() => assertNoNegativeItems(doc())).not.toThrow();
    expect(() => assertNoNegativeItems(doc({ items: [{ code: "combo", description: "Descuento", qty: "1", unitPrice: "-37.50", amount: "-37.50", discount: "0.00", itemItbms: "0.00" }] }))).toThrow("negative item combo");
  });

  it("a real authorization without the CAFE is a technical error; simulated ones and other outcomes pass", () => {
    const auth: PacOutcome = { status: "autorizado", cufe: "C", fiscalNumber: "F", fiscalNumberSource: "pac", protocol: "P", qrUrl: "https://q.test", xml: "<x/>", simulated: false };
    expect(requireCafe(auth)).toMatchObject({ status: "error" });
    expect(requireCafe({ ...auth, cafePdf: Buffer.alloc(0) })).toMatchObject({ status: "error" });
    expect(requireCafe({ ...auth, cafePdf: Buffer.from("%PDF") })).toMatchObject({ status: "autorizado" });
    expect(requireCafe({ ...auth, simulated: true })).toMatchObject({ status: "autorizado" });
    expect(requireCafe({ status: "error", message: "m" })).toEqual({ status: "error", message: "m" });
  });

  it("issue: the mapping is not chosen yet → PacNotConfiguredError, no HTTP call", async () => {
    const fetchImpl = vi.fn<typeof fetch>();
    const pac = new RealPac({ provider: "p", apiUrl: "https://pac.example.test/", apiKey: "k", webhookSecret: "s" }, fetchImpl);
    await expect(pac.issue(doc())).rejects.toThrow(new PacNotConfiguredError("PAC por definir"));
    expect(fetchImpl).not.toHaveBeenCalled();
    expect(pac.simulated).toBe(false);
    expect(pac.name).toBe("p");
  });

  it("webhook: header HMAC verified with PAC_WEBHOOK_SECRET before the mapping", () => {
    const pac = new RealPac({ provider: "p", apiUrl: "https://pac.example.test/", apiKey: "k", webhookSecret: "pac-secret" });
    const rawBody = Buffer.from('{"id":"1"}');
    const ok = { method: "POST" as const, headers: { [PAC_SIGNATURE_HEADER]: signHeaderHmac("pac-secret", rawBody) }, query: {}, rawBody };
    expect(() => pac.verifyWebhook(ok)).not.toThrow();
    expect(() => pac.parseWebhook(ok)).toThrow(PacNotConfiguredError);
    expect(() => pac.parseWebhook({ ...ok, headers: { [PAC_SIGNATURE_HEADER]: signHeaderHmac("other", rawBody) } })).toThrow(WebhookSignatureError);
    expect(() => pac.parseWebhook({ ...ok, headers: {} })).toThrow(WebhookSignatureError);
    const notJson = Buffer.from("nope");
    expect(() => pac.parseWebhook({ method: "POST", headers: { [PAC_SIGNATURE_HEADER]: signHeaderHmac("pac-secret", notJson) }, query: {}, rawBody: notJson })).toThrow(WebhookPayloadError);
  });
});

describe("buildPac", () => {
  it("simulated outside prod; real with its variables; prod + disabled + simulated → DisabledPac", async () => {
    expect(buildPac(parse({ ENV_NAME: "dev" }))).toBeInstanceOf(SimulatedPac);
    expect(buildPac(parse({ PAC_MODE: "real", ...PAC }))).toBeInstanceOf(RealPac);
    const disabled = buildPac(parse({ ENV_NAME: "prod", BILLING_ENABLED: "false" }));
    expect(disabled).toBeInstanceOf(DisabledPac);
    expect(await disabled.issue(doc())).toMatchObject({ status: "error" });
    expect(() => disabled.parseWebhook({ method: "POST", headers: {}, query: {}, rawBody: Buffer.alloc(0) })).toThrow(WebhookSignatureError);
  });

  it("refusals come from validateBillingEnv", () => {
    expect(() => buildPac(parse({ PAC_MODE: "real" }))).toThrow("PAC_MODE=real requires PAC_PROVIDER, PAC_API_URL and PAC_API_KEY");
    expect(() => buildPac(parse({ ENV_NAME: "prod", BILLING_ENABLED: "true", PAYMENTS_MODE: "real", CARD_PROVIDER: "c", CARD_API_URL: "https://c.test/", CARD_API_KEY: "k", CARD_WEBHOOK_SECRET: "s" }))).toThrow("PAC_MODE=simulated is not allowed in prod");
  });
});
