import { z } from "zod";

/**
 * The envelope every event travels in (docs/events-catalog.md, ADR-0003).
 *
 * `id` is also the NATS `Nats-Msg-Id` (JetStream de-duplication) and the key of
 * the consumer's `inbox` table (ADR-0004). `correlationId` follows one business
 * flow across modules (lead → contract → subscription → invoice).
 */
export const MODULES = [
  "catalogo",
  "ventas",
  "clientes",
  "mesa",
  // historical (Phase ≤ 7): stored dead letters and DLQ replay still parse
  "monitoreo",
  // Phase 8 (ADR-0016): integration with Vijor NetOps
  "integraciones",
  "notificaciones",
  "facturacion",
  "contabilidad",
  "mercadeo",
  "reportes",
] as const;
export type Module = (typeof MODULES)[number];

export const actorSchema = z.object({
  kind: z.enum(["user", "system", "webhook"]),
  id: z.string().min(1).optional(),
});
export type Actor = z.infer<typeof actorSchema>;

export const envelopeBaseSchema = z.object({
  id: z.string().uuid(),
  type: z.string().regex(/^[a-z]+\.[a-z_]+\.[a-z_]+$/, "type must be <module>.<entity>.<event>"),
  version: z.number().int().positive(),
  occurredAt: z.string().datetime({ offset: true }),
  tenantId: z.string().min(1),
  producer: z.enum(MODULES),
  correlationId: z.string().uuid(),
  causationId: z.string().uuid().optional(),
  actor: actorSchema.optional(),
});

/** Money is carried as a decimal string with 2 dp, never as a float. */
export const moneySchema = z.object({
  amount: z.string().regex(/^-?\d+\.\d{2}$/, "amount must be a decimal string with 2 dp"),
  currency: z.literal("USD"),
});
export type Money = z.infer<typeof moneySchema>;

export const periodSchema = z.string().regex(/^\d{4}-(0[1-9]|1[0-2])$/, "period must be YYYY-MM");

/**
 * Defines one event: its subject, version and payload schema. Returns the full
 * envelope schema (payload included) plus helpers used by producers and consumers.
 */
export function defineEvent<TType extends `${Module}.${string}.${string}`, TPayload extends z.ZodTypeAny>(def: {
  type: TType;
  version: number;
  payload: TPayload;
  description: string;
}) {
  const [producer] = def.type.split(".") as [Module, string, string];
  const schema = envelopeBaseSchema.extend({
    type: z.literal(def.type),
    version: z.literal(def.version),
    producer: z.literal(producer),
    payload: def.payload,
  });
  return {
    type: def.type,
    version: def.version,
    producer,
    /** NATS subject: `<module>.<entity>.<event>.v<N>` */
    subject: `${def.type}.v${def.version}` as const,
    description: def.description,
    payload: def.payload,
    schema,
    parse: (input: unknown) => schema.parse(input),
    safeParse: (input: unknown) => schema.safeParse(input),
  };
}

export type EventDefinition = ReturnType<typeof defineEvent>;
export type EventOf<D extends { schema: z.ZodTypeAny }> = z.infer<D["schema"]>;
export type PayloadOf<D extends { payload: z.ZodTypeAny }> = z.infer<D["payload"]>;

/**
 * Plan B (Pablo 17-12): an operations notice for Vijor's own staff (WhatsApp + e-mail of NOTIF_INTERNAL_*), never for a
 * customer. `key` is the business dedupe key (one message per key, ever).
 */
export const avisoOperacionSchema = z.object({
  kind: z.string().min(1).max(40),
  text: z.string().min(1).max(1000),
  /** ERP path the notice points to ("/vencimientos"); notificaciones prefixes ERP_URL. */
  path: z.string().regex(/^\/[\w\-/?=&.%]*$/).max(200).optional(),
  key: z.string().min(1).max(200),
});
