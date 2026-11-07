import { z } from "zod";

import { WebhookPayloadError } from "../payments/types.js";
import { sha256Hex, signHeaderHmac, verifyHeaderHmac } from "../payments/webhook-signature.js";

import type { ElectronicInvoiceProvider, FiscalDocument, PacOutcome, PacWebhookResult } from "./types.js";

export const DEFAULT_PAC_QUERY_URL = "https://dgi-fep.mef.gob.pa/Consultas/FacturasPorCUFE";
export const SIM_PAC_REJECT_PREFIX = "RECHAZO";
export const SIM_PAC_DOWN_PREFIX = "PACCAIDO";
export const SIM_PAC_REJECT_CODE = "SIM-RUC";
export const SIM_PAC_REJECT_MESSAGE = "RUC del receptor no válido (simulado)";
export const SIM_PAC_DOWN_MESSAGE = "PAC simulado no disponible";
export const SIM_PAC_XML_MARKER = "<Prueba>SIN VALIDEZ FISCAL</Prueba>";
/** Dev-only signing secret of simulated PAC webhooks (simulated mode is refused in prod). */
export const SIM_PAC_WEBHOOK_SECRET = "vijor-simulated-pac";
export const SIM_PAC_SIGNATURE_HEADER = "x-vijor-sim-signature";

/** `FE-SIM-` + the first 56 hex of sha256(docId + number). */
export function simulatedCufe(docId: string, number: string): string {
  return `FE-SIM-${sha256Hex(docId + number).slice(0, 56)}`;
}

function xmlEsc(s: string): string {
  return s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;").replace(/'/g, "&apos;");
}

/** A minimal XML with the document data and the test marker (never a DGI schema: it has no fiscal value). */
export function simulatedXml(doc: FiscalDocument, cufe: string): string {
  const tag = (name: string, value: string) => `<${name}>${xmlEsc(value)}</${name}>`;
  const items = doc.items
    .map((i) => `<Item>${tag("Codigo", i.code)}${tag("Descripcion", i.description)}${tag("Cantidad", i.qty)}${tag("Precio", i.unitPrice)}${tag("Importe", i.amount)}${tag("Descuento", i.discount)}${tag("ITBMS", i.itemItbms)}</Item>`)
    .join("");
  const ref = doc.reference ? `<Referencia>${tag("CUFE", doc.reference.cufe)}${tag("Numero", doc.reference.number)}${tag("Fecha", doc.reference.issuedAt)}</Referencia>` : "";
  return [
    `<?xml version="1.0" encoding="UTF-8"?>`,
    `<DocumentoSimulado tipo="${doc.docKind === "factura" ? "01" : "04"}">`,
    SIM_PAC_XML_MARKER,
    tag("CUFE", cufe),
    tag("NumeroFiscal", doc.fiscalNumber),
    tag("Numero", doc.number),
    tag("Fecha", doc.issuedAt),
    `<Emisor>${tag("RUC", doc.issuer.ruc)}${tag("DV", doc.issuer.dv)}${tag("Nombre", doc.issuer.name)}${tag("Sucursal", doc.issuer.branch)}${tag("PuntoFacturacion", doc.issuer.pointOfSale)}</Emisor>`,
    `<Receptor>${tag("Tipo", doc.receiver.kind)}${tag("RUC", doc.receiver.ruc)}${tag("DV", doc.receiver.dv)}${tag("Nombre", doc.receiver.name)}</Receptor>`,
    `<Items>${items}</Items>`,
    `<Totales>${tag("Subtotal", doc.subtotal)}${tag("Descuento", doc.discount)}${tag("Gravable", doc.taxable)}${tag("TasaITBMS", doc.itbmsRate)}${tag("ITBMS", doc.itbms)}${tag("Total", doc.total)}</Totales>`,
    ref,
    tag("FormaPago", doc.paymentTerm),
    `</DocumentoSimulado>`,
  ].join("");
}

/**
 * Simulated PAC (PAC_MODE=simulated, refused in prod with billing enabled; §6.2). Authorizes synchronously with our
 * own fiscal number. Deterministic hooks: receiver RUC starting with `RECHAZO` → business rejection; `PACCAIDO` →
 * technical error (retry).
 */
export class SimulatedPac implements ElectronicInvoiceProvider {
  readonly name = "simulado";
  readonly simulated = true;

  constructor(private readonly queryUrl: string = DEFAULT_PAC_QUERY_URL) {}

  issue(doc: FiscalDocument): Promise<PacOutcome> {
    return Promise.resolve(this.outcomeOf(doc));
  }

  outcomeOf(doc: FiscalDocument): PacOutcome {
    const ruc = doc.receiver.ruc.trim().toUpperCase();
    if (ruc.startsWith(SIM_PAC_REJECT_PREFIX)) return { status: "rechazado", code: SIM_PAC_REJECT_CODE, message: SIM_PAC_REJECT_MESSAGE };
    if (ruc.startsWith(SIM_PAC_DOWN_PREFIX)) return { status: "error", message: SIM_PAC_DOWN_MESSAGE };
    const cufe = simulatedCufe(doc.docId, doc.number);
    return {
      status: "autorizado",
      cufe,
      fiscalNumber: doc.fiscalNumber,
      fiscalNumberSource: "emisor",
      protocol: `SIM-${doc.number}`,
      qrUrl: `${this.queryUrl}?cufe=${encodeURIComponent(cufe)}`,
      xml: simulatedXml(doc, cufe),
      simulated: true,
    };
  }

  /** Simulated asynchronous answers (tests): POST, header HMAC with the dev secret, body `{ externalId, docId, outcome }`. */
  parseWebhook(req: { method: "GET" | "POST"; headers: Record<string, string | undefined>; query: Record<string, string | undefined>; rawBody: Buffer }): PacWebhookResult {
    verifyHeaderHmac({ secret: SIM_PAC_WEBHOOK_SECRET, rawBody: req.rawBody, headers: req.headers, header: SIM_PAC_SIGNATURE_HEADER });
    let json: unknown;
    try {
      json = JSON.parse(req.rawBody.toString("utf8"));
    } catch {
      throw new WebhookPayloadError();
    }
    const parsed = pacWebhookSchema.safeParse(json);
    if (!parsed.success) throw new WebhookPayloadError();
    return parsed.data;
  }
}

const outcomeSchema = z.discriminatedUnion("status", [
  z
    .object({
      status: z.literal("autorizado"),
      cufe: z.string().min(1),
      fiscalNumber: z.string().min(1),
      fiscalNumberSource: z.enum(["emisor", "pac"]),
      protocol: z.string().min(1),
      qrUrl: z.string().url(),
      xml: z.string(),
      simulated: z.literal(true),
    })
    .strict(),
  z.object({ status: z.literal("rechazado"), code: z.string().min(1), message: z.string().min(1) }).strict(),
  z.object({ status: z.literal("error"), message: z.string().min(1) }).strict(),
]);
const pacWebhookSchema = z.object({ externalId: z.string().min(1).max(200), docId: z.string().uuid(), outcome: outcomeSchema }).strict();

/** A signed simulated PAC webhook (tests, dev tools). */
export function simulatedPacWebhook(body: PacWebhookResult): { method: "POST"; headers: Record<string, string>; query: Record<string, string>; rawBody: Buffer } {
  const rawBody = Buffer.from(JSON.stringify(body), "utf8");
  return { method: "POST", headers: { "content-type": "application/json", [SIM_PAC_SIGNATURE_HEADER]: signHeaderHmac(SIM_PAC_WEBHOOK_SECRET, rawBody) }, query: {}, rawBody };
}
