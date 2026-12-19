import { z } from "zod";

import { defineEvent, moneySchema } from "./envelope.js";

export const leadSourceSchema = z.enum(["web", "whatsapp", "email", "manual"]);
export const leadNeedSchema = z.enum(["internet", "soporte", "combo", "otros"]);
export const leadStageSchema = z.enum(["nuevo", "visita", "cotizado", "contrato", "ganado", "perdido", "spam"]);

export const contactSchema = z.object({
  name: z.string().min(1),
  phone: z.string().min(6).optional(),
  email: z.string().email().optional(),
});

/** Phase 6 (D28): click ids are stored as their kind only, never their value. */
export const clickIdKindSchema = z.enum(["gclid", "fbclid", "msclkid"]);

/** Phase 6 (D28): one visit's origin as captured by apps/web (first-party storage). */
export const touchSchema = z.object({
  source: z.string().max(200).optional(),
  medium: z.string().max(200).optional(),
  campaign: z.string().max(200).optional(),
  content: z.string().max(200).optional(),
  term: z.string().max(200).optional(),
  referrer: z.string().max(500).optional(),
  landingPath: z.string().max(500).optional(),
  clickIdKind: clickIdKindSchema.optional(),
  at: z.string().datetime({ offset: true }).optional(),
});

/** Flat fields = last non-direct touch (Phase 1 meaning kept: the touch that led to the form). Phase 6 adds the optional rest. */
export const attributionSchema = z.object({
  source: z.string().optional(),
  medium: z.string().optional(),
  campaign: z.string().optional(),
  content: z.string().optional(),
  term: z.string().optional(),
  referrer: z.string().optional(),
  landingPath: z.string().optional(),
  // Phase 6, optional (v1 kept)
  clickIdKind: clickIdKindSchema.optional(),
  at: z.string().datetime({ offset: true }).optional(),
  firstTouch: touchSchema.optional(),
});
export type Touch = z.infer<typeof touchSchema>;
export type Attribution = z.infer<typeof attributionSchema>;

export const LeadCreado = defineEvent({
  type: "ventas.lead.creado",
  version: 1,
  description:
    "A lead was stored (site form, WhatsApp, email or manual). Phase 6: attribution.firstTouch = first visit (first-party storage), flat fields = last non-direct touch.",
  payload: z.object({
    leadId: z.string().uuid(),
    source: leadSourceSchema,
    channel: z.string().min(1),
    contact: contactSchema,
    company: z.string().optional(),
    need: leadNeedSchema,
    message: z.string().max(2000).optional(),
    attribution: attributionSchema.optional(),
    consent: z.boolean(),
  }),
});

export const LeadActualizado = defineEvent({
  type: "ventas.lead.actualizado",
  version: 1,
  description: "Pipeline move: stage and/or owner changed.",
  payload: z.object({
    leadId: z.string().uuid(),
    stage: leadStageSchema,
    ownerId: z.string().optional(),
    lostReason: z.string().max(500).optional(),
  }),
});

export const VisitaSolicitada = defineEvent({
  type: "ventas.visita.solicitada",
  version: 1,
  description: "The free 2-hour pre-sale visit was requested; mesa must reserve a real technician slot.",
  payload: z.object({
    visitRequestId: z.string().uuid(),
    leadId: z.string().uuid(),
    wantedAt: z.string().datetime({ offset: true }).optional(),
    address: z.string().min(1),
    kind: z.literal("preventa"),
    durationMin: z.literal(120),
  }),
});

export const VisitaCancelada = defineEvent({
  type: "ventas.visita.cancelada",
  version: 1,
  description: "The lead cancelled the visit; mesa frees the slot.",
  payload: z.object({
    visitRequestId: z.string().uuid(),
    visitId: z.string().uuid().optional(),
    reason: z.string().max(500).optional(),
  }),
});

export const quoteLineSchema = z.object({
  code: z.string().min(1),
  description: z.string().min(1),
  qty: z.number().int().positive(),
  unitPrice: moneySchema,
  lineTotal: moneySchema,
});

