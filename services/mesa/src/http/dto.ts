import {
  equipmentStatusSchema,
  equipmentTypeSchema,
  geoSchema,
  periodSchema,
  ticketChannelSchema,
  ticketKindSchema,
  ticketPrioritySchema,
  ticketStatusSchema,
} from "@vijor/events";
import { z } from "zod";


import { calendarConfigSchema } from "../domain/agenda.js";
import { PORTAL_TICKET_FILTERS } from "../domain/portal.js";
import { STAFF_RESOLUTION_CODES } from "../domain/ticket.js";
import { INSTALL_CHECK_CODES } from "../domain/visit.js";

export const rangeQuery = z
  .object({
    from: z.coerce.date().optional(),
    to: z.coerce.date().optional(),
  })
  .strict();

export const blockBody = z
  .object({
    from: z.coerce.date(),
    to: z.coerce.date(),
    note: z.string().trim().max(200).optional(),
  })
  .strict()
  .refine((b) => b.to > b.from, { message: "to must be after from", path: ["to"] });
export type BlockBody = z.infer<typeof blockBody>;

export const unblockBody = z.object({ ids: z.array(z.string().uuid()).min(1).max(200) }).strict();

export const calendarBody = calendarConfigSchema.strict();

// ── Phase 3 (CONTRACT §4.2) ─────────────────────────────────────────────────

const uuid = z.string().uuid();
const flag = z.enum(["true", "false"]).transform((v) => v === "true");
const csvOf = (values: readonly string[]) =>
  z.string().refine((s) => s.split(",").every((v) => values.includes(v)), { message: `lista separada por comas de ${values.join("|")}` });
const nonEmpty = (b: object) => Object.keys(b).length > 0;
const deviceOp = { clientEventId: uuid, at: z.coerce.date(), sentAt: z.coerce.date().optional() };
const geoBody = geoSchema.strict();

export const uuidParam = uuid;
/** A body whose fields are all optional may arrive empty (no JSON at all): validate it as `{}`. */
export const orEmpty = <T extends z.ZodTypeAny>(s: T) => z.preprocess((v) => (v === undefined || v === null || v === "" ? {} : v), s);

export const ticketListQuery = z
  .object({
    status: csvOf(ticketStatusSchema.options).optional(),
    open: flag.optional(),
    priority: ticketPrioritySchema.optional(),
    channel: ticketChannelSchema.optional(),
    kind: ticketKindSchema.optional(),
    assigneeId: z.union([uuid, z.literal("none")]).optional(),
    accountId: uuid.optional(),
    externalRef: z.string().min(3).max(200).optional(),
    q: z.string().trim().min(1).max(80).optional(),
    limit: z.coerce.number().int().min(1).max(200).default(100),
  })
  .strict();
export type TicketListQuery = z.infer<typeof ticketListQuery>;

export const createTicketBody = z
  .object({
    accountId: uuid.optional(),
    leadId: uuid.optional(),
    siteId: uuid.optional(),
    channel: z.enum(["manual", "email", "portal"]).default("manual"),
    subject: z.string().trim().min(3).max(200),
    description: z.string().trim().max(4000).optional(),
    kind: z.enum(["incidente", "solicitud", "mantenimiento"]).optional(),
    priority: ticketPrioritySchema.optional(),
    requester: z
      .object({
        name: z.string().trim().min(1).max(120).optional(),
        phone: z.string().trim().min(6).max(30).optional(),
        email: z.string().trim().email().optional(),
      })
      .strict()
      .optional(),
    assigneeId: uuid.optional(),
    notifyCustomer: z.boolean().default(false),
  })
  .strict();
export type CreateTicketBody = z.infer<typeof createTicketBody>;

export const patchTicketBody = z
  .object({
    kind: ticketKindSchema.optional(),
    priority: ticketPrioritySchema.optional(),
    subject: z.string().trim().min(3).max(200).optional(),
    siteId: uuid.nullable().optional(),
    /** admin/coordinador only (shared phone numbers, trap #39); others → 403 forbidden_field. */
    accountId: uuid.optional(),
  })
  .strict()
  .refine(nonEmpty, { message: "nada que cambiar" });
