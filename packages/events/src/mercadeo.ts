/**
 * Phase 6 (CONTRACT §3.3): marketing events produced by services/mercadeo. notificaciones is the only sender
 * (modes simulated outside prod); mercadeo never talks to a provider.
 */
import { z } from "zod";

import { defineEvent } from "./envelope.js";
import { channelSchema } from "./notificaciones.js"; // notificaciones.ts never imports mercadeo.ts

const uuid = z.string().uuid();
const dt = z.string().datetime({ offset: true });

/** D16: seguimiento = follow-up of the person's own enquiry; promocional = campaign, opt-in required. */
export const marketingPurposeSchema = z.enum(["seguimiento", "promocional"]);
export const consentStatusSchema = z.enum(["aceptado", "baja"]);
export const consentSourceSchema = z.enum(["staff", "whatsapp_palabra", "enlace_correo"]);

export const MensajeSolicitado = defineEvent({
  type: "mercadeo.mensaje.solicitado",
  version: 1,
  description:
    "A sequence step or campaign message, already rendered, must be sent. notificaciones checks the suppression list, sends it (template message when waTemplate is set and WhatsApp is real) and answers with mensaje.enviado|fallido carrying correlation.sendId.",
  payload: z.object({
    sendId: uuid,
    purpose: marketingPurposeSchema,
    channel: channelSchema,
    /** WhatsApp: digits (E.164 without +); e-mail: lower case. */
    to: z.string().min(3).max(200),
    subject: z.string().min(1).max(200).optional(),
    body: z.string().min(1).max(10000),
    waTemplate: z
      .object({
        name: z.string().regex(/^[a-z0-9_]{1,512}$/),
        language: z.string().min(2).max(10),
        params: z.array(z.string().max(1024)).max(10),
      })
      .optional(),
    /** E-mail only: the preferences page (footer link and List-Unsubscribe header). */
    unsubscribeUrl: z.string().url().optional(),
    campaignId: uuid.optional(),
    sequenceCode: z.string().min(1).max(60).optional(),
    correlation: z.object({ leadId: uuid.optional(), accountId: uuid.optional() }),
  }),
});

export const ConsentimientoCambiado = defineEvent({
  type: "mercadeo.consentimiento.cambiado",
  version: 1,
  description: "An address opted in (staff, with evidence) or out (e-mail link or staff). notificaciones keeps its suppression list for mercadeo messages only.",
  payload: z.object({
    contactPointId: uuid,
    channel: channelSchema,
    address: z.string().min(3).max(200),
    status: consentStatusSchema,
    source: consentSourceSchema,
    at: dt,
  }),
});

export const mercadeoEvents = { MensajeSolicitado, ConsentimientoCambiado } as const;

export type MarketingPurpose = z.infer<typeof marketingPurposeSchema>;
export type ConsentStatus = z.infer<typeof consentStatusSchema>;
export type ConsentSource = z.infer<typeof consentSourceSchema>;
