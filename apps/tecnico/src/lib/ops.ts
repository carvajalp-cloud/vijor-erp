import { z } from "zod";

import { EQUIPMENT_TYPES, PHOTO_MAX_BYTES, PHOTO_TYPES, RESOLUTION_CODES } from "./types";

export { PHOTO_MAX_BYTES, PHOTO_TYPES };

/**
 * Bodies of the PWA's own sync route handlers (CONTRACT §10.3, mirroring mesa's DTOs of §4.2). The client queue
 * (sync.ts, type-only import) builds exactly these; each handler parses with them before calling mesa. `z.object()`
 * strips unknown keys, so the `at`/`sentAt` every queued body carries never reach a mesa DTO that is `.strict()`
 * without them (visit notes, ticket ops, equipment).
 */
const uuid = z.string().uuid();
const iso = z.string().datetime({ offset: true });
const geo = z.object({
  lat: z.number().min(-90).max(90),
  lng: z.number().min(-180).max(180),
  accuracyM: z.number().nonnegative().optional(),
});

/** Route `[id]` check of CONTRACT §10.3. */
export const ID_PATTERN = /^[0-9a-f-]{36}$/;
export function isId(value: string): boolean {
  return ID_PATTERN.test(value);
}

export const checkinBody = z.object({ clientEventId: uuid, at: iso, sentAt: iso.optional(), geo: geo.optional() });
/** O4: the customer's signature on the service form (PNG data URL, ≤ 300 kB) or the "customer absent" mark. */
export const signatureBody = z.object({
  name: z.string().trim().min(2).max(120),
  idNumber: z.string().trim().max(30).optional(),
  image: z.string().max(400_000).regex(/^data:image\/png;base64,[A-Za-z0-9+/=]+$/),
});
export const checkoutBody = checkinBody.extend({
  summary: z.string().trim().max(2000).optional(),
  signature: signatureBody.optional(),
  customerAbsent: z.boolean().optional(),
  // Plan B: installation checklist codes
  checklist: z.array(z.string().min(1).max(20)).max(12).optional(),
});
export const noShowBody = z.object({ clientEventId: uuid, at: iso, sentAt: iso.optional(), note: z.string().trim().max(500).optional() });
export const visitNoteBody = z.object({ clientEventId: uuid, body: z.string().trim().min(1).max(2000) });

/** `POST /api/sync/visits/[id]/[op]` → mesa `POST /visits/:id/<op>`. */
export const visitOps = { checkin: checkinBody, depart: checkinBody, checkout: checkoutBody, "no-show": noShowBody, notes: visitNoteBody } as const;
export type VisitOpPath = keyof typeof visitOps;
export function isVisitOp(op: string): op is VisitOpPath {
  return Object.hasOwn(visitOps, op);
}

export const ticketStatusBody = z.object({ clientEventId: uuid, status: z.literal("en_proceso"), note: z.string().trim().max(2000).optional() });
export const ticketResolveBody = z.object({
  clientEventId: uuid,
  resolutionCode: z.enum(RESOLUTION_CODES),
  note: z.string().trim().max(2000).optional(),
  customerSummary: z.string().trim().min(1).max(1000).optional(),
});
export const ticketNoteBody = z.object({ clientEventId: uuid, body: z.string().trim().min(1).max(4000) });

/** `POST /api/sync/tickets/[id]/[op]` → mesa `/tickets/:id/status`, `/resolve`, `/events {kind: "nota"}`. */
export const ticketOps = { status: ticketStatusBody, resolve: ticketResolveBody, notes: ticketNoteBody } as const;
export type TicketOpPath = keyof typeof ticketOps;
export function isTicketOp(op: string): op is TicketOpPath {
  return Object.hasOwn(ticketOps, op);
}
/** mesa path and body of a parsed ticket op (the ledger op of a note is `ticket_event`). */
export function ticketUpstream(ticketId: string, op: TicketOpPath, body: Record<string, unknown>): { path: string; body: Record<string, unknown> } {
  if (op === "notes") return { path: `/tickets/${ticketId}/events`, body: { kind: "nota", ...body } };
  return { path: `/tickets/${ticketId}/${op}`, body };
}

const text = (max: number) => z.string().trim().min(1).max(max);

/** `POST /api/sync/accounts/[id]/equipment` → mesa `POST /accounts/:id/equipment`. */
export const equipmentCreateBody = z.object({
  clientEventId: uuid,
  type: z.enum(EQUIPMENT_TYPES),
  hostname: text(120),
  serial: text(120).optional(),
  os: text(200).optional(),
  siteId: uuid.optional(),
  note: z.string().trim().max(500).optional(),
  visitId: uuid.optional(),
});

/** `PATCH /api/sync/equipment/[id]` → mesa `PATCH /equipment/:id` (at least one field besides the clientEventId). */
export const equipmentPatchBody = z
  .object({
    clientEventId: uuid,
    type: z.enum(EQUIPMENT_TYPES).optional(),
    hostname: text(120).optional(),
    serial: text(120).nullable().optional(),
    os: text(200).nullable().optional(),
    siteId: uuid.nullable().optional(),
    note: z.string().trim().max(500).nullable().optional(),
    status: z.enum(["activo", "retirado", "desconocido"]).optional(),
  })
  .refine((b) => Object.keys(b).some((k) => k !== "clientEventId"), { message: "nada que cambiar" });

/** `POST /api/sync/visits/[id]/photos?clientEventId&at` → mesa `POST /visits/:id/photos?clientEventId&at` (raw body). */
export const photoQuery = z.object({ clientEventId: uuid, at: iso.optional() });

export type CheckinBody = z.input<typeof checkinBody>;
export type CheckoutBody = z.input<typeof checkoutBody>;
export type NoShowBody = z.input<typeof noShowBody>;
export type VisitNoteBody = z.input<typeof visitNoteBody>;
export type TicketStatusBody = z.input<typeof ticketStatusBody>;
export type TicketResolveBody = z.input<typeof ticketResolveBody>;
export type TicketNoteBody = z.input<typeof ticketNoteBody>;
export type EquipmentCreateBody = z.input<typeof equipmentCreateBody>;
export type EquipmentPatchBody = z.input<typeof equipmentPatchBody>;
