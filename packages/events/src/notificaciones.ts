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

export const notificacionesEvents = {
  MensajeEnviado,
  MensajeFallido,
  WhatsappRecibido,
  // Phase 5 (3 → 4)
  NotificacionesConsultaRegistrada,
} as const;
