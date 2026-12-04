import { z } from "zod";

import { customerDataAccessSchema } from "./common.js";
import { defineEvent } from "./envelope.js";

export const channelSchema = z.enum(["whatsapp", "email"]);

export const correlationRefsSchema = z.object({
  ticketId: z.string().uuid().optional(),
  leadId: z.string().uuid().optional(),
  accountId: z.string().uuid().optional(),
  invoiceId: z.string().uuid().optional(),
  visitId: z.string().uuid().optional(),
  quoteId: z.string().uuid().optional(),
  contractId: z.string().uuid().optional(),
  // Phase 4 (§17 H6), optional: billing messages keep their document refs through NotifyService.queue's parse
  creditNoteId: z.string().uuid().optional(),
  setupId: z.string().uuid().optional(),
  paymentId: z.string().uuid().optional(),
  suspensionId: z.string().uuid().optional(),
  // Phase 5: reportes matches the monthly report's delivery by it
  reportId: z.string().uuid().optional(),
  // Phase 6: mercadeo matches the outcome of a marketing message by it
  sendId: z.string().uuid().optional(),
});

export const MensajeEnviado = defineEvent({
  type: "notificaciones.mensaje.enviado",
  version: 1,
  description: "The provider accepted an outbound message.",
  payload: z.object({
    messageId: z.string().uuid(),
    channel: channelSchema,
    to: z.string().min(1),
    templateCode: z.string().min(1).optional(),
    correlation: correlationRefsSchema,
  }),
});

export const MensajeFallido = defineEvent({
  type: "notificaciones.mensaje.fallido",
  version: 1,
  description: "The provider rejected an outbound message after retries.",
  payload: z.object({
    messageId: z.string().uuid(),
    channel: channelSchema,
    to: z.string().min(1),
    error: z.string().min(1),
    correlation: correlationRefsSchema,
  }),
});

export const WhatsappRecibido = defineEvent({
  type: "notificaciones.whatsapp.recibido",
  version: 1,
  description: "An inbound WhatsApp message (webhook, idempotent by Meta id). Known customer → mesa ticket; known lead → timeline; unknown → ventas lead.",
  payload: z.object({
    messageId: z.string().min(1),
    conversationId: z.string().uuid(),
    from: z.string().min(6),
    profileName: z.string().optional(),
    text: z.string().max(4000).optional(),
    mediaType: z.string().optional(),
    receivedAt: z.string().datetime({ offset: true }),
    matchedAccountId: z.string().uuid().optional(),
    matchedLeadId: z.string().uuid().optional(),
  }),
});

export const NotificacionesConsultaRegistrada = defineEvent({
  type: "notificaciones.consulta.registrada",
  version: 1,
  description: "Phase 5: staff read the account's WhatsApp/e-mail messages (GET /messages?accountId=, throttled); reportes stores it in the access log.",
  payload: customerDataAccessSchema,
});

export const PreferenciaCambiada = defineEvent({
  type: "notificaciones.preferencia.cambiada",
  version: 1,
  description:
    "Phase 6 (D24): an inbound WhatsApp whose whole text is BAJA or STOP. The number is suppressed for mercadeo messages. From a customer account's number the message is also published as whatsapp.recibido (forwardedToSupport true: mesa opens or updates the ticket); from a lead or unknown number a confirmation is sent and no whatsapp.recibido is published (no ticket, no lead).",
  payload: z.object({
    messageId: z.string().min(1),
    channel: z.literal("whatsapp"),
    address: z.string().min(6),
    keyword: z.enum(["baja", "stop"]),
    optOut: z.literal(true),
    /** true when the number matched a customer account and whatsapp.recibido was also emitted (B1). */
    forwardedToSupport: z.boolean(),
    receivedAt: z.string().datetime({ offset: true }),
    matchedAccountId: z.string().uuid().optional(),
    matchedLeadId: z.string().uuid().optional(),
  }),
});

export const CorreoRecibido = defineEvent({
  type: "notificaciones.correo.recibido",
  version: 1,
  description:
    "An inbound e-mail of the Microsoft 365 mailbox (read by notificaciones, idempotent by Internet message id; own, automatic and list mail excluded). Known open lead → timeline; unknown sender → ventas lead.",
  payload: z.object({
    messageId: z.string().min(1),
    from: z.string().min(3).max(320),
    fromName: z.string().max(200).optional(),
    subject: z.string().max(500).optional(),
    text: z.string().max(4000).optional(),
    receivedAt: z.string().datetime({ offset: true }),
    matchedAccountId: z.string().uuid().optional(),
    matchedLeadId: z.string().uuid().optional(),
  }),
});

export const notificacionesEvents = {
  MensajeEnviado,
  MensajeFallido,
  WhatsappRecibido,
  // Phase 5 (3 → 4)
  NotificacionesConsultaRegistrada,
  // Phase 6 (4 → 5)
  PreferenciaCambiada,
  // inbound e-mail (info@)
  CorreoRecibido,
} as const;
