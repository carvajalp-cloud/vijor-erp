import type { PriceTerms } from "@vijor/events";
import { describe, expect, it } from "vitest";

import { signingDeclarations } from "../../domain/contract.js";

import { ANNEX_A, ANNEX_B, type ContractView, LEGAL_FOOTER, clauses, contractHtml } from "./contract.html.js";
import { type SignatureEvidenceView, signatureEvidenceHtml } from "./evidence.html.js";

const FULL_TERMS: PriceTerms = {
  pricedAt: "2026-11-07T15:00:00.000Z",
  currency: "USD",
  itbmsRate: "0.07",
  supportPlan: { code: "negocio", name: "Negocio", price: "375.00", maxUsers: 15, visitsIncluded: 1 },
  internetPlan: { code: "conecta", name: "Conecta: internet gestionado por sede", pricePerSite: "79.00" },
  extraUserPrice: "20.00",
  extraVisitPrice: "40.00",
  installationValue: "200.00",
  installationWaived: true,
  comboPercent: "10.00",
  slaCreditPercent: "10.00",
  slaCreditCapPercent: "100.00",
};

const account = {
  company: "Fase Dos, S.A.",
  ruc: "155700000-1-2020",
  dv: "45",
  legalRepresentative: "Ana Pérez",
  billingEmail: "ana@fasedos.com.pa",
  whatsapp: "6112-4242",
  sites: [{ name: "Sede principal", address: "Calle 50, San Francisco" }],
};

function view(kind: "S" | "C" | "SC", terms: PriceTerms | null = FULL_TERMS, over: Partial<ContractView> = {}): ContractView {
  const S = kind !== "C";
  const C = kind !== "S";
  return {
    number: "CON-2026-0001",
    quoteNumber: "COT-2026-0001",
    createdAt: new Date("2026-11-07T15:00:00Z"),
    termMonths: 12,
    planName: S ? "Negocio" : "Conecta: internet gestionado por sede",
    users: S ? 15 : 0,
    visitsIncluded: S ? 1 : 0,
    lines: [{ code: "negocio", description: "Plan Negocio (hasta 15 usuarios)", qty: 1, unitPrice: "375.00", lineTotal: "375.00", recurring: true }],
    monthlyTotal: "445.66",
    oneTime: "0.00",
    promoCode: "instalacion_gratis",
    internetSites: C ? ["Sede principal"] : [],
    account,
    priceTerms: terms,
    templateVersion: "2026-11-A2",
    hasSupport: S,
    securityEmail: null,
    ...over,
  };
}

/** The document body only: the shared layout's CSS legitimately contains braces. */
const bodyOf = (html: string) => html.replace(/<style>[\s\S]*?<\/style>/, "");

const FORBIDDEN = ["{", "}", "undefined", "null", "NaN", "$NaN", "$15.00", "política vigente", "plena validez", "usted", "Usted", "El cobro es automático", "visitas adicionales se cotizan aparte"];

function assertClean(html: string) {
  const body = bodyOf(html);
  for (const f of FORBIDDEN) expect(body, `contains "${f}"`).not.toContain(f);
  expect(body).not.toMatch(/cláusulas? \d/);
}

const MINIMAL: PriceTerms = { pricedAt: "2026-11-07T15:00:00.000Z", currency: "USD", itbmsRate: "0.07" };

