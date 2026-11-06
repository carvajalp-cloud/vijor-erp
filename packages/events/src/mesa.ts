import { z } from "zod";

import { defineEvent } from "./envelope.js";

export const VisitaConfirmada = defineEvent({
  type: "mesa.visita.confirmada",
  version: 1,
  description: "A technician slot was reserved for a visit (pre-sale or support).",
  payload: z.object({
    visitId: z.string().uuid(),
    visitRequestId: z.string().uuid().optional(),
    ticketId: z.string().uuid().optional(),
    accountId: z.string().uuid().optional(),
    leadId: z.string().uuid().optional(),
    at: z.string().datetime({ offset: true }),
    durationMin: z.number().int().positive(),
    technicianId: z.string().uuid(),
    technicianName: z.string().min(1),
    address: z.string().min(1),
  }),
});

export const VisitaRechazada = defineEvent({
  type: "mesa.visita.rechazada",
  version: 1,
  description: "No slot could be reserved; the requester must offer another date.",
  payload: z.object({
    visitRequestId: z.string().uuid(),
    reason: z.enum(["sin_cupo", "fuera_de_cobertura", "cancelada"]),
    nextAvailableAt: z.string().datetime({ offset: true }).optional(),
  }),
});

export const mesaEvents = { VisitaConfirmada, VisitaRechazada } as const;