/** Where the customer reads/accepts a quote or signs a contract (public page on the site, token-protected). */
export const publicLinkSchema = z.object({ url: z.string().url() });

const decimal2 = z.string().regex(/^\d+\.\d{2}$/, "decimal string with 2 dp");
const percentString = z.string().regex(/^\d+(\.\d{1,2})?$/);

// ── A3: other products and services (ADR-0017) ───────────────────────────────
/** The line kinds sales picks from (the public site's "Equipos y licencias" lines + one-off work). */
export const ITEM_KINDS = ["computadoras", "impresoras", "redes", "camaras", "licencias", "proyecto"] as const;
export const itemKindSchema = z.enum(ITEM_KINDS);
export type ItemKind = z.infer<typeof itemKindSchema>;
/** Spanish label of each kind, printed on quotes, contracts and invoices. */
export const ITEM_KIND_LABEL: Readonly<Record<ItemKind, string>> = {
  computadoras: "Computadoras",
  impresoras: "Impresoras",
  redes: "Redes y wifi",
  camaras: "Cámaras",
  licencias: "Microsoft 365 y licencias",
  proyecto: "Otros",
};
export const itemBillingSchema = z.enum(["unico", "mensual"]);
export type ItemBilling = z.infer<typeof itemBillingSchema>;
export const MAX_ITEMS = 50;
export const ITEM_DESCRIPTION_MAX = 200;
/**
 * planCode of `ventas.contrato.firmado` when the contract has neither support nor Conecta (only items), and the
 * planCode / kind `productos` of the clientes contract row that carries the items.
 */
export const ITEMS_PLAN_CODE = "productos";
export const ITEMS_PLAN_NAME = "Otros productos y servicios";
/** Quote and invoice line code of an item: `producto_<kind>` (≤ 40 chars). */
export const itemLineCode = (kind: ItemKind): string => `producto_${kind}`;
/** "Computadoras: Laptop de 14 pulgadas con Windows 11 Pro" */
export const itemLineDescription = (i: { kind: ItemKind; description: string }): string => `${ITEM_KIND_LABEL[i.kind]}: ${i.description.trim()}`;

const itemTermsSchema = z.object({
  kind: itemKindSchema,
  description: z.string().min(1).max(ITEM_DESCRIPTION_MAX),
  qty: z.number().int().positive().max(10_000),
  /** pre-ITBMS unit price typed by sales */
  unitPrice: decimal2,
  billing: itemBillingSchema,
});

/**
 * A4 (Phase 9, ADR-0018): the 2027 monthly services. Every line says whether it is paid once (`nrc`, installation and
 * equipment) or every month (`mrc`, services and Internet Vijor). The two blocks carry their own ITBMS; nothing here is
 * a loose "total". The carrier of an Internet Vijor line is internal: only the contract prints it.
 */
