import { describe, expect, it } from "vitest";

import { computeServiceProposal, type ServiceCatalogue, type ServiceCatalogueEntry, servicePriceTerms } from "../../domain/serviceProposal.js";

import { PENDING_LAWYER, serviceLines, serviceProposalHtml, type ServiceProposalView } from "./service-proposal.html.js";

const svc = (code: ServiceCatalogueEntry["code"], unit: ServiceCatalogueEntry["unit"], price: string, cost: string, extra: Partial<ServiceCatalogueEntry> = {}): ServiceCatalogueEntry => ({
  code,
  name: `Nombre ${code}`,
  summary: `Resumen ${code}.`,
  unit,
  chargeType: "mrc",
  pricing: "lista",
  price,
  internalCost: cost,
  minQty: 1,
  params: {},
  active: true,
  ...extra,
});

const CAT: ServiceCatalogue = {
  itbmsRate: "0.07",
  today: "2027-01-15",
  services: [
    svc("vigilado", "sede", "25.00", "1.00"),
    svc("seguridad", "sede", "35.00", "8.25"),
    svc("asistente_365", "usuario", "7.00", "3.00"),
    svc("internet_vijor", "enlace", "0.00", "0.00", { pricing: "costo_mas_margen", params: { INTERNET_MIN_MARKUP: "0.35" } }),
    svc("instalacion", "sede", "125.00", "171.93", { chargeType: "nrc", params: { INSTALLATION_FLOOR: "111.00", EARLY_CANCELLATION_FEE: "150.00" } }),
  ],
  carriers: [{ code: "op_secreto", name: "Operador Secreto", resaleAgreementInForce: true, expiresOn: null, active: true }],
};

const viewFor = (input: Parameters<typeof computeServiceProposal>[0], extra: Partial<ServiceProposalView> = {}): ServiceProposalView => {
  const r = computeServiceProposal(input, CAT);
  return {
    number: "PS-2027-0001",
    issuedAt: new Date("2027-01-15T15:00:00Z"),
    validUntil: new Date("2027-01-30T15:00:00Z"),
    company: "Café Central",
    contactName: "Ana Pérez",
    services: servicePriceTerms(input, r, new Date("2027-01-15T15:00:00Z"), "0.07").services!,
    summaries: Object.fromEntries(CAT.services.map((s) => [s.code, { name: s.name, summary: s.summary }])),
    seller: { name: "Vendedora Uno", email: "v1@vijor.test", phone: "+507 6000-0000" },
    flags: { asistente_whatsapp_24_7: false, reporte_mensual_automatico: false },
    draft: false,
    ...extra,
  };
};

describe("service proposal PDF (A5, the 2027 page)", () => {
  it("states the page's conditions: guarantee, month to month, instalments, bonus; no fixed fee", () => {
    const html = serviceProposalHtml(viewFor({ preset: "negocio_seguro", sites: 1, users: 8, usesOwnInternet: true, isAdmin: false }));
    expect(html).toContain("Garantía de 30 días");
    expect(html).toContain("sigue mes a mes y cancelas avisando con 30 días");
    expect(html).toContain("Instalación en 3 cuotas sin recargo.");
    expect(html).toContain("Bono: el primer mes va gratis.");
    expect(html).toContain("US$130.00");
    expect(html).not.toContain("US$150.00");
  });
});

describe("service proposal PDF (A4)", () => {
  const a4 = (v: ServiceProposalView): ServiceProposalView => {
    const { conditions: _c, ...services } = v.services;
    return { ...v, services };
  };
  const negocio = a4(viewFor({ preset: "negocio_seguro", sites: 1, users: 8, usesOwnInternet: true, isAdmin: false }));

  it("keeps NRC and MRC apart with the fixed texts, the formulas and the period of each amount", () => {
    const html = serviceProposalHtml(negocio);
    expect(html).toContain("Pago único (NRC): instalación y equipos, se paga una sola vez");
    expect(html).toContain("Pago mensual (MRC): se cobra cada mes durante el contrato");
    expect(html).toContain("Primer pago = pago único + primer mes");
    expect(html).toContain("US$133.75 + US$124.12 = <strong>US$257.87</strong>");
    expect(html).toContain("Total del contrato a 12 meses");
    expect(html).toContain("US$133.75 + 12 × US$124.12 = <strong>US$1,623.19</strong>");
    expect(html).toContain("US$124.12 al mes");
    expect(html).toContain("US$133.75 una sola vez");
    expect(html.indexOf("Pago mensual (MRC)")).toBeLessThan(html.indexOf("Pago único (NRC)"));
    expect(html).toContain("Funciona con tu internet actual");
    expect(html).toContain("(15 días)");
    expect(html).toContain("Vendedora Uno · +507 6000-0000 · v1@vijor.test");
    expect(html).toContain(PENDING_LAWYER);
    expect(html).toContain("US$150.00");
  });

  it("never shows the carrier, a speed or an SLA credit", () => {
    const html = serviceProposalHtml(viewFor({ services: ["vigilado"], sites: 1, users: 0, usesOwnInternet: false, isAdmin: false, internetLinks: [{ site: 1, role: "principal", carrierCode: "op_secreto", carrierCost: "50.00" }] }));
    expect(html).not.toMatch(/Operador Secreto|op_secreto/);
    expect(html).not.toMatch(/Mbps|crédito|SLA/i);
    expect(html).not.toContain("Funciona con tu internet actual");
  });

  it("marks a draft and escapes customer text", () => {
    const html = serviceProposalHtml({ ...negocio, draft: true, company: "<b>X</b>" });
    expect(html).toContain("BORRADOR");
    expect(html).toContain("&lt;b&gt;X&lt;/b&gt;");
  });

  it("adds time promises only when their flag is on", () => {
    const off = serviceLines(negocio).map((l) => l.text).join(" ");
    expect(off).not.toMatch(/24\/7|reporte automático/);
    const on = serviceLines({ ...negocio, flags: { asistente_whatsapp_24_7: true, reporte_mensual_automatico: true } }).map((l) => l.text).join(" ");
    expect(on).toContain("24/7");
    expect(on).toContain("reporte automático");
  });
});
