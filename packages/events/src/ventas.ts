import { z } from "zod";

import { defineEvent } from "./envelope.js";

export const leadSourceSchema = z.enum(["web", "whatsapp", "email", "manual"]);
export const leadNeedSchema = z.enum(["internet", "soporte", "combo", "otros"]);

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

export const ventasEvents = { LeadCreado, VisitaSolicitada, VisitaCancelada } as const;