export const SERVICE_CODES = [
  "vigilado",
  "respaldo",
  "seguridad",
  "asistente_365",
  "wifi_resenas",
  "internet_vijor",
  "instalacion",
  // O2 (spec 2026-12-12): the 9 services; these three are quoted (cost + margin), never listed
  "internet_empresarial",
  "microsoft_365",
  "equipo",
  // Phase 14 (2026-12-17): Servidores vigilados — three monthly plans per server and the one-time installation per server
  "servidores_vigilancia",
  "servidores_administrado",
  "servidores_critico",
  "instalacion_servidor",
] as const;
export type ServiceCode = (typeof SERVICE_CODES)[number];
/** Phase 14: the monthly server plans (priced per server, volume rule from the catalogue parameters). */
export const SERVER_PLAN_CODES = ["servidores_vigilancia", "servidores_administrado", "servidores_critico"] as const;
export type ServerPlanCode = (typeof SERVER_PLAN_CODES)[number];
/** Phase 14: the one-time installation per server (agent + first full scan). */
export const SERVER_INSTALLATION_CODE = "instalacion_servidor";
/** Line code of an equipment line of a service proposal (always `nrc`). */
export const SERVICE_EQUIPMENT_CODE = "equipo";
/** Line code of a Microsoft 365 licence line of a service proposal (always `mrc`). */
export const SERVICE_LICENSE_CODE = "microsoft_365";
/** Links Vijor resells (the carrier is internal: only the contract prints it). */
export const RESOLD_INTERNET_CODES = ["internet_vijor", "internet_empresarial"] as const;
export const isResoldInternet = (code: string): boolean => (RESOLD_INTERNET_CODES as readonly string[]).includes(code);
export const chargeTypeSchema = z.enum(["nrc", "mrc"]);
export type ChargeType = z.infer<typeof chargeTypeSchema>;
export const serviceUnitSchema = z.enum(["sede", "usuario", "local", "enlace", "unidad", "servidor"]);
export type ServiceUnit = z.infer<typeof serviceUnitSchema>;
export const linkRoleSchema = z.enum(["principal", "segundo"]);
export type LinkRole = z.infer<typeof linkRoleSchema>;
/** planCode of `ventas.contrato.firmado` and planCode / kind of the clientes row of a services contract. */
export const SERVICES_PLAN_CODE = "servicios";
export const SERVICES_PLAN_NAME = "Servicios Vijor";
export const SERVICES_TERM_MONTHS = 12;

const serviceLineTermsSchema = z.object({
  /** a SERVICE_CODES value or SERVICE_EQUIPMENT_CODE */
  code: z.string().min(1).max(40),
  /** customer-facing text, never the carrier: "Internet vigilado — sede 1" */
  description: z.string().min(1).max(200),
  chargeType: chargeTypeSchema,
  unit: serviceUnitSchema,
  qty: z.number().int().positive().max(10_000),
  /** pre-ITBMS */
  unitPrice: decimal2,
  lineTotal: decimal2,
  /** 1-based site number when the line belongs to one site */
  site: z.number().int().positive().max(50).optional(),
  /** Internet Vijor / empresarial only: role of the link and its carrier (internal; contract only) */
  link: z.object({ role: linkRoleSchema, carrier: z.string().min(1).max(80) }).optional(),
});
const chargeBlockSchema = z.object({ subtotal: decimal2, discount: decimal2, taxable: decimal2, itbms: decimal2, total: decimal2 });
/**
 * A5 (Phase 10, web 2027): the conditions the 2027 page promises. Present = template 2027-01-A5 (contract and billing
 * follow it); absent = 2027-01-A4. Fees are pre-ITBMS.
 */
export const servicesConditionsSchema = z.object({
  /** the one-time block in N equal monthly instalments without surcharge (1 = paid once, with the first invoice) */
  nrcInstallments: z.number().int().min(1).max(12),
  /** launch bonus: the first month of the monthly block is free (quoted before 2027-02-01, Panamá) */
  firstMonthFree: z.boolean(),
  /** days from the start of service in which the customer may end without penalty */
  guaranteeDays: z.number().int().nonnegative().max(90),
  /** after the term the contract goes on month to month; days of notice to end it */
  noticeDays: z.number().int().nonnegative().max(90),
  /** moving the service to a new address with coverage = a new installation, per site */
  relocationFee: decimal2,
  /** charge per gateway not returned at the end */
  equipmentReplacementFee: decimal2,
  /** Phase 14 (Anexo C): the servers' response times are part of the contract (flag `servidores_tiempos` ON when priced) */
  serverTimes: z.boolean().optional(),
});
export type ServicesConditions = z.infer<typeof servicesConditionsSchema>;

