#!/usr/bin/env node
/**
 * Phase 13 e2e: stand-ins for the ventas and facturacion public endpoints the moved document pages call, so the
 * portal can be tested without the ERP. One port serves both (VENTAS_URL = FACTURACION_URL = this server).
 * The answers follow the Zod schemas of apps/portal/src/documentos/lib/{ventas,facturacion}.ts.
 *   MOCK_DOCS_PORT=18791 node e2e/support/mock-docs.mjs
 */
import { createServer } from "node:http";

const PORT = Number(process.env.MOCK_DOCS_PORT ?? 18791);
export const ID = "0193f0c2-7a10-7c3e-9b61-3f2a5d8e9c01";
export const TOKEN = "a".repeat(48);
const future = new Date(Date.now() + 7 * 864e5).toISOString();

const quote = {
  id: ID,
  number: "COT-2026-0042",
  kind: "plan",
  status: "enviada",
  company: "Ferretería E2E",
  contactName: "Ana Prueba",
  lines: [{ code: "vigilado", description: "Internet vigilado", qty: 1, unitPrice: "25.00", lineTotal: "25.00", recurring: true }],
  subtotal: "25.00",
  discount: "0.00",
  itbms: "1.75",
  total: "26.75",
  monthlyTotal: "26.75",
  split: null,
  services: null,
  promoApplied: null,
  validUntil: future,
  hasPdf: false,
  contract: null,
  extraVisit: null,
};

const contract = {
  id: ID,
  number: "CTR-2026-0042",
  status: "enviado",
  company: "Ferretería E2E",
  ruc: "8-123-456",
  legalRepresentative: "Ana Prueba",
  planName: "Servicios 2027",
  users: 5,
  monthlyTotal: "26.75",
  termMonths: 12,
  internetSites: [],
  quoteNumber: "COT-2026-0042",
  signedAt: null,
  channels: { whatsapp: true, email: false },
  maskedWhatsapp: "+507 6***-**42",
  maskedEmail: null,
  declarations: {
    version: "2027-01-A4",
    items: [
      { key: "a", text: "Declaro que la información es correcta." },
      { key: "b", text: "Acepto los términos del contrato." },
      { key: "c", text: "Autorizo el tratamiento de mis datos." },
    ],
  },
  templateVersion: "2027-01-A4",
  documentSha256: null,
};

const invoice = {
  id: ID,
  number: "FAC-2026-000042",
  fiscalNumber: null,
  status: "emitida",
  company: "Ferretería E2E",
  issuedAt: new Date().toISOString(),
  dueAt: future,
  dueDate: future.slice(0, 10),
  lines: [{ description: "Internet vigilado", qty: 1, unitPrice: "25.00", amount: "25.00" }],
  subtotal: "25.00",
  discount: "0.00",
  itbms: "1.75",
  itbmsRate: "0.07",
  total: "26.75",
  balance: "26.75",
  cufe: null,
  qrUrl: null,
  pacSimulated: true,
  overdueDays: 0,
  creditNotes: [],
  payGateways: [],
};

const setup = { company: "Ferretería E2E", status: "pendiente", gateways: ["tarjeta"], expiresAt: future, consentText: "Autorizo el cobro automático.", consentVersion: "1" };
const status = { envName: "test", billingEnabled: false, paymentsMode: "simulated", pacMode: "simulated", gateways: [], pullGateways: ["tarjeta"] };
const visit = { id: ID, status: "confirmada", startAt: future, durationMin: 120, address: "Calle 50, Panamá", technicianName: "Luis", nextAvailableAt: null, contactName: "Ana Prueba" };

const routes = [
  [/^\/api\/v1\/quotes\/[^/]+\/public\?token=/, quote],
  [/^\/api\/v1\/contracts\/[^/]+\/public\?token=/, contract],
  [/^\/api\/v1\/public\/invoices\/[^/]+\?token=/, invoice],
  [/^\/api\/v1\/public\/payment-setups\/[^/]+\?token=/, setup],
  [/^\/api\/v1\/status$/, status],
  [/^\/api\/v1\/visit-requests\/[^/]+\?token=/, visit],
];

createServer((req, res) => {
  const url = req.url ?? "";
  const tokenOk = !url.includes("token=") || url.includes(`token=${TOKEN}`);
  const hit = routes.find(([re]) => re.test(url));
  res.setHeader("content-type", "application/json");
  if (!hit || !tokenOk) {
    res.writeHead(404);
    return res.end(JSON.stringify({ status: 404, detail: "not found" }));
  }
  res.writeHead(200);
  res.end(JSON.stringify(hit[1]));
}).listen(PORT, "0.0.0.0", () => console.log(`[mock-docs] listening on ${PORT}`));