export type PatchTicketBody = z.infer<typeof patchTicketBody>;

export const assignBody = z.object({ assigneeId: uuid.nullable() }).strict();
export type AssignBody = z.infer<typeof assignBody>;

export const statusBody = z
  .object({
    status: z.enum(["asignado", "en_proceso", "esperando_cliente"]),
    note: z.string().trim().max(2000).optional(),
    clientEventId: uuid.optional(),
  })
  .strict();
export type StatusBody = z.infer<typeof statusBody>;

export const ticketEventBody = z
  .object({ kind: z.enum(["mensaje", "nota"]), body: z.string().trim().min(1).max(4000), clientEventId: uuid.optional() })
  .strict();
export type TicketEventBody = z.infer<typeof ticketEventBody>;

export const resolveBody = z
  .object({
    // Phase 5 (§19 minor 4): staff never pick `aplicado_automatico` (system-only, Microsoft 365 changes)
    resolutionCode: z.enum(STAFF_RESOLUTION_CODES),
    note: z.string().trim().max(2000).optional(),
    customerSummary: z.string().trim().min(1).max(1000).optional(),
    clientEventId: uuid.optional(),
    /** One number for sales and support: "Es de ventas" resolves without telling the customer. */
    silent: z.boolean().optional(),
  })
  .strict();
export type ResolveBody = z.infer<typeof resolveBody>;

export const noteOnlyBody = z.object({ note: z.string().trim().max(2000).optional() }).strict();
export type NoteOnlyBody = z.infer<typeof noteOnlyBody>;

export const scheduleVisitBody = z
  .object({
    siteId: uuid.optional(),
    address: z.string().trim().min(5).max(300).optional(),
    wantedAt: z.coerce.date().optional(),
    customerRequested: z.boolean().default(false),
    note: z.string().trim().max(500).optional(),
    /** O4: "instalacion" = new service, outside the included-visit quota and without an active contract yet. */
    kind: z.enum(["soporte", "instalacion"]).optional(),
  })
  .strict()
  .refine((b) => b.siteId !== undefined || b.address !== undefined, { message: "siteId o address", path: ["siteId"] });
export type ScheduleVisitBody = z.infer<typeof scheduleVisitBody>;

export const visitsQuery = rangeQuery.extend({
  technicianId: uuid.optional(),
  accountId: uuid.optional(),
  ticketId: uuid.optional(),
  status: csvOf(["confirmada", "en_camino", "en_sitio", "hecha", "no_show", "cancelada"]).optional(),
});
export type VisitsQuery = z.infer<typeof visitsQuery>;

export const meQuery = z.object({ technicianId: uuid.optional() }).strict();
export type MeQuery = z.infer<typeof meQuery>;
export const meVisitsQuery = z
  .object({ from: z.coerce.date().optional(), to: z.coerce.date().optional(), technicianId: uuid.optional() })
  .strict();
export type MeVisitsQuery = z.infer<typeof meVisitsQuery>;

export const checkinBody = z.object({ ...deviceOp, geo: geoBody.optional() }).strict();
export type CheckinBody = z.infer<typeof checkinBody>;
/** O4: the customer's signature on the service form (PNG data URL from the técnico app, ≤ 300 kB). */
export const signatureBody = z
  .object({
    name: z.string().trim().min(2).max(120),
    idNumber: z.string().trim().max(30).optional(),
    image: z.string().max(400_000).regex(/^data:image\/png;base64,[A-Za-z0-9+/=]+$/),
  })
  .strict();
export const checkoutBody = z
  .object({
    ...deviceOp,
    geo: geoBody.optional(),
    summary: z.string().trim().max(2000).optional(),
    signature: signatureBody.optional(),
    customerAbsent: z.boolean().optional(),
    // Plan B: installation checklist (codes of INSTALL_CHECKS)
    checklist: z.array(z.enum(INSTALL_CHECK_CODES)).max(12).optional(),
  })
  .strict();
