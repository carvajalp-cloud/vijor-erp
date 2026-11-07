import type { PriceTerms } from "@vijor/events";
import { describe, expect, it } from "vitest";

import { QUOTE_LEGAL_FOOTER, type QuoteView, quoteHtml } from "./quote.html.js";

const terms: PriceTerms = {
  pricedAt: "2026-11-07T15:00:00.000Z",
  currency: "USD",
  itbmsRate: "0.07",
  supportPlan: { code: "negocio", name: "Negocio", price: "375.00", maxUsers: 15, visitsIncluded: 1 },
  internetPlan: { code: "conecta", name: "Conecta: gestión de enlace por sede", pricePerSite: "79.00" },
  extraUserPrice: "20.00",
  extraVisitPrice: "40.00",
  comboPercent: "10.00",
};

const plan: QuoteView = {
  number: "COT-2026-0001",
  createdAt: new Date("2026-11-07T15:00:00Z"),
  validUntil: new Date("2026-11-22T15:00:00Z"),
  company: "Fase Dos, S.A.",
  contactName: "Ana Pérez",
  phone: "+50761124242",
  email: "ana@fasedos.com.pa",
  lines: [
    { code: "negocio", description: "Plan Negocio (hasta 15 usuarios)", qty: 1, unitPrice: "375.00", lineTotal: "375.00", recurring: true },
    { code: "conecta", description: "Conecta: gestión de enlace por sede — Sede principal", qty: 1, unitPrice: "79.00", lineTotal: "79.00", recurring: true },
  ],
  subtotal: "454.00",
  discount: "37.50",
  discountPercent: "10.00",
  itbms: "29.16",
  total: "445.66",
  monthlyTotal: "445.66",
  oneTime: "0.00",
  promoApplied: null,
  kind: "plan",
  priceTerms: terms,
  extraVisit: null,
};

const body = (html: string) => html.replace(/<style>[\s\S]*?<\/style>/, "");

describe("plan quote PDF", () => {
  it("prints the snapshot prices, the visits sentence, the Conecta condition and the review marker", () => {
    const html = quoteHtml(plan);
    expect(html).toContain("cada usuario adicional se factura a $20.00 mensuales más ITBMS");
    expect(html).toContain("Incluye 1 visita(s) en sitio al mes; la visita de mantenimiento preventivo cuenta como una de ellas");
    expect(html).toContain("te la cotizamos antes a $40.00 más ITBMS y solo la hacemos si la aceptas.");
    expect(html).toContain("Conecta es un servicio de gestión del enlace por sede");
    expect(html).toContain("Vijor Networks no vende ni revende internet ni garantiza su velocidad.");
    expect(html).toContain("Pago mensual por tarjeta, ACH o Yappy, con factura electrónica.");
    expect(html).toContain("ITBMS (7 %)");
    expect(html).toContain("ITBMS del 7 % incluido donde se indica.");
    expect(html).toContain("Mensualidad (ITBMS incluido)");
    expect(html).toContain(QUOTE_LEGAL_FOOTER);
    expect(QUOTE_LEGAL_FOOTER).toBe("Condiciones pendientes de revisión de abogado (plantilla 2026-11-A1)");
    const b = body(html);
    for (const f of ["$15.00", "se cotiza aparte", "automático", "firma digital", "{", "}", "undefined", "null", "NaN"]) expect(b).not.toContain(f);
  });

  it("prints the Conecta condition only with Conecta lines and drops lines whose value is missing", () => {
    const supportOnly = quoteHtml({ ...plan, lines: [plan.lines[0]!], priceTerms: { ...terms, extraVisitPrice: undefined } });
    expect(supportOnly).not.toContain("Conecta es un servicio");
    expect(supportOnly).toContain("es una visita adicional: te la cotizamos antes y solo la hacemos si la aceptas.");
    const conectaOnly = quoteHtml({ ...plan, lines: [plan.lines[1]!], priceTerms: { pricedAt: terms.pricedAt, currency: "USD", itbmsRate: "0.07", internetPlan: terms.internetPlan! } });
    expect(conectaOnly).toContain("Conecta es un servicio");
    expect(conectaOnly).not.toContain("usuario adicional");
    expect(conectaOnly).not.toContain("visita(s) en sitio");
    const legacy = body(quoteHtml({ ...plan, priceTerms: null }));
    expect(legacy).not.toContain("undefined");
    expect(legacy).toContain("ITBMS (7 %)");
  });
});

describe("extra-visit quote PDF", () => {
  const xv: QuoteView = {
    ...plan,
    number: "COT-2026-0002",
    lines: [{ code: "visita_adicional", description: "Visita adicional en sitio — ticket TK-2026-0042, viernes, 13 de noviembre de 2026", qty: 1, unitPrice: "40.00", lineTotal: "40.00", recurring: false }],
    subtotal: "40.00",
    discount: "0.00",
    itbms: "2.80",
    total: "42.80",
    monthlyTotal: "0.00",
    oneTime: "40.00",
    kind: "visita_extra",
    priceTerms: { pricedAt: terms.pricedAt, currency: "USD", itbmsRate: "0.07", extraVisitPrice: "40.00" },
    extraVisit: { ticketNumber: "TK-2026-0042", scheduledAt: new Date("2026-11-13T14:00:00Z"), visitsIncluded: 1, acceptBy: new Date("2026-11-13T12:00:00Z") },
  };

  it("has no monthly row and prints the deadline sentence", () => {
    const html = quoteHtml(xv);
    expect(html).toContain("<h1>Cotización COT-2026-0002 · Visita adicional en sitio</h1>");
    expect(html).not.toContain("Mensualidad");
    expect(html).not.toContain("Primer pago");
    expect(html).toContain("Total (pago único)");
    expect(html).toContain("$42.80");
    expect(html).toContain("Visita en sitio adicional a las 1 visita(s) incluida(s) en tu plan este mes, para el ticket TK-2026-0042, agendada para el viernes, 13 de noviembre de 2026.");
    expect(html).toContain("Precio en dólares (USD), más ITBMS del 7 %. Es un pago único.");
    expect(html).toMatch(/La hacemos solo si la aceptas antes del viernes, 13 de noviembre de 2026.*7:00/);
    expect(html).toContain("Si la visita se cancela o no se puede hacer, no se cobra.");
    expect(html).toContain(QUOTE_LEGAL_FOOTER);
    const b = body(html);
    for (const f of ["{", "}", "undefined", "null"]) expect(b).not.toContain(f);
  });

  it("falls back to «de soporte» without a ticket number", () => {
    expect(quoteHtml({ ...xv, extraVisit: { ...xv.extraVisit!, ticketNumber: null } })).toContain("para el ticket de soporte, agendada");
  });
});