describe("contract template 2026-11-A2", () => {
  for (const kind of ["S", "C", "SC"] as const) {
    it(`${kind}: no clause prints an empty variable, with and without the optional snapshot values`, () => {
      for (const terms of [FULL_TERMS, MINIMAL, null]) {
        assertClean(contractHtml(view(kind, terms)));
        for (const k of ["extraVisitPrice", "extraUserPrice", "installationValue", "slaCreditPercent", "slaCreditCapPercent"] as const) {
          const t = { ...FULL_TERMS };
          delete t[k];
          assertClean(contractHtml(view(kind, t)));
        }
      }
      assertClean(contractHtml(view(kind, FULL_TERMS, { visitsIncluded: 0 })));
    });
  }

  it("every clause and annex item is pending the lawyer's review and the marker is printed", () => {
    for (const c of [...clauses(view("SC")), ...ANNEX_A, ...ANNEX_B]) expect(c.review).toBe("pendiente revisión de abogado");
    const html = contractHtml(view("SC"));
    expect(html).toContain("Plantilla 2026-11-A2 · Texto pendiente de revisión de abogado");
    expect(html).toContain(LEGAL_FOOTER);
    expect(LEGAL_FOOTER).toBe("Texto pendiente de revisión de abogado (plantilla 2026-11-A2)");
  });

  it("S+C: the clause list in order, with the snapshot prices", () => {
    const list = clauses(view("SC"));
    expect(list.map((c) => c.heading)).toEqual([
      "Objeto",
      "Alcance del soporte",
      "Conecta: internet gestionado por sede",
      "Precio y forma de pago",
      "Vigencia y renovación",
      "Garantía del primer mes",
      "Terminación anticipada",
      "Niveles de servicio",
      "Salida por incumplimiento reiterado de los niveles de servicio",
      "Obligaciones de EL CLIENTE",
      "Suspensión",
      "Confidencialidad",
      "Datos personales",
      "Acceso remoto y custodia de credenciales",
      "Modificaciones e idioma",
      "Ley aplicable",
      "Firma electrónica",
    ]);
    const html = contractHtml(view("SC"));
    expect(html).toContain("bajo el plan Negocio para hasta 15 usuarios, y el servicio Conecta de internet gestionado en 1 sede(s): Sede principal");
    expect(html).toContain("Incluye 1 visita(s) en sitio al mes");
    expect(html).toContain("la cotiza antes a $40.00 más ITBMS");
    expect(html).toContain("se facturan a $20.00 mensuales más ITBMS");
    expect(html).toContain("valor de la instalación: $200.00 más ITBMS");
    expect(html).toContain("un crédito del 10 % de la mensualidad del plan de soporte de ese mes, hasta un máximo del 100 % de esa mensualidad");
    expect(html).toContain("Al terminar, EL CLIENTE devolverá los equipos entregados en comodato.");
    expect(html).toContain("en las sedes con Conecta y enlace propio, mantener vigente con su proveedor el servicio de internet");
    expect(html).toContain("en su texto según la Ley 478 de 2025");
    expect(html).toContain("sin perjuicio de los derechos que la Ley 45 de 2007 reconoce a EL CLIENTE como consumidor");
    expect(html).toContain("EL CLIENTE — firma electrónica: ver la constancia de firma");
    expect(html).not.toContain("ninguna cláusula");
  });

  it("C only: no support scope, no SLA exit and no credit sentence", () => {
    const list = clauses(view("C"));
    const headings = list.map((c) => c.heading);
    expect(headings).not.toContain("Alcance del soporte");
    expect(headings).not.toContain("Salida por incumplimiento reiterado de los niveles de servicio");
    const html = contractHtml(view("C"));
    expect(html).not.toContain("crédito del");
    expect(html).not.toContain("plan Conecta para hasta 0 usuarios");
    expect(html).toContain("EL PROVEEDOR prestará a EL CLIENTE el servicio Conecta de internet gestionado en 1 sede(s)");
    expect(html).toContain("de los casos previstos en la cláusula «Vigencia y renovación», EL CLIENTE puede");
    expect(list.find((c) => c.key === "niveles")!.text.startsWith("Para Conecta, EL PROVEEDOR abre un ticket")).toBe(true);
  });

  it("S only: no Conecta clause, the SLA exit is referenced by its heading", () => {
    const html = contractHtml(view("S"));
    expect(html).not.toContain("Conecta");
    expect(html).toContain("las cláusulas «Vigencia y renovación» y «Salida por incumplimiento reiterado de los niveles de servicio»");
  });

  it("variants without the optional snapshot values", () => {
    const noVisitPrice = { ...FULL_TERMS };
    delete noVisitPrice.extraVisitPrice;
    expect(contractHtml(view("S", noVisitPrice))).toContain("la cotiza antes de hacerla y solo la hace");
    expect(contractHtml(view("S", FULL_TERMS, { visitsIncluded: 0 }))).toContain("No incluye visitas en sitio; cada visita en sitio es una visita adicional: EL PROVEEDOR la cotiza antes a $40.00");
    const noCap = { ...FULL_TERMS };
    delete noCap.slaCreditCapPercent;
    const h = contractHtml(view("S", noCap));
    expect(h).toContain("un crédito del 10 % de la mensualidad del plan de soporte de ese mes, que se aplica");
    const paidInstall = contractHtml(view("S", { ...FULL_TERMS, installationWaived: false }, { oneTime: "200.00", promoCode: null }));
    expect(paidInstall).toContain("más un pago único de instalación de $200.00 más ITBMS");
    expect(paidInstall).toContain("En ese caso EL CLIENTE paga solo los servicios prestados hasta esa fecha, sin cargo por terminación anticipada.");
    expect(contractHtml(view("S", null))).not.toContain("crédito del");
  });

  describe("A2: Conecta link modalities", () => {
    const LINK = { site: "Sede principal", monthlyPrice: "65.00", speedMbps: 200, carrier: "Operador Uno" };
    const RESOLD: PriceTerms = { ...FULL_TERMS, internetLinks: [LINK] };
    const two = { internetSites: ["Sede principal", "Sucursal Costa del Este"] };

    it("no clause says Vijor never resells internet, in any modality", () => {
      for (const v of [view("SC"), view("C"), view("SC", RESOLD), view("C", RESOLD), view("SC", RESOLD, two)]) {
        const html = contractHtml(v);
        assertClean(html);
        expect(html).not.toMatch(/no presta, vende, revende|no vende ni revende|no revende/);
      }
    });

    it("(b) own link only: managed link text, claims authorization, no concession clause", () => {
      const list = clauses(view("SC"));
      expect(list.map((c) => c.key)).not.toContain("enlace_reventa");
      const conecta = list.find((c) => c.key === "conecta")!.text;
      expect(conecta).toContain("En la sede Sede principal, el enlace de internet es propio de EL CLIENTE: EL CLIENTE lo contrata y lo paga directamente a su proveedor de internet, y EL PROVEEDOR lo gestiona");
      expect(conecta).toContain("EL CLIENTE autoriza expresamente a EL PROVEEDOR a presentar en su nombre y dar seguimiento a los reclamos");
      expect(contractHtml(view("SC"))).not.toContain("concesión No. 500");
      expect(list.find((c) => c.key === "niveles")!.text).toContain("gestiona el reclamo ante el proveedor de internet de EL CLIENTE; la reparación del enlace corresponde a ese proveedor.");
    });

    it("(a) resold link: concession clause after Conecta, carrier service levels, Vijor manages claims, pending review", () => {
      const list = clauses(view("SC", RESOLD));
      const keys = list.map((c) => c.key);
      expect(keys.indexOf("enlace_reventa")).toBe(keys.indexOf("conecta") + 1);
      const r = list.find((c) => c.key === "enlace_reventa")!;
      expect(r.heading).toBe("Enlace de internet provisto por EL PROVEEDOR");
      expect(r.review).toBe("pendiente revisión de abogado");
      expect(r.text).toContain(
        "EL PROVEEDOR es titular de la concesión No. 500 para el Servicio de Reventa de Servicios de Telecomunicaciones, otorgada por la Autoridad Nacional de los Servicios Públicos (ASEP) mediante la Resolución AN No. 20172-Telco de 21 de abril de 2025",
      );
      expect(r.text).toContain("Sede principal (200 Mbps, operador Operador Uno, $65.00 mensuales más ITBMS)");
      expect(r.text).toContain("los niveles de servicio del enlace (velocidad, disponibilidad y tiempos de reparación) son los que ese operador ofrece");
      expect(r.text).toContain("presenta y da seguimiento a los reclamos ante ese operador");
      expect(r.text).toContain("no lleva el descuento combo");
      const conecta = list.find((c) => c.key === "conecta")!.text;
      expect(conecta).toContain("En la sede Sede principal, el enlace de internet lo provee EL PROVEEDOR conforme a la cláusula «Enlace de internet provisto por EL PROVEEDOR».");
      expect(conecta).not.toContain("propio de EL CLIENTE");
      expect(list.find((c) => c.key === "niveles")!.text).toContain("gestiona el reclamo ante el operador del enlace provisto por EL PROVEEDOR; la reparación del enlace corresponde a ese operador.");
      expect(list.find((c) => c.key === "obligaciones")!.text).not.toContain("mantener vigente con su proveedor");
      expect(list.find((c) => c.key === "objeto")!.text).toContain("con el enlace de internet provisto por EL PROVEEDOR en Sede principal");
    });

    it("mixed sites: each modality names its sites; a link for an unknown site is ignored", () => {
      const list = clauses(view("SC", RESOLD, two));
      const conecta = list.find((c) => c.key === "conecta")!.text;
      expect(conecta).toContain("En la sede Sede principal, el enlace de internet lo provee EL PROVEEDOR");
      expect(conecta).toContain("En la sede Sucursal Costa del Este, el enlace de internet es propio de EL CLIENTE");
      expect(list.find((c) => c.key === "niveles")!.text).toContain("ante el proveedor del enlace (el operador del enlace provisto por EL PROVEEDOR o el proveedor de internet de EL CLIENTE, según la sede)");
      expect(list.find((c) => c.key === "obligaciones")!.text).toContain("en las sedes con Conecta y enlace propio");
      const stray = clauses(view("SC", { ...FULL_TERMS, internetLinks: [{ ...LINK, site: "Otra" }] }));
      expect(stray.map((c) => c.key)).not.toContain("enlace_reventa");
    });
  });

  it("prints the security contact when the customer gave one", () => {
    expect(contractHtml(view("S", FULL_TERMS, { securityEmail: "seguridad@fasedos.com.pa" }))).toContain("Contacto para avisos de seguridad y datos personales: seguridad@fasedos.com.pa.");
    expect(contractHtml(view("S"))).not.toContain("Contacto para avisos de seguridad");
  });

  it("Annex A items 2–5 and Annex B (a)–(f) with the subprocessor table", () => {
    const html = contractHtml(view("SC"));
    expect(html).toContain("salvo a los subprocesadores del Anexo B");
    expect(html).toContain("cuando el portal del cliente esté disponible");
    expect(html).toContain("para los datos personales, la obligación no vence (Anexo B)");
    expect(html).toContain("según el literal (e) del Anexo B");
    expect(html).not.toContain("puede consultar en su portal");
    for (const h of ["Partes y objeto", "(a) Instrucciones y medidas de seguridad", "(b) Incidentes de seguridad", "(c) Confidencialidad", "(d) Subprocesadores", "(e) Devolución y eliminación", "(f) Transferencias internacionales"]) {
      expect(html).toContain(`<strong>${h}.</strong>`);
    }
    expect(html).toContain("(versión 2026-11-A1)");
    expect(html).toContain("<th>País donde se tratan los datos</th>");
    expect(html).toContain("Por definir: EL PROVEEDOR pedirá la autorización de EL CLIENTE antes de usarlo");
    expect(html).toContain("<td>Por definir</td>");
    expect(html).toContain("Meta Platforms, Inc. (WhatsApp Business)");
  });
});

