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

/** A free pre-sale slot as the public site may offer it. */
export const agendaSlotSchema = z.object({
  startAt: z.string().datetime({ offset: true }),
  durationMin: z.number().int().positive(),
  technicianId: z.string().uuid(),
});

export const AgendaCupos = defineEvent({
  type: "mesa.agenda.cupos",
  version: 1,
  description:
    "Snapshot of the free pre-sale visit slots for the booking horizon. Published after every change and periodically; ventas keeps it as its SLOT_RM read model.",
  payload: z.object({
    kind: z.literal("preventa"),
    from: z.string().datetime({ offset: true }),
    to: z.string().datetime({ offset: true }),
    generatedAt: z.string().datetime({ offset: true }),
    slots: z.array(agendaSlotSchema),
  }),
});

export const mesaEvents = { VisitaConfirmada, VisitaRechazada, AgendaCupos } as const;
