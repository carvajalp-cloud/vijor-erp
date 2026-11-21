import type { PriceTerms } from "@vijor/events";
import { describe, expect, it } from "vitest";

import { QUOTE_LEGAL_FOOTER, type QuoteView, quoteHtml } from "./quote.html.js";

const terms: PriceTerms = {
  pricedAt: "2026-11-07T15:00:00.000Z",
  currency: "USD",
  itbmsRate: "0.07",
  supportPlan: { code: "negocio", name: "Negocio", price: "375.00", maxUsers: 15, visitsIncluded: 1 },
  internetPlan: { code: "conecta", name: "Conecta: internet gestionado por sede", pricePerSite: "79.00" },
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
    { code: "conecta", description: "Conecta: internet gestionado por sede — Sede principal", qty: 1, unitPrice: "79.00", lineTotal: "79.00", recurring: true },
  ],
  subtotal: "454.00",
  discount: "37.50",
  discountPercent: "10.00",
  itbms: "29.16",
  total: "445.66",
  monthlyTotal: "445.66",
  oneTime: "0.00",
  split: { oneTime: { subtotal: "0.00", itbms: "0.00", total: "0.00" }, monthly: { subtotal: "416.50", itbms: "29.16", total: "445.66" } },
  promoApplied: null,
  kind: "plan",
  priceTerms: terms,
  extraVisit: null,
  internetSites: ["Sede principal"],
};

const body = (html: string) => html.replace(/<style>[\s\S]*?<\/style>/, "");

