import { z } from "zod";

import { defineEvent } from "./envelope.js";

export const channelSchema = z.enum(["whatsapp", "email"]);

export const correlationRefsSchema = z.object({
  ticketId: z.string().uuid().optional(),
  leadId: z.string().uuid().optional(),
  invoiceId: z.string().uuid().optional(),
  visitId: z.string().uuid().optional(),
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

export const notificacionesEvents = { MensajeEnviado, MensajeFallido } as const;