export const servicesTermsSchema = z.object({
  sites: z.number().int().positive().max(50),
  users: z.number().int().nonnegative().max(10_000),
  usesOwnInternet: z.boolean(),
  lines: z.array(serviceLineTermsSchema).min(1).max(100),
  /** one-time block (installation, equipment) */
  nrc: chargeBlockSchema,
  /** monthly block (services, Internet Vijor) */
  mrc: chargeBlockSchema,
  /** nrc.total + mrc.total */
  firstPayment: decimal2,
  /** nrc.total + termMonths × mrc.total */
  contractValue: decimal2,
  termMonths: z.number().int().positive().max(60),
  /** pre-ITBMS charge when the customer ends before termMonths (owner, 2026-12-08: 150.00); A4 only */
  earlyCancellationFee: decimal2,
  /** A5: the 2027 page's conditions (absent in A4 snapshots) */
  conditions: servicesConditionsSchema.optional(),
});
export type ServicesTerms = z.infer<typeof servicesTermsSchema>;
export type ServiceLineTerms = ServicesTerms["lines"][number];

/** A1 (D2): the prices and terms a quote was priced with; the signed contract keeps them. Decimal strings, one currency. */
export const priceTermsSchema = z.object({
  pricedAt: z.string().datetime({ offset: true }),
  currency: z.literal("USD"),
  itbmsRate: z.string().regex(/^\d\.\d{2,4}$/),
  supportPlan: z
    .object({ code: z.string().min(1), name: z.string().min(1), price: decimal2, maxUsers: z.number().int().nonnegative(), visitsIncluded: z.number().int().nonnegative() })
    .optional(),
  internetPlan: z.object({ code: z.string().min(1), name: z.string().min(1), pricePerSite: decimal2 }).optional(),
  extraUserPrice: decimal2.optional(),
  extraVisitPrice: decimal2.optional(),
  installationValue: decimal2.optional(),
  installationWaived: z.boolean().optional(),
  comboPercent: percentString.optional(),
  slaCreditPercent: percentString.optional(),
  slaCreditCapPercent: percentString.optional(),
  /**
   * A2 (concession ASEP No. 500, Resolución AN No. 20172-Telco): the internet links Vijor resells, at most one per
   * Conecta site (`site` is one of the contract's internet sites). The monthly price is entered by sales per site
   * (no list price); the combo never applies to it. Absent = every Conecta site uses the customer's own link.
   */
  internetLinks: z
    .array(
      z.object({
        site: z.string().min(1).max(120),
        monthlyPrice: decimal2,
        speedMbps: z.number().int().positive().max(100_000),
        carrier: z.string().min(1).max(80),
      }),
    )
    .max(50)
    .optional(),
  /**
   * A3 (2026-11-21, ADR-0017): "Otros productos y servicios" — goods, licences and one-off work priced by sales per line
   * (pre-ITBMS, no list price). `unico` lines are invoiced once with the first invoice after signing; `mensual` lines
   * with every monthly invoice. The combo never applies to them. Absent = the contract has none.
   */
  items: z.array(itemTermsSchema).max(MAX_ITEMS).optional(),
  /** A4 (Phase 9, ADR-0018): the 2027 services, NRC and MRC apart. Absent = not a services contract. */
  services: servicesTermsSchema.optional(),
});
export type PriceTerms = z.infer<typeof priceTermsSchema>;
export type InternetLinkTerms = NonNullable<PriceTerms["internetLinks"]>[number];
export type ItemTerms = NonNullable<PriceTerms["items"]>[number];

/** A1 (D10): a regular plan quote, or the automatic one-time quote of a billable extra visit. */
export const quoteKindSchema = z.enum(["plan", "visita_extra"]);
export const extraVisitRefSchema = z.object({
  accountId: z.string().uuid(),
  ticketId: z.string().uuid(),
  ticketNumber: z.string().min(1).optional(),
  visitId: z.string().uuid(),
  scheduledAt: z.string().datetime({ offset: true }),
  visitsIncluded: z.number().int().nonnegative(),
  /** Phase 4 (§17 H9), optional: the pre-ITBMS price the customer accepted (the quote's own priceTerms.extraVisitPrice); billing charges it. */
  unitPrice: moneySchema.optional(),
});