export type CheckoutBody = z.infer<typeof checkoutBody>;
export const noShowBody = z.object({ ...deviceOp, note: z.string().trim().max(500).optional() }).strict();
export type NoShowBody = z.infer<typeof noShowBody>;
export const visitNoteBody = z.object({ clientEventId: uuid, body: z.string().trim().min(1).max(2000) }).strict();
export type VisitNoteBody = z.infer<typeof visitNoteBody>;
export const photoQuery = z.object({ clientEventId: uuid, at: z.coerce.date().optional() }).strict();
export type PhotoQuery = z.infer<typeof photoQuery>;
export const cancelVisitBody = z.object({ reason: z.string().trim().max(500).optional() }).strict();
export type CancelVisitBody = z.infer<typeof cancelVisitBody>;

export const equipmentBody = z
  .object({
    clientEventId: uuid.optional(),
    type: equipmentTypeSchema,
    hostname: z.string().trim().min(1).max(120),
    serial: z.string().trim().min(1).max(120).optional(),
    os: z.string().trim().min(1).max(200).optional(),
    siteId: uuid.optional(),
    note: z.string().trim().max(500).optional(),
    visitId: uuid.optional(),
  })
  .strict();
export type EquipmentBody = z.infer<typeof equipmentBody>;
export const equipmentPatchBody = z
  .object({
    clientEventId: uuid.optional(),
    type: equipmentTypeSchema.optional(),
    hostname: z.string().trim().min(1).max(120).optional(),
    serial: z.string().trim().min(1).max(120).nullable().optional(),
    os: z.string().trim().min(1).max(200).nullable().optional(),
    siteId: uuid.nullable().optional(),
    note: z.string().trim().max(500).nullable().optional(),
    status: equipmentStatusSchema.optional(),
  })
  .strict()
  .refine(nonEmpty, { message: "nada que cambiar" });
export type EquipmentPatchBody = z.infer<typeof equipmentPatchBody>;
export const equipmentQuery = z
  .object({
    accountId: uuid.optional(),
    q: z.string().trim().max(80).optional(),
    source: z.enum(["manual", "rmm"]).optional(),
    status: equipmentStatusSchema.optional(),
    limit: z.coerce.number().int().min(1).max(500).default(200),
  })
  .strict();
export type EquipmentQuery = z.infer<typeof equipmentQuery>;
/** `GET /accounts/:id/equipment?status`. */
export const accountEquipmentQuery = z.object({ status: equipmentStatusSchema.optional() }).strict();
export type AccountEquipmentQuery = z.infer<typeof accountEquipmentQuery>;

export const technicianBody = z.object({ name: z.string().trim().min(2).max(120), email: z.string().trim().toLowerCase().email().optional() }).strict();
export type TechnicianBody = z.infer<typeof technicianBody>;
export const technicianPutBody = z
  .object({
    name: z.string().trim().min(2).max(120).optional(),
    email: z.string().trim().toLowerCase().email().nullable().optional(),
    active: z.boolean().optional(),
  })
  .strict()
  .refine(nonEmpty, { message: "nada que cambiar" });
export type TechnicianPutBody = z.infer<typeof technicianPutBody>;
export const holidayBody = z.object({ day: z.string().regex(/^\d{4}-\d{2}-\d{2}$/), name: z.string().trim().min(2).max(120) }).strict();
export type HolidayBody = z.infer<typeof holidayBody>;
export const holidayDayParam = z.string().regex(/^\d{4}-\d{2}-\d{2}$/);
export const quotaQuery = z.object({ period: periodSchema.optional() }).strict();
export type QuotaQuery = z.infer<typeof quotaQuery>;
export const preventiveBody = z.object({ period: periodSchema.optional(), accountId: uuid.optional() }).strict();
export type PreventiveBody = z.infer<typeof preventiveBody>;
/** `at` is honoured only in dev/test (evaluation as of that instant, simulated). */
export const jobAtBody = z.object({ at: z.coerce.date().optional() }).strict();
export type JobAtBody = z.infer<typeof jobAtBody>;
export const devEvaluateBody = z.object({ at: z.coerce.date() }).strict();
export type DevEvaluateBody = z.infer<typeof devEvaluateBody>;
export const devWatchBody = z.object({ at: z.coerce.date().optional() }).strict();
export type DevWatchBody = z.infer<typeof devWatchBody>;
export const devSeedVisitBody = z
  .object({
    technicianEmail: z.string().email().optional(),
    accountId: uuid.optional(),
    address: z.string().trim().min(5).max(300),
    durationMin: z.number().int().positive().max(480).default(120),
  })
  .strict();