describe("plan quote PDF", () => {
  it("prints the snapshot prices, the visits sentence, the Conecta condition and the review marker", () => {
    const html = quoteHtml(plan);
    expect(html).toContain("cada usuario adicional se factura a $20.00 mensuales más ITBMS");
    expect(html).toContain("Incluye 1 visita(s) en sitio al mes; la visita de mantenimiento preventivo cuenta como una de ellas");
    expect(html).toContain("te la cotizamos antes a $40.00 más ITBMS y solo la hacemos si la aceptas.");
    expect(html).toContain("Conecta es internet gestionado por sede: router o firewall y punto de acceso wifi en comodato");
    expect(html).toContain(
      "En la sede Sede principal, el enlace de internet es tuyo: lo contratas y lo pagas directamente con tu proveedor de internet, y Vijor Networks lo gestiona. Ese enlace no lo factura Vijor Networks, que tampoco garantiza su velocidad.",
    );
    expect(html).not.toMatch(/no vende ni revende|no revende/);
    expect(html).not.toContain("concesión No. 500");
    expect(html).toContain("Pago mensual por tarjeta, ACH o Yappy, con factura electrónica.");
    expect(html).toContain("ITBMS (7 %)");
    expect(html).toContain("ITBMS del 7 % incluido donde se indica.");
    expect(html).toContain("Mensualidad (ITBMS incluido)");
    expect(html).toContain(QUOTE_LEGAL_FOOTER);
    expect(QUOTE_LEGAL_FOOTER).toBe("Condiciones pendientes de revisión de abogado (plantilla 2026-11-A3)");
    const b = body(html);
    for (const f of ["$15.00", "se cotiza aparte", "automático", "firma digital", "{", "}", "undefined", "null", "NaN"]) expect(b).not.toContain(f);
  });

  it("prints the Conecta condition only with Conecta lines and drops lines whose value is missing", () => {
    const supportOnly = quoteHtml({ ...plan, lines: [plan.lines[0]!], priceTerms: { ...terms, extraVisitPrice: undefined } });
    expect(supportOnly).not.toContain("Conecta es internet gestionado");
    expect(supportOnly).toContain("es una visita adicional: te la cotizamos antes y solo la hacemos si la aceptas.");
    const conectaOnly = quoteHtml({ ...plan, lines: [plan.lines[1]!], priceTerms: { pricedAt: terms.pricedAt, currency: "USD", itbmsRate: "0.07", internetPlan: terms.internetPlan! } });
    expect(conectaOnly).toContain("Conecta es internet gestionado por sede");
    expect(conectaOnly).not.toContain("usuario adicional");
    expect(conectaOnly).not.toContain("visita(s) en sitio");
    const legacy = body(quoteHtml({ ...plan, priceTerms: null }));
    expect(legacy).not.toContain("undefined");
    expect(legacy).toContain("ITBMS (7 %)");
    // a quote row without its site list (never the case for new quotes) reads as the customer's own link
    expect(quoteHtml({ ...plan, internetSites: [] })).toContain("En tus sedes, el enlace de internet es tuyo");
  });

  it("A2: a resold link prints the concession, the carrier's service levels and the claims; mixed sites name both modalities", () => {
    const link = { site: "Sede principal", monthlyPrice: "65.00", speedMbps: 200, carrier: "Operador Uno" };
    const resold: QuoteView = {
      ...plan,
      lines: [...plan.lines, { code: "enlace_reventa", description: "Enlace de internet (reventa) — Sede principal — 200 Mbps, Operador Uno", qty: 1, unitPrice: "65.00", lineTotal: "65.00", recurring: true }],
      priceTerms: { ...terms, internetLinks: [link] },
    };
    const html = quoteHtml(resold);
    expect(html).toContain(
      "En la sede Sede principal, el enlace de internet te lo provee Vijor Networks como revendedor autorizado (concesión No. 500 para el Servicio de Reventa de Servicios de Telecomunicaciones, otorgada por la Autoridad Nacional de los Servicios Públicos (ASEP) mediante la Resolución AN No. 20172-Telco de 21 de abril de 2025), con la velocidad y el operador que indica el detalle. Sus niveles de servicio son los que ofrece ese operador y Vijor Networks gestiona por ti los reclamos ante él. El enlace se factura cada mes con tu mensualidad y no lleva el descuento combo.",
    );
    expect(html).toContain("Enlace de internet (reventa) — Sede principal — 200 Mbps, Operador Uno");
    expect(html).not.toContain("el enlace de internet es tuyo");
    expect(html).toContain("pagas por él lo menor entre las mensualidades del enlace que falten y la penalidad que el operador nos cobre por esa sede (con su comprobante)");
    expect(html).toContain("Te trasladamos en la factura siguiente los créditos por fallas que el operador nos reconozca; no damos créditos propios por el enlace.");
    expect(html).toContain("Los equipos del operador (ONT, módem o antena) son suyos");
    expect(html).toContain("Respondemos tus reclamos sobre el enlace en un máximo de 10 días hábiles; si no quedas conforme, puedes acudir a la ASEP.");
    expect(quoteHtml(plan)).not.toContain("días hábiles");
    expect(quoteHtml(plan)).not.toContain("ONT");
    const b = body(html);
    for (const f of ["{", "}", "undefined", "null", "NaN"]) expect(b).not.toContain(f);

    const mixed = quoteHtml({ ...resold, internetSites: ["Sede principal", "Bodega"] });
    expect(mixed).toContain("En la sede Sede principal, el enlace de internet te lo provee Vijor Networks");
    expect(mixed).toContain("En la sede Bodega, el enlace de internet es tuyo");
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
    internetSites: [],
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

describe("A3: other products and services in the quote PDF", () => {
  const items: NonNullable<PriceTerms["items"]> = [
    { kind: "computadoras", description: "Laptop de 14 pulgadas", qty: 2, unitPrice: "450.00", billing: "unico" },
    { kind: "licencias", description: "Microsoft 365 Empresa Estándar", qty: 10, unitPrice: "12.50", billing: "mensual" },
  ];
  const laptop = { code: "producto_computadoras", description: "Computadoras: Laptop de 14 pulgadas", qty: 2, unitPrice: "450.00", lineTotal: "900.00", recurring: false };
  const m365 = { code: "producto_licencias", description: "Microsoft 365 y licencias: Microsoft 365 Empresa Estándar", qty: 10, unitPrice: "12.50", lineTotal: "125.00", recurring: true };

  it("one-time only: «Total (pago único)», the one-time row of the summary, no monthly row, the sale conditions", () => {
    const q: QuoteView = {
      ...plan,
      lines: [laptop],
      subtotal: "900.00",
      discount: "0.00",
      itbms: "63.00",
      total: "963.00",
      monthlyTotal: "0.00",
      oneTime: "900.00",
      split: { oneTime: { subtotal: "900.00", itbms: "63.00", total: "963.00" }, monthly: { subtotal: "0.00", itbms: "0.00", total: "0.00" } },
      priceTerms: { pricedAt: terms.pricedAt, currency: "USD", itbmsRate: "0.07", items: [items[0]!] },
      internetSites: [],
    };
    const html = quoteHtml(q);
    const b = body(html);
    for (const f of ["{", "}", "undefined", "null", "NaN"]) expect(b).not.toContain(f);
    expect(html).toContain("Total (pago único)");
    expect(html).not.toContain("Primer pago");
    expect(html).not.toContain("Mensualidad");
    expect(html).toContain("<h2>Resumen de pagos</h2>");
    expect(html).toContain("<tr><td>Pago único (con la primera factura)</td><td class=\"num\">$900.00</td><td class=\"num\">$63.00</td><td class=\"num\">$963.00</td></tr>");
    expect(html).toContain("Otros productos y servicios: el precio es el del detalle, más ITBMS, y no llevan el descuento combo; los de pago único se facturan una sola vez, con la primera factura.");
    expect(html).toContain("tienes 5 días hábiles para avisarnos un faltante o un defecto");
    expect(html).toContain("los trabajos de instalación tienen 30 días de garantía. Solo aceptamos devoluciones por defectos.");
    expect(html).toContain("Contrato con firma electrónica. Pagas con la primera factura");
    expect(html).not.toContain("Contrato de 12 meses");
    expect(html).not.toContain("La garantía del primer mes no cubre");
    expect(html).toContain("Pago único");
  });

  it("support + Conecta + products: both summary rows, the guarantee and licence conditions", () => {
    const q: QuoteView = {
      ...plan,
      lines: [...plan.lines, laptop, m365],
      subtotal: "1479.00",
      itbms: "100.66",
      total: "1542.16",
      monthlyTotal: "579.41",
      oneTime: "900.00",
      split: { oneTime: { subtotal: "900.00", itbms: "62.75", total: "962.75" }, monthly: { subtotal: "541.50", itbms: "37.91", total: "579.41" } },
      priceTerms: { ...terms, items },
    };
    const html = quoteHtml(q);
    expect(html).toContain("Primer pago");
    expect(html).toContain("Mensualidad (ITBMS incluido)");
    expect(html).toContain("<tr><td>Mensualidad</td><td class=\"num\">$541.50</td><td class=\"num\">$37.91</td><td class=\"num\">$579.41</td></tr>");
    expect(html).toContain("los de pago único se facturan una sola vez, con la primera factura; los mensuales, cada mes con tu mensualidad.");
    expect(html).toContain("La garantía del primer mes no cubre los otros productos y servicios.");
    expect(html).toContain("Las licencias se rigen además por los términos de su fabricante (por ejemplo, Microsoft).");
    expect(html).toContain("Contrato de 12 meses con firma electrónica");
    expect(html).toContain("Mensual");
  });
});