export const CotizacionEnviada = defineEvent({
  type: "ventas.cotizacion.enviada",
  version: 1,
  description:
    "A quote was sent (PDF stored; notificaciones delivers the link). A1: kind visita_extra = an automatic one-time extra-visit quote whose validUntil is the acceptance deadline; mesa records it on the visit.",
  payload: z.object({
    quoteId: z.string().uuid(),
    number: z.string().min(1),
    leadId: z.string().uuid(),
    contact: contactSchema,
    company: z.string().optional(),
    lines: z.array(quoteLineSchema).min(1),
    subtotal: moneySchema,
    discount: moneySchema,
    itbms: moneySchema,
    total: moneySchema,
    monthlyTotal: moneySchema,
    validUntil: z.string().datetime({ offset: true }),
    pdfKey: z.string().min(1),
    link: publicLinkSchema,
    // A1, optional (v1 kept)
    kind: quoteKindSchema.optional(),
    extraVisit: extraVisitRefSchema.optional(),
    /**
     * A4 (Phase 9), optional: a 2027 services proposal. notificaciones sends `propuesta_servicios` with the two fixed
     * lines (monthly MRC and one-time NRC, ITBMS included) instead of `cotizacion_enviada`.
     */
    services: z.object({ proposalNumber: z.string().min(1), mrcTotal: moneySchema, nrcTotal: moneySchema, sellerName: z.string().max(120).optional() }).optional(),
    /** A4, optional: the channels the salesperson chose; absent = every channel the contact has (pre-A4 behaviour). */
    channels: z.array(z.enum(["whatsapp", "email"])).min(1).optional(),
    /** Plan A, optional: an admin sent it (their click is the WhatsApp authorization). */
    approvedBy: z.string().min(1).optional(),
  }),
});

export const CotizacionAceptada = defineEvent({
  type: "ventas.cotizacion.aceptada",
  version: 1,
  description:
    "The customer accepted the quote on the public page. Plan quotes: legal data given, a contract follows. A1 visita_extra: mesa marks the visit accepted; Phase 4 bills it once the visit is checked out and the quote was not voided.",
  payload: z.object({
    quoteId: z.string().uuid(),
    leadId: z.string().uuid(),
    acceptedAt: z.string().datetime({ offset: true }),
    // A1, optional (v1 kept)
    kind: quoteKindSchema.optional(),
    accountId: z.string().uuid().optional(),
    extraVisit: extraVisitRefSchema.optional(),
    total: moneySchema.optional(),
  }),
});

export const accountDraftSchema = z.object({
  company: z.string().min(1),
  ruc: z.string().min(1),
  dv: z.string().min(1),
  legalRepresentative: z.string().min(1),
  billingEmail: z.string().email(),
  whatsapp: z.string().min(6),
  contacts: z.array(z.object({ name: z.string().min(1), role: z.string().optional(), phone: z.string().optional(), email: z.string().email().optional(), portalAccess: z.boolean() })).min(1),
  sites: z.array(z.object({ name: z.string().min(1), address: z.string().min(1), onsiteCoverage: z.boolean() })).min(1),
});

export const ContratoEnviado = defineEvent({
  type: "ventas.contrato.enviado",
  version: 1,
  description: "A contract (PDF + NDA annex) is ready for the digital signature; notificaciones sends the signing link.",
  payload: z.object({
    contractId: z.string().uuid(),
    number: z.string().min(1),
    leadId: z.string().uuid(),
    quoteId: z.string().uuid(),
    contact: contactSchema,
    company: z.string().min(1),
    pdfKey: z.string().min(1),
    link: publicLinkSchema,
  }),
});

export const FirmaOtpGenerado = defineEvent({
  type: "ventas.firma.otp_generado",
  version: 1,
  description: "A one-time code for the signature must be delivered to the signer by WhatsApp or email.",
  payload: z.object({
    contractId: z.string().uuid(),
    leadId: z.string().uuid(),
    channel: z.enum(["whatsapp", "email"]),
    to: z.string().min(1),
    code: z.string().regex(/^\d{6}$/),
    expiresAt: z.string().datetime({ offset: true }),
  }),
});

