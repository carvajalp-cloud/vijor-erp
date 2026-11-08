import { z } from "zod";

/**
 * Zod schemas of the services' portal answers (CONTRACT §5.1–§5.5) and of the bodies the browser sends to the portal's
 * route handlers. Answers are parsed with plain `z.object` (unknown fields are dropped, never forwarded to the page);
 * a shape that does not match is an upstream error (502), never rendered half-way.
 */
const iso = z.string().min(1);
const isoOrNull = iso.nullable();
export const moneySchema = z.object({ amount: z.string(), currency: z.string() });

// ── clientes ─────────────────────────────────────────────────────────────────
export const meSchema = z.object({
  accountId: z.string().uuid(),
  company: z.string(),
  ruc: z.string().nullable().optional(),
  dv: z.string().nullable().optional(),
  status: z.string(),
  whatsapp: z.string().nullable().optional(),
  billingEmail: z.string().nullable().optional(),
  sites: z.array(z.object({ siteId: z.string().uuid(), name: z.string(), address: z.string().nullable().optional() })),
  contracts: z.array(
    z.object({ number: z.string(), kind: z.string(), planName: z.string(), users: z.number(), visitsIncluded: z.number(), startAt: z.string(), endAt: z.string(), status: z.string() }),
  ),
  m365: z.object({ linked: z.boolean(), portalChangesEnabled: z.boolean() }),
});
export type PortalMe = z.infer<typeof meSchema>;

export const m365UserSchema = z.object({
  id: z.string().uuid(),
  userPrincipalName: z.string(),
  displayName: z.string(),
  enabled: z.boolean(),
  licensed: z.boolean(),
  protected: z.boolean(),
  source: z.string(),
  createdAt: z.string(),
});
export type M365User = z.infer<typeof m365UserSchema>;

export const m365ChangeSchema = z.object({
  id: z.string().uuid(),
  action: z.enum(["alta", "baja"]),
  status: z.enum(["pendiente", "aplicado", "fallido"]),
  userPrincipalName: z.string(),
  displayName: z.string(),
  requestedByName: z.string().nullable(),
  app: z.string(),
  errorCode: z.string().nullable(),
  at: z.string(),
});
export type M365Change = z.infer<typeof m365ChangeSchema>;

export const m365ViewSchema = z.object({
  available: z.boolean(),
  linked: z.boolean(),
  domain: z.string().nullable(),
  sku: z.object({ skuId: z.string(), name: z.string() }).nullable(),
  licensedUsers: z.number(),
  enabledUsers: z.number(),
  licences: z.object({ total: z.number(), consumed: z.number() }).nullable(),
  users: z.array(m365UserSchema),
  changes: z.array(m365ChangeSchema),
  graphMode: z.string(),
});
export type M365View = z.infer<typeof m365ViewSchema>;

export const m365ChangeResultSchema = z.object({
  change: m365ChangeSchema,
  user: m365UserSchema.nullable(),
  temporaryPassword: z.string().optional(),
  replayed: z.boolean(),
});
export type M365ChangeResult = z.infer<typeof m365ChangeResultSchema>;

// ── mesa ─────────────────────────────────────────────────────────────────────
export const ticketItemSchema = z.object({
  id: z.string().uuid(),
  number: z.string(),
  subject: z.string(),
  status: z.string(),
  statusLabel: z.string(),
  channel: z.string(),
  openedAt: iso,
  resolvedAt: isoOrNull,
  lastActivityAt: iso,
});
export type TicketItem = z.infer<typeof ticketItemSchema>;
export const ticketListSchema = z.array(ticketItemSchema);

export const ticketEventSchema = z.object({
  id: z.string(),
  kind: z.enum(["mensaje", "estado"]),
  direction: z.enum(["in", "out"]).nullable(),
  authorName: z.string().nullable(),
  body: z.string(),
  at: iso,
});
export type TicketEvent = z.infer<typeof ticketEventSchema>;

export const ticketDetailSchema = z.object({
  id: z.string().uuid(),
  number: z.string(),
  subject: z.string(),
  description: z.string().nullable(),
  status: z.string(),
  statusLabel: z.string(),
  openedAt: iso,
  resolvedAt: isoOrNull,
  closedAt: isoOrNull,
  customerSummary: z.string().nullable(),
  site: z.object({ name: z.string() }).nullable(),
  events: z.array(ticketEventSchema),
  visits: z.array(z.object({ id: z.string(), kind: z.string(), status: z.string(), scheduledAt: iso, checkinAt: isoOrNull, checkoutAt: isoOrNull })),
});
export type TicketDetail = z.infer<typeof ticketDetailSchema>;