export type DevSeedVisitBody = z.infer<typeof devSeedVisitBody>;
// ── A1 (§5.2.6, §5.4, §5.5) ─────────────────────────────────────────────────

const dataCategories = z.array(z.string().trim().min(1).max(60)).max(20);
export const confirmSecurityBody = z
  .object({
    knownAt: z.coerce.date().optional(),
    detectedBy: z.enum(["cliente", "personal", "pista", "monitoreo"]),
    summary: z.string().trim().min(1).max(2000).optional(),
    measures: z.string().trim().min(1).max(2000).optional(),
    personalData: z.enum(["si", "no", "por_determinar"]).default("por_determinar"),
    dataCategories: dataCategories.optional(),
    affectedEstimate: z.number().int().nonnegative().optional(),
  })
  .strict();
export type ConfirmSecurityBody = z.infer<typeof confirmSecurityBody>;
export const updateSecurityBody = z
  .object({
    summary: z.string().trim().min(1).max(2000).optional(),
    measures: z.string().trim().min(1).max(2000).optional(),
    personalData: z.enum(["si", "no", "por_determinar"]).optional(),
    dataCategories: dataCategories.optional(),
    affectedEstimate: z.number().int().nonnegative().nullable().optional(),
  })
  .strict()
  .refine((b) => Object.keys(b).length > 0, { message: "nothing to update", path: ["summary"] });
export type UpdateSecurityBody = z.infer<typeof updateSecurityBody>;
export const closeSecurityBody = z
  .object({
    reason: z.enum(["notificado_por_cliente", "no_aplica"]),
    customerReportedAt: z.coerce.date().optional(),
    note: z.string().trim().min(3).max(2000),
  })
  .strict();
export type CloseSecurityBody = z.infer<typeof closeSecurityBody>;
export const devSecurityEvaluateBody = z.object({ at: z.coerce.date() }).strict();
export type DevSecurityEvaluateBody = z.infer<typeof devSecurityEvaluateBody>;

export const republishExtraVisitsBody = z.object({ visitId: uuid.optional(), period: periodSchema.optional() }).strict();
export type RepublishExtraVisitsBody = z.infer<typeof republishExtraVisitsBody>;
export const devExtraQuoteExpireBody = z.object({ at: z.coerce.date().optional() }).strict();
export type DevExtraQuoteExpireBody = z.infer<typeof devExtraQuoteExpireBody>;

export const kpiQuery = z
  .object({ period: periodSchema.optional(), includeSimulated: flag.optional(), includeTest: flag.optional() })
  .strict();
export type KpiQuery = z.infer<typeof kpiQuery>;
export const slaBreachesQuery = z
  .object({ accountId: uuid.optional(), from: z.coerce.date().optional(), to: z.coerce.date().optional(), includeSimulated: flag.optional() })
  .strict();
export type SlaBreachesQuery = z.infer<typeof slaBreachesQuery>;

// ── Phase 5: customer portal (§5.2) ─────────────────────────────────────────

export const portalTicketsQuery = z
  .object({
    estado: z.enum(PORTAL_TICKET_FILTERS).default("todos"),
    limit: z.coerce.number().int().min(1).max(100).default(100),
  })
  .strict();
export type PortalTicketsQuery = z.infer<typeof portalTicketsQuery>;

export const portalTicketBody = z
  .object({
    clientRequestId: uuid,
    subject: z.string().trim().min(3).max(200),
    description: z.string().trim().max(4000).optional(),
    siteId: uuid.optional(),
  })
  .strict();
export type PortalTicketBody = z.infer<typeof portalTicketBody>;

export const portalMessageBody = z.object({ clientRequestId: uuid, body: z.string().trim().min(1).max(4000) }).strict();
export type PortalMessageBody = z.infer<typeof portalMessageBody>;

export const devOutboxQuery = z
  .object({ subject: z.string().min(3).max(120).optional(), limit: z.coerce.number().int().min(1).max(200).default(50) })
  .strict();
export type DevOutboxQuery = z.infer<typeof devOutboxQuery>;