export const ContratoFirmado = defineEvent({
  type: "ventas.contrato.firmado",
  version: 1,
  description: "Electronic signature completed. clientes creates the account; notificaciones sends the signed-contract link (A1).",
  payload: z.object({
    contractId: z.string().uuid(),
    number: z.string().min(1),
    leadId: z.string().uuid(),
    quoteId: z.string().uuid(),
    account: accountDraftSchema,
    planCode: z.string().min(1),
    planName: z.string().min(1),
    users: z.number().int().positive(),
    visitsIncluded: z.number().int().nonnegative(),
    monthlyTotal: moneySchema,
    termMonths: z.literal(12),
    startAt: z.string().datetime({ offset: true }),
    promoCode: z.string().optional(),
    internet: z.object({ planCode: z.string().min(1), sites: z.array(z.string().min(1)).min(1) }).optional(),
    pdfKey: z.string().min(1),
    ndaKey: z.string().min(1),
    signature: z.object({
      method: z.enum(["otp_whatsapp", "otp_email"]),
      signerName: z.string().min(1),
      at: z.string().datetime({ offset: true }),
      ip: z.string().optional(),
      pdfSha256: z.string().regex(/^[0-9a-f]{64}$/),
      // A1, optional (v1 kept); the signer's ID number is deliberately not carried (data minimization, Ley 81)
      signerRole: z.string().min(1).max(80).optional(),
      authorityDeclared: z.boolean().optional(),
      remoteAccessAuthorized: z.boolean().optional(),
      phoneVerified: z.boolean().optional(),
      userAgent: z.string().min(1).max(300).optional(),
      signedPdfSha256: z.string().regex(/^[0-9a-f]{64}$/).optional(),
    }),
    // A1, optional (v1 kept)
    link: publicLinkSchema.optional(),
    templateVersion: z.string().min(1).max(40).optional(),
    priceTerms: priceTermsSchema.optional(),
  }),
});

export const PromocionConsumida = defineEvent({
  type: "ventas.promocion.consumida",
  version: 1,
  description: "A contract was signed with a promotion; catalogo moves the counter.",
  payload: z.object({
    promoCode: z.string().min(1),
    contractId: z.string().uuid(),
  }),
});

export const VisitaExtraRechazada = defineEvent({
  type: "ventas.visita_extra.rechazada",
  version: 1,
  description:
    "A1: the customer declined an extra-visit quote on the public page. mesa cancels the visit and the on-site due counts as deferred by the customer; nothing is billed.",
  payload: z.object({
    quoteId: z.string().uuid(),
    number: z.string().min(1),
    accountId: z.string().uuid(),
    ticketId: z.string().uuid(),
    visitId: z.string().uuid(),
    rejectedAt: z.string().datetime({ offset: true }),
    reason: z.string().min(1).max(500).optional(),
  }),
});

/** Plan A (Pablo 16-12): a quote or contract waiting for the customer for 3 or 7 days; notificaciones e-mails a reminder. */
export const RecordatorioVentas = defineEvent({
  type: "ventas.recordatorio.enviado",
  version: 1,
  description: "A sent quote or contract still waits for the customer (day 3 or 7): an e-mail reminder.",
  payload: z.object({
    kind: z.enum(["cotizacion", "contrato"]),
    id: z.string().uuid(),
    number: z.string().min(1),
    leadId: z.string().uuid(),
    day: z.number().int().positive(),
    contact: z.object({ name: z.string().min(1), email: z.string().email().optional() }),
    link: z.object({ url: z.string().url() }),
  }),
});

export const ventasEvents = {
  RecordatorioVentas,
  LeadCreado,
  LeadActualizado,
  VisitaSolicitada,
  VisitaCancelada,
  CotizacionEnviada,
  CotizacionAceptada,
  ContratoEnviado,
  FirmaOtpGenerado,
  ContratoFirmado,
  PromocionConsumida,
  VisitaExtraRechazada,
} as const;