export const equipmentItemSchema = z.object({
  id: z.string(),
  type: z.string(),
  typeLabel: z.string(),
  hostname: z.string(),
  os: z.string().nullable(),
  serial: z.string().nullable(),
  siteName: z.string().nullable(),
  source: z.string(),
  status: z.string(),
  lastSeenAt: isoOrNull,
  assetId: z.string().nullable(),
});
export type EquipmentItem = z.infer<typeof equipmentItemSchema>;
export const equipmentListSchema = z.array(equipmentItemSchema);

// ── monitoreo ────────────────────────────────────────────────────────────────
export const monitoringSchema = z.object({
  simulated: z.boolean(),
  agents: z.array(
    z.object({
      rmmAgentId: z.string(),
      hostname: z.string(),
      online: z.boolean(),
      lastSeenAt: isoOrNull,
      backup: z.object({ ok: z.boolean(), lastOkAt: isoOrNull }).nullable(),
    }),
  ),
  links: z.array(z.object({ siteName: z.string(), state: z.enum(["arriba", "caido", "sin_datos"]), since: isoOrNull })),
});
export type Monitoring = z.infer<typeof monitoringSchema>;

// ── facturacion ──────────────────────────────────────────────────────────────
export const invoicesSchema = z.object({
  invoices: z.array(
    z.object({
      id: z.string().uuid(),
      number: z.string(),
      fiscalNumber: z.string().nullable(),
      cufe: z.string().nullable().optional(),
      kind: z.string(),
      period: z.string().nullable().optional(),
      issuedAt: isoOrNull,
      dueDate: z.string().nullable(),
      total: moneySchema,
      balance: moneySchema,
      status: z.enum(["pendiente", "vencida", "pagada", "acreditada"]),
      testDocument: z.boolean(),
      payUrl: z.string().url().nullable(),
    }),
  ),
  creditNotes: z.array(
    z.object({ id: z.string().uuid(), number: z.string(), fiscalNumber: z.string().nullable(), invoiceNumber: z.string().nullable(), issuedAt: isoOrNull, total: moneySchema }),
  ),
});
export type Invoices = z.infer<typeof invoicesSchema>;
export type Invoice = Invoices["invoices"][number];

export const billingSchema = z.object({
  method: z.object({ gateway: z.string(), label: z.string() }).nullable(),
  autopay: z.boolean(),
  balanceDue: moneySchema,
  overdue: z.boolean(),
  suspended: z.boolean(),
  pendingSetup: z.object({ url: z.string().url(), expiresAt: iso }).nullable(),
});
export type Billing = z.infer<typeof billingSchema>;

export const paymentSetupSchema = z.object({ url: z.string().url(), expiresAt: iso, reused: z.boolean() });

// ── reportes ─────────────────────────────────────────────────────────────────
export const reportItemSchema = z.object({ id: z.string().uuid(), period: z.string(), periodLabel: z.string(), status: z.string(), generatedAt: isoOrNull, late: z.boolean() });
export type ReportItem = z.infer<typeof reportItemSchema>;
export const reportListSchema = z.array(reportItemSchema);

export const accessItemSchema = z.object({
  id: z.string(),
  at: iso,
  source: z.enum(["consulta", "sesion_remota", "m365", "portal_login"]),
  actor: z.object({ kind: z.enum(["staff", "cliente", "sistema"]), name: z.string().nullable(), app: z.enum(["erp", "portal", "tecnico", "api"]) }),
  resource: z.string(),
  resourceLabel: z.string().nullable(),
  action: z.enum(["consulta", "descarga", "cambio"]),
  detail: z.record(z.unknown()).default({}),
});
export type AccessItem = z.infer<typeof accessItemSchema>;
export const accessLogSchema = z.object({ items: z.array(accessItemSchema), nextCursor: z.string().nullable() });

// ── bodies the browser sends (route handlers) ────────────────────────────────
export const ticketBody = z
  .object({
    clientRequestId: z.string().uuid(),
    subject: z.string().trim().min(3).max(200),
    description: z.string().trim().max(4000).optional(),
    siteId: z.string().uuid().optional(),
  })
  .strict();
export const messageBody = z.object({ clientRequestId: z.string().uuid(), body: z.string().trim().min(1).max(4000) }).strict();
export const altaBody = z
  .object({
    clientRequestId: z.string().uuid(),
    firstName: z.string().trim().min(1).max(60),
    lastName: z.string().trim().min(1).max(60),
    alias: z
      .string()
      .trim()
      .toLowerCase()
      .regex(/^[a-z0-9]([a-z0-9._-]{0,62}[a-z0-9])?$/)
      .refine((a) => !a.includes(".."), "alias inválido"),
  })
  .strict();
export const bajaBody = z.object({ clientRequestId: z.string().uuid() }).strict();
export const emptyBody = z.object({}).strict();

export const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
export const isUuid = (v: string): boolean => UUID_RE.test(v);
/** Report download token (D22): 48 hex characters. */
export const isReportToken = (v: string | null | undefined): v is string => typeof v === "string" && /^[0-9a-f]{48}$/i.test(v);