describe("signature evidence page", () => {
  const decl = signingDeclarations({ company: "Fase Dos, S.A.", number: "CON-2026-0001", templateVersion: "2026-11-A1" }).items;
  const base: SignatureEvidenceView = {
    number: "CON-2026-0001",
    templateVersion: "2026-11-A1",
    createdAt: new Date("2026-11-07T15:00:00Z"),
    company: "Fase Dos, S.A.",
    ruc: "155700000-1-2020",
    dv: "45",
    pdfSha256: "a".repeat(64),
    signerName: "Ana Pérez",
    signerIdType: "cedula",
    signerIdNumber: "8-123-4567",
    signerRole: "Gerente general",
    declarations: decl,
    channel: "whatsapp",
    verifiedPhone: "+50761124242",
    signerContact: "+50761124242",
    emailFallback: null,
    otpCode: "123456",
    otpSentAt: new Date("2026-11-07T15:10:00Z"),
    otpExpiresAt: new Date("2026-11-07T15:20:00Z"),
    attempts: 1,
    at: new Date("2026-11-07T15:12:00Z"),
    ip: "203.0.113.7",
    userAgent: "E2E-A1",
    envName: "test",
  };

  it("prints every evidence item", () => {
    const html = signatureEvidenceHtml(base);
    assertClean(html);
    expect(html).toContain("Constancia de firma electrónica");
    expect(html).toContain("Contrato CON-2026-0001 · plantilla 2026-11-A1");
    expect(html).toContain(`huella SHA-256 <span class="small">${"a".repeat(64)}</span>`);
    expect(html).toContain("Ana Pérez, Cédula 8-123-4567, Gerente general de Fase Dos, S.A. (RUC 155700000-1-2020 DV 45)");
    expect(html).toContain("1. He leído el contrato CON-2026-0001");
    expect(html).toContain("3. Autorizo expresamente");
    expect(html).toContain("enviado por WhatsApp al +50761124242 (teléfono verificado con el código)");
    expect(html).toContain("<strong>Código validado:</strong> 123456");
    expect(html).toContain("intentos fallidos: 1");
    expect(html).toContain("<strong>Dirección IP:</strong> 203.0.113.7 · <strong>Navegador:</strong> E2E-A1");
    expect(html).toContain("Entorno de pruebas (test): esta firma no tiene efectos legales.");
    expect(html).not.toContain("Huella SHA-256 del documento firmado");
  });

  it("e-mail variants say there is no verified phone and who allowed the channel", () => {
    const byAdmin = signatureEvidenceHtml({ ...base, channel: "email", verifiedPhone: null, signerContact: "ana@fasedos.com.pa", emailFallback: { allowedBy: "Admin Vijor", allowedAt: new Date("2026-11-07T14:00:00Z"), reason: "El cliente no tiene WhatsApp" } });
    expect(byAdmin).toContain("enviado por correo a ana@fasedos.com.pa; sin teléfono verificado (canal habilitado por Admin Vijor el");
    expect(byAdmin).toContain("«El cliente no tiene WhatsApp»");
    const byConfig = signatureEvidenceHtml({ ...base, channel: "email", verifiedPhone: null, signerContact: "ana@fasedos.com.pa", emailFallback: { byConfig: true } });
    expect(byConfig).toContain("sin teléfono verificado (canal habilitado por la configuración del sistema)");
  });

  it("production prints no test-environment line; a legacy contract says so", () => {
    const html = signatureEvidenceHtml({ ...base, envName: "prod", templateVersion: null, ip: null, userAgent: null });
    expect(html).not.toContain("Entorno de pruebas");
    expect(html).toContain("plantilla anterior a 2026-11-A1");
    expect(html).toContain("no disponible");
  });
});
