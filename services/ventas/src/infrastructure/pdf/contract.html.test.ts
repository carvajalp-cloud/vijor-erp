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
    oneTimeTotal: "0.00",
    promoCode: "instalacion_gratis",
    internetSites: C ? ["Sede principal"] : [],
    account,
    priceTerms: terms,
    templateVersion: "2026-11-A3",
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

describe("contract template 2026-11-A3 (A2 text when there are no product lines)", () => {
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
    expect(html).toContain("Plantilla 2026-11-A3 · Texto pendiente de revisión de abogado");
    expect(html).toContain(LEGAL_FOOTER);
    expect(LEGAL_FOOTER).toBe("Texto pendiente de revisión de abogado (plantilla 2026-11-A3)");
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

    describe("market-standard resale clauses (owner 2026-11-21)", () => {
      const LINK_KEYS = ["enlace_reventa", "enlace_plazo", "enlace_creditos", "enlace_equipos", "enlace_uso", "enlace_responsabilidad", "enlace_fuerza_mayor", "enlace_reclamos", "enlace_datos"];
      const text = (v: ContractView, key: string) => clauses(v).find((c) => c.key === key)?.text ?? "";

      it("appear, in order and pending review, only when a site has a resold link", () => {
        const list = clauses(view("SC", RESOLD));
        const keys = list.map((c) => c.key);
        const start = keys.indexOf("conecta") + 1;
        expect(keys.slice(start, start + LINK_KEYS.length)).toEqual(LINK_KEYS);
        for (const c of list.filter((x) => LINK_KEYS.includes(x.key))) expect(c.review).toBe("pendiente revisión de abogado");
        for (const v of [view("SC"), view("C"), view("S"), view("S", RESOLD)]) {
          const k = clauses(v).map((c) => c.key);
          for (const key of LINK_KEYS) expect(k).not.toContain(key);
        }
        expect(clauses(view("C", RESOLD)).map((c) => c.key)).toEqual(expect.arrayContaining(LINK_KEYS));
      });

      it("(a) minimum term: lesser of remaining link fees or documented carrier penalty, plus unamortized installation; no charge for reiterated carrier failures", () => {
        const t = text(view("SC", RESOLD), "enlace_plazo");
        expect(t).toContain("El plazo mínimo de cada enlace provisto por EL PROVEEDOR coincide con el período inicial de 12 meses de este contrato.");
        expect(t).toContain("(i) las mensualidades del enlace de esa sede que falten para cumplir el plazo mínimo; o (ii) la penalidad que el operador efectivamente cobre a EL PROVEEDOR");
        expect(t).toContain("debidamente documentada");
        expect(t).toContain("más la parte no amortizada de los costos de instalación del enlace");
        expect(t).toContain("conforme al principio del artículo 77 de la Ley 45 de 2007");
        expect(t).toContain("3 o más fallas atribuibles al operador");
        expect(t).toContain("en los mismos términos y plazos de la cláusula «Salida por incumplimiento reiterado de los niveles de servicio», aplicados a los niveles de servicio que ofrece el operador");
        expect(text(view("C", RESOLD), "enlace_plazo")).toContain("avisando por WhatsApp o por correo dentro de los 30 días siguientes a la última de esas fallas");
        expect(text(view("C", RESOLD), "enlace_plazo")).not.toContain("«Salida por incumplimiento");
        // the general termination clause excepts the link only when there is one
        expect(text(view("SC", RESOLD), "terminacion")).toContain("salvo lo previsto para el enlace de internet en la cláusula «Plazo mínimo y terminación anticipada del enlace»");
        expect(text(view("SC", { ...RESOLD, installationWaived: false }), "terminacion")).toContain("sin cargo por terminación anticipada, salvo lo previsto para el enlace");
        expect(text(view("SC"), "terminacion")).not.toContain("salvo lo previsto para el enlace");
      });

      it("(b) carrier credits pass through on the next invoice, no own credits; (c) carrier equipment; (d) price kept, 60-day notice", () => {
        const cr = text(view("SC", RESOLD), "enlace_creditos");
        expect(cr).toContain("que el operador efectivamente reconozca a EL PROVEEDOR se trasladan a EL CLIENTE en la factura siguiente");
        expect(cr).toContain("en la proporción que corresponda a la sede afectada");
        expect(cr).toContain("EL PROVEEDOR no otorga créditos propios por fallas, interrupciones o lentitud del enlace");
        expect(cr).toContain("«Niveles de servicio»");
        expect(text(view("C", RESOLD), "enlace_creditos")).not.toContain("soporte");
        const eq = text(view("SC", RESOLD), "enlace_equipos");
        expect(eq).toContain("como la ONT, el módem o la antena, son propiedad del operador");
        expect(eq).toContain("responde por su pérdida o daño, salvo el desgaste normal por el uso");
        expect(eq).toContain("los devuelve o permite su retiro al terminar el servicio del enlace");
        const main = text(view("SC", RESOLD), "enlace_reventa");
        expect(main).toContain("Aunque el operador modifique el precio que cobra a EL PROVEEDOR, el precio del enlace para EL CLIENTE se mantiene sin cambios durante la vigencia");
        expect(main).toContain("con al menos 60 días de anticipación al vencimiento");
      });

      it("(e) use and suspension for misuse or authority order; (f) non-payment suspension with notice", () => {
        const u = text(view("SC", RESOLD), "enlace_uso");
        expect(u).toContain("no lo revende ni lo cede a terceros");
        expect(u).toContain("envío masivo de mensajes no solicitados (spam), para ataques o accesos no autorizados");
        expect(u).toContain("ante un uso indebido comprobado o por orden de autoridad competente, avisando a EL CLIENTE por WhatsApp y por correo");
        const s = text(view("SC", RESOLD), "suspension");
        expect(s).toContain("Ante mora superior a 15 días");
        expect(s).toContain("el aviso se envía con al menos 48 horas de anticipación a la suspensión, indica el monto adeudado");
        expect(text(view("SC"), "suspension")).toBe("Ante mora superior a 15 días, EL PROVEEDOR podrá suspender el servicio previo aviso por WhatsApp y correo, y reactivarlo al regularizarse el pago.");
      });

      it("(g) liability cap of 3 link fees, no indirect damages, except wilful misconduct or gross negligence; (h) force majeure incl. third-party plant damage", () => {
        const r = text(view("SC", RESOLD), "enlace_responsabilidad");
        expect(r).toContain("no responde por el lucro cesante");
        expect(r).toContain("daños indirectos o consecuenciales");
        expect(r).toContain("no excederá un monto igual a 3 mensualidades del enlace de esa sede");
        expect(r).toContain("no se aplican en caso de dolo o culpa grave de EL PROVEEDOR");
        const f = text(view("SC", RESOLD), "enlace_fuerza_mayor");
        expect(f).toContain("caso fortuito o fuerza mayor");
        expect(f).toContain("daños a la planta o a la red del operador causados por terceros, como cortes de cable, robo o vandalismo");
      });

      it("(i) claims answered in 10 business days, then ASEP (generic norm, no resolution number); (j) data shared with the carrier under Annex B", () => {
        const r = text(view("SC", RESOLD), "enlace_reclamos");
        expect(r).toContain("en un plazo máximo de 10 días hábiles desde su recepción");
        expect(r).toContain("puede acudir a la Autoridad Nacional de los Servicios Públicos (ASEP) conforme a la normativa vigente de protección de los usuarios de los servicios de telecomunicaciones");
        expect(r).not.toMatch(/Resolución|No\. \d/);
        const dt = text(view("SC", RESOLD), "enlace_datos");
        expect(dt).toContain("a los efectos del literal (d) del Anexo B");
        expect(dt).toContain("Ley 81 de 2019");
        assertClean(contractHtml(view("SC", RESOLD)));
      });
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

describe("A3: other products and services (template 2026-11-A3)", () => {
  const laptop = { kind: "computadoras" as const, description: "Laptop de 14 pulgadas", qty: 2, unitPrice: "450.00", billing: "unico" as const };
  const m365 = { kind: "licencias" as const, description: "Microsoft 365 Empresa Estándar", qty: 10, unitPrice: "12.50", billing: "mensual" as const };
  const laptopLine = { code: "producto_computadoras", description: "Computadoras: Laptop de 14 pulgadas", qty: 2, unitPrice: "450.00", lineTotal: "900.00", recurring: false };
  const m365Line = { code: "producto_licencias", description: "Microsoft 365 y licencias: Microsoft 365 Empresa Estándar", qty: 10, unitPrice: "12.50", lineTotal: "125.00", recurring: true };
  const only = (items: (typeof laptop | typeof m365)[], over: Partial<ContractView>): ContractView =>
    view("S", { ...MINIMAL, items }, { planName: "Otros productos y servicios", users: 0, visitsIncluded: 0, promoCode: null, internetSites: [], hasSupport: false, ...over });

  it("one-time only: the sale clauses, no service clause, no monitoring agent, the one-time total", () => {
    const c = only([laptop], { lines: [laptopLine], monthlyTotal: "0.00", oneTime: "900.00", oneTimeTotal: "963.00" });
    expect(clauses(c).map((k) => k.heading)).toEqual([
      "Objeto",
      "Otros productos y servicios",
      "Entrega y aceptación",
      "Propiedad y riesgo",
      "Garantía de los equipos",
      "Garantía de los trabajos de instalación",
      "Devoluciones",
      "Pago de los productos y servicios",
      "Precio y forma de pago",
      "Obligaciones de EL CLIENTE",
      "Confidencialidad",
      "Datos personales",
      "Acceso remoto y custodia de credenciales",
      "Modificaciones e idioma",
      "Ley aplicable",
      "Firma electrónica",
    ]);
    for (const k of clauses(c)) expect(k.review).toBe("pendiente revisión de abogado");
    const html = contractHtml(c);
    assertClean(html);
    expect(html).toContain("EL PROVEEDOR venderá o prestará a EL CLIENTE los productos y servicios de la cláusula «Otros productos y servicios»");
    expect(html).toContain("Computadoras: Laptop de 14 pulgadas (2 × $450.00 más ITBMS, pago único)");
    expect(html).toContain("la garantía del primer mes no los comprende");
    expect(html).toContain("pasan a EL CLIENTE con su entrega");
    expect(html).toContain("tienen la garantía de su fabricante");
    expect(html).toContain("una garantía de 30 días calendario desde su aceptación");
    expect(html).toContain("No se aceptan devoluciones por cambio de opinión.");
    expect(html).toContain("Los productos y servicios de pago único se pagan con la primera factura");
    expect(html).toContain("EL CLIENTE pagará $963.00 (ITBMS incluido) en un pago único, con la primera factura");
    expect(html).toContain("<strong>Pago único: $963.00</strong>");
    expect(html).not.toContain("Mensualidad:");
    expect(html).not.toContain("agente de monitoreo");
    expect(html).not.toContain("Licencias de software");
    expect(html).not.toContain("se renueva automáticamente");
  });

  it("monthly licences only: renewal, termination, suspension and the vendor terms; no guarantee and no SLA", () => {
    const c = only([m365], { lines: [m365Line], monthlyTotal: "133.75", oneTime: "0.00", oneTimeTotal: "0.00" });
    const headings = clauses(c).map((k) => k.heading);
    for (const h of ["Vigencia y renovación", "Terminación anticipada", "Suspensión", "Licencias de software"]) expect(headings).toContain(h);
    for (const h of ["Garantía del primer mes", "Niveles de servicio", "Alcance del soporte"]) expect(headings).not.toContain(h);
    const html = contractHtml(c);
    assertClean(html);
    expect(html).toContain("como las de Microsoft 365, se rigen además por los términos de uso de su fabricante");
    expect(html).toContain("Los mensuales se facturan cada mes por adelantado");
    expect(html).toContain("EL CLIENTE pagará una mensualidad de $133.75 (ITBMS incluido).");
    expect(html).toContain("Fuera de los casos previstos en la cláusula «Vigencia y renovación», EL CLIENTE puede terminar");
    expect(html).not.toContain("Pago único:");
  });

  it("support + Conecta + products: the guarantee excludes the lines and the price clause prints the one-time products apart", () => {
    const lines = [...view("SC").lines, laptopLine, m365Line];
    const c = view("SC", { ...FULL_TERMS, installationWaived: false, items: [laptop, m365] }, { lines, oneTime: "1100.00", oneTimeTotal: "1177.00", promoCode: null });
    const html = contractHtml(c);
    assertClean(html);
    expect(html).toContain("Esta garantía no comprende los productos y servicios de la cláusula «Otros productos y servicios»");
    expect(html).toContain("más un pago único de instalación de $200.00 más ITBMS, y un pago único de $900.00 más ITBMS por los productos y servicios de pago único");
    expect(html).toContain("No incluye la compra de equipos, licencias ni cableado, salvo los de la cláusula «Otros productos y servicios».");
    expect(html).toContain("y los productos y servicios de la cláusula «Otros productos y servicios», conforme a la cotización");
    expect(html).toContain("instalar y configurar los productos de la cláusula «Otros productos y servicios» y atender los tickets");
    expect(html).toContain("La terminación no afecta lo ya entregado ni lo de pago único");
    const headings = clauses(c).map((k) => k.heading);
    expect(headings.indexOf("Otros productos y servicios")).toBeGreaterThan(headings.indexOf("Conecta: internet gestionado por sede"));
    expect(headings.indexOf("Otros productos y servicios")).toBeLessThan(headings.indexOf("Precio y forma de pago"));
  });

  it("without product lines A3 prints exactly the A2 clauses", () => {
    for (const k of ["S", "C", "SC"] as const) {
      const text = clauses(view(k)).map((c) => c.text).join("\n");
      expect(text).not.toContain("Otros productos y servicios");
      expect(text).not.toContain("Entrega y aceptación");
    }
  });

  it("A3 keeps the A1 signing declarations", () => {
    const d = signingDeclarations({ company: "Fase Dos, S.A.", number: "CON-2026-0009", templateVersion: "2026-11-A3" });
    expect(d.version).toBe("2026-11-A3");
    expect(d.items.map((i) => i.key)).toEqual(["aceptacion", "facultades", "acceso_remoto"]);
    expect(d.items[0]!.text).toContain("anexos A (acuerdo de confidencialidad) y B");
  });
});
