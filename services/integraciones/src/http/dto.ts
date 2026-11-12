import { periodSchema } from "@vijor/events";
import { z } from "zod";

import { DELIVERY_STATUSES } from "../infrastructure/db/schema.js";

/** CONTRACT §4.1 / §4.2 DTOs. */
const uuid = z.string().uuid();
const iso = z.string().datetime({ offset: true });
/** Action POSTs whose body may be absent. */
const orEmpty = <T extends z.ZodTypeAny>(s: T) => z.preprocess((v) => (v === undefined || v === null || v === "" ? {} : v), s);

export const idParam = uuid;
export const externalIdParam = z.string().trim().min(1).max(120);

export const deliveriesQuery = z
  .object({
    status: z.enum(DELIVERY_STATUSES).optional(),
    event: z.string().trim().min(1).max(80).optional(),
    limit: z.coerce.number().int().min(1).max(200).default(50),
  })
  .strict();
export type DeliveriesQuery = z.infer<typeof deliveriesQuery>;

export const customersQuery = z
  .object({
    status: z.enum(["pendiente", "enviado", "error"]).optional(),
    limit: z.coerce.number().int().min(1).max(500).default(100),
  })
  .strict();
export type CustomersQuery = z.infer<typeof customersQuery>;

const deliveryId = z.string().trim().min(1).max(120).optional();

/** Raw passthrough: any type and data, optionally an old signature (`ageSec`) or another version. */
export const devWebhookBody = z
  .object({
    type: z.string().trim().min(1).max(80),
    data: z.unknown(),
    deliveryId,
    version: z.number().int().min(1).max(99).default(1),
    /** sign with `t = now − ageSec` (e.g. 400 proves the 300-s tolerance) */
    ageSec: z.number().int().min(-86_400).max(86_400).default(0),
  })
  .strict();
export type DevWebhookBody = z.infer<typeof devWebhookBody>;

export const devBadSignatureBody = z.object({ type: z.string().trim().min(1).max(80), data: z.unknown() }).strict();
export type DevBadSignatureBody = z.infer<typeof devBadSignatureBody>;

export const devTicketBody = z
  .object({
    accountId: uuid,
    siteId: uuid.optional(),
    kind: z.string().trim().min(1).max(60),
    severity: z.enum(["critical", "high", "warning", "info"]),
    title: z.string().trim().min(1).max(200),
    detail: z.string().max(4000).optional(),
    startedAt: iso.optional(),
    /** default `sim-<uuid>`; reuse one to prove "same NetOps id, new delivery → nothing new" */
    externalId: z.string().trim().min(1).max(120).optional(),
    deliveryId,
  })
  .strict();
export type DevTicketBody = z.infer<typeof devTicketBody>;

export const devTicketUpdateBody = z
  .object({ note: z.string().trim().min(1).max(2000), status: z.enum(["open", "acknowledged", "resolved"]).optional(), deliveryId })
  .strict();
export type DevTicketUpdateBody = z.infer<typeof devTicketUpdateBody>;

export const devTicketResolveBody = orEmpty(
  z.object({ durationMin: z.number().int().min(0).max(525_600).optional(), cause: z.string().max(2000).optional(), deliveryId }).strict(),
);
export type DevTicketResolveBody = z.infer<typeof devTicketResolveBody>;

const count = z.number().int().min(0).max(100_000);
export const devUsageBody = z
  .object({
    accountId: uuid,
    period: periodSchema,
    devicesCounted: count,
    usersCounted: count.optional(),
    servers: count.optional(),
    detailUrl: z.string().url().max(2000).optional(),
    deliveryId,
  })
  .strict();
export type DevUsageBody = z.infer<typeof devUsageBody>;

export const devAccessBody = z
  .object({
    accountId: uuid,
    technician: z.string().trim().min(1).max(120),
    technicianName: z.string().trim().min(1).max(120).optional(),
    device: z.string().trim().min(1).max(120),
    action: z.string().trim().min(1).max(60),
    /** NetOps audit id; absent → the access id falls back to the delivery id */
    id: z.string().trim().min(1).max(120).optional(),
    at: iso.optional(),
    deliveryId,
  })
  .strict();
export type DevAccessBody = z.infer<typeof devAccessBody>;

export const devClaimBody = z
  .object({
    accountId: uuid,
    siteId: uuid,
    claimNumber: z.string().trim().min(1).max(80),
    creditRequested: z.boolean(),
    ticketExternalId: z.string().trim().min(1).max(120).optional(),
    deliveryId,
  })
  .strict();
export type DevClaimBody = z.infer<typeof devClaimBody>;

export const devControlsBody = z
  .object({
    controls: z.array(z.object({ key: z.string().trim().min(1).max(60), active: z.boolean(), real: z.boolean().optional() }).strict()).max(50),
    unmonitoredSiteIds: z.array(uuid).max(5000).optional(),
    deliveryId,
  })
  .strict();
export type DevControlsBody = z.infer<typeof devControlsBody>;

export const devReportBody = z
  .object({ accountId: uuid, period: periodSchema, url: z.string().url().max(2000).optional(), deliveryId })
  .strict();
export type DevReportBody = z.infer<typeof devReportBody>;

export const devOutboxQuery = z
  .object({
    subject: z.string().min(1).max(120).optional(),
    limit: z.coerce.number().int().min(1).max(200).default(50),
  })
  .strict();
export type DevOutboxQuery = z.infer<typeof devOutboxQuery>;
