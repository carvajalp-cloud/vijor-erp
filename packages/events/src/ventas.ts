import { z } from "zod";

import { defineEvent, moneySchema } from "./envelope.js";

export const leadSourceSchema = z.enum(["web", "whatsapp", "email", "manual"]);
export const leadNeedSchema = z.enum(["internet", "soporte", "combo", "otros"]);
export const leadStageSchema = z.enum(["nuevo", "visita", "cotizado", "contrato", "ganado", "perdido"]);

export const contactSchema = z.object({
  name: z.string().min(1),
  phone: z.string().min(6).optional(),
  email: z.string().email().optional(),
});

export const attributionSchema = z.object({
  source: z.string().optional(),
  medium: z.string().optional(),
  campaign: z.string().optional(),
  content: z.string().optional(),
  term: z.string().optional(),
  referrer: z.string().optional(),
  landingPath: z.string().optional(),
});

export const LeadCreado = defineEvent({
  type: "ventas.lead.creado",
  version: 1,
  description: "A lead was stored (site form, WhatsApp, email or manual).",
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

export const CotizacionEnviada = defineEvent({
  type: "ventas.cotizacion.enviada",
  version: 1,
  description: "A quote was sent to the lead (PDF stored; notificaciones delivers the link).",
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
  }),
});

export const CotizacionAceptada = defineEvent({
  type: "ventas.cotizacion.aceptada",
  version: 1,
  description: "The customer accepted the quote on the public page and provided the legal data; a contract follows automatically.",
  payload: z.object({
    quoteId: z.string().uuid(),
    leadId: z.string().uuid(),
    acceptedAt: z.string().datetime({ offset: true }),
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
  description: "Digital signature completed. clientes creates the account; notificaciones sends the welcome message.",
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
    }),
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

export const ventasEvents = {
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
} as const;
