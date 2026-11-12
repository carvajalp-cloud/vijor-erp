import { ConflictException, Inject, Injectable, NotFoundException, Optional } from "@nestjs/common";
import { DB, ENV, LOGGER, type Logger, MetricsRegistry } from "@vijor/service-kit";
import { and, count, desc, eq, gte, inArray, lt, lte, max } from "drizzle-orm";
import { v7 as uuidv7 } from "uuid";

import { deliveryDue } from "../domain/backoff.js";
import { verifySignature } from "../domain/signature.js";
import { type NetopsEvent, type ParsedDelivery, parseDelivery } from "../domain/webhook.js";
import * as schema from "../infrastructure/db/index.js";
import type { DeliveryStatus } from "../infrastructure/db/schema.js";
import type { IntegracionesEnv } from "../infrastructure/env.js";

import { AccessService } from "./access.service.js";
import { ControlsService } from "./controls.service.js";
import { type ApplyOutcome, type DeliveryContext, type IntegracionesDb, type IntegracionesTx, isUniqueViolation } from "./support.js";
import { TicketsBridge } from "./tickets.bridge.js";
import { UsageService } from "./usage.service.js";

export const WEBHOOKS_METRIC = "vijor_integraciones_webhooks_total";
export const SIGNATURE_FAILURES_METRIC = "vijor_integraciones_signature_failures_total";

const RETENTION_MS = 90 * 86_400_000;
const DELIVERY_ID_MAX = 120;
const SWEEP_BATCH = 50;

export interface IngestHeaders {
  event?: string | undefined;
  delivery?: string | undefined;
  signature?: string | undefined;
}

/** HTTP answer of an ingest (CONTRACT §3.1): the controller and the dev simulator send it as is. */
export interface IngestAnswer {
  http: number;
  body: Record<string, unknown>;
}

export type DeliveryRow = typeof schema.webhookDeliveries.$inferSelect;

export interface DeliveryView {
  id: string;
  deliveryId: string;
  event: string;
  status: DeliveryStatus;
  outcome: string | null;
  receivedAt: string;
  attempts: number;
  nextAttemptAt: string | null;
  lastError: string | null;
}

const ISSUE_SEPARATOR = "\n";

function deliveryView(r: DeliveryRow): DeliveryView {
  return {
    id: r.id,
    deliveryId: r.deliveryId,
    event: r.event,
    status: r.status,
    outcome: r.outcome,
    receivedAt: r.receivedAt.toISOString(),
    attempts: r.attempts,
    nextAttemptAt: r.nextAttemptAt?.toISOString() ?? null,
    lastError: r.lastError,
  };
}

/** The answer for a final outcome; `rechazado` keeps its issues (in `last_error`) for duplicate replays. */
function answerFor(status: DeliveryStatus, outcome: string | null, issues: string[], deliveryId: string): IngestAnswer {
  switch (status) {
    case "rechazado":
      return { http: 422, body: { error: "payload_invalido", issues, deliveryId } };
    case "descartado":
      return { http: 200, body: { status, reason: outcome ?? "descartado", deliveryId } };
    case "ignorado":
      return { http: 200, body: { status, deliveryId } };
    default:
      return { http: 200, body: { status, ...(outcome ? { outcome } : {}), deliveryId } };
  }
}

/**
 * The NetOps webhook (CONTRACT §3.1, D16, critique M7): signature on the raw body → claim `delivery_id` (unique) →
 * parse → apply → outbox rows → commit → answer. A delivery id already stored replays its stored outcome
 * (`rechazado` → 422 again, else 200 `duplicado`); a concurrent twin waits on the unique index and answers as a
 * duplicate of the winner. `pendiente` deliveries are re-applied by the sweep with the same code.
 */
@Injectable()
export class WebhookService {
  private readonly webhooksTotal: (labels?: Record<string, string>, by?: number) => void;
  private readonly signatureFailures: (labels?: Record<string, string>, by?: number) => void;

  constructor(
    @Inject(DB) private readonly db: IntegracionesDb,
    @Inject(ENV) private readonly env: IntegracionesEnv,
    @Inject(LOGGER) private readonly log: Logger,
    @Inject(TicketsBridge) private readonly tickets: TicketsBridge,
    @Inject(UsageService) private readonly usage: UsageService,
    @Inject(AccessService) private readonly access: AccessService,
    @Inject(ControlsService) private readonly controls: ControlsService,
    @Optional() @Inject(MetricsRegistry) metrics?: MetricsRegistry,
  ) {
    this.webhooksTotal = metrics ? metrics.counter(WEBHOOKS_METRIC, "NetOps webhook deliveries by event and stored status (incl. duplicado).") : () => undefined;
    this.signatureFailures = metrics
      ? metrics.counter(SIGNATURE_FAILURES_METRIC, "NetOps webhook requests refused for a missing, stale or wrong X-NetOps-Signature.")
      : () => undefined;
  }

  async ingest(raw: Buffer, headers: IngestHeaders, opts: { simulated?: boolean } = {}, now = new Date()): Promise<IngestAnswer> {
    const sig = verifySignature({
      secret: this.env.NETOPS_WEBHOOK_SECRET,
      header: headers.signature,
      rawBody: raw,
      nowSec: Math.floor(now.getTime() / 1000),
      toleranceSec: this.env.NETOPS_WEBHOOK_TOLERANCE_SEC,
    });
    if (!sig.ok) {
      this.signatureFailures({ reason: sig.reason });
      this.log.warn({ reason: sig.reason, event: headers.event?.slice(0, 80) }, "netops webhook: firma inválida");
      return { http: 401, body: { error: "firma_invalida", reason: sig.reason } };
    }
    const deliveryId = headers.delivery?.trim() ?? "";
    if (deliveryId.length === 0 || deliveryId.length > DELIVERY_ID_MAX) {
      return { http: 422, body: { error: "payload_invalido", issues: ["X-NetOps-Delivery: requerido (máx. 120 caracteres)"] } };
    }
    const text = raw.toString("utf8");
    let body: unknown;
    let jsonOk = true;
    try {
      body = JSON.parse(text);
    } catch {
      jsonOk = false;
    }
    const headerType = headers.event?.trim() || undefined;
    const bodyType = jsonOk && typeof (body as { type?: unknown } | null)?.type === "string" ? (body as { type: string }).type : undefined;
    const event = (headerType ?? bodyType ?? "desconocido").slice(0, 80);
    const parsed: ParsedDelivery = jsonOk ? parseDelivery(headerType, body, now) : { kind: "invalido", issues: ["body: JSON inválido"] };
    const simulated = opts.simulated === true;
    try {
      const result = await this.db.transaction(async (tx) => {
        const claimed = await tx
          .insert(schema.webhookDeliveries)
          .values({
            id: uuidv7(),
            tenantId: this.env.TENANT_ID,
            deliveryId,
            event,
            status: "pendiente",
            payload: jsonOk ? body : { raw: text.slice(0, 4000) },
            receivedAt: now,
            signedAt: new Date(sig.t * 1000),
            attempts: 1,
            simulated,
            createdBy: simulated ? "simulador" : "netops",
            updatedBy: simulated ? "simulador" : "netops",
          })
          .onConflictDoNothing()
          .returning({ id: schema.webhookDeliveries.id });
        const row = claimed[0];
        if (!row) return null;
        return this.settle(tx, row.id, parsed, { deliveryId, simulated, now }, 1, now);
      });
      if (result === null) return this.duplicate(deliveryId, event);
      this.webhooksTotal({ event, status: result.status });
      return answerFor(result.status, result.outcome, result.issues, deliveryId);
    } catch (err) {
      if (isUniqueViolation(err)) return this.duplicate(deliveryId, event);
      this.log.error({ err, event }, "netops webhook: no se pudo guardar la entrega");
      return { http: 503, body: { error: "no_disponible" } };
    }
  }

  /** Replays the stored outcome of a delivery id seen before (critique M7). */
  private async duplicate(deliveryId: string, event: string): Promise<IngestAnswer> {
    const [stored] = await this.db
      .select()
      .from(schema.webhookDeliveries)
      .where(and(eq(schema.webhookDeliveries.tenantId, this.env.TENANT_ID), eq(schema.webhookDeliveries.deliveryId, deliveryId)));
    this.webhooksTotal({ event, status: "duplicado" });
    if (!stored) return { http: 503, body: { error: "no_disponible" } };
    if (stored.status === "rechazado") {
      return { http: 422, body: { error: "payload_invalido", issues: (stored.lastError ?? "").split(ISSUE_SEPARATOR).filter(Boolean), duplicado: true, deliveryId } };
    }
    return { http: 200, body: { status: "duplicado", stored: stored.status, deliveryId } };
  }

  /** Applies a parsed delivery inside `tx` and writes its row's final (or pending) state. */
  private async settle(
    tx: IntegracionesTx,
    rowId: string,
    parsed: ParsedDelivery,
    ctx: DeliveryContext,
    attempts: number,
    receivedAt: Date,
  ): Promise<{ status: DeliveryStatus; outcome: string | null; issues: string[] }> {
    let status: DeliveryStatus;
    let outcome: string | null = null;
    let issues: string[] = [];
    if (parsed.kind === "invalido") {
      status = "rechazado";
      issues = parsed.issues;
      outcome = "payload_invalido";
    } else if (parsed.kind === "ignorado") {
      status = "ignorado";
      outcome = "tipo_desconocido";
    } else {
      const r = await this.apply(tx, parsed.event, ctx);
      status = r.status;
      outcome = r.outcome;
    }
    let nextAttemptAt: Date | null = null;
    if (status === "pendiente") {
      const due = deliveryDue(receivedAt, attempts, ctx.now, this.env.NETOPS_DELIVERY_RETRY_HOURS);
      if (due === "descartar") {
        status = "descartado";
        outcome = `vencido:${outcome ?? "pendiente"}`;
      } else {
        nextAttemptAt = due.retryAt;
      }
    }
    await tx
      .update(schema.webhookDeliveries)
      .set({
        status,
        outcome,
        attempts,
        nextAttemptAt,
        processedAt: status === "pendiente" ? null : ctx.now,
        lastError: issues.length > 0 ? issues.join(ISSUE_SEPARATOR).slice(0, 4000) : null,
        updatedAt: ctx.now,
      })
      .where(eq(schema.webhookDeliveries.id, rowId));
    return { status, outcome, issues };
  }

  /** The use case of each NetOps event type (same code for the controller, the simulator and the sweep). */
  apply(tx: IntegracionesTx, e: NetopsEvent, ctx: DeliveryContext): Promise<ApplyOutcome> {
    switch (e.type) {
      case "ticket.requested":
        return this.tickets.requested(tx, e.data, ctx);
      case "ticket.updated":
        return this.tickets.updated(tx, e.data, ctx);
      case "incident.resolved":
        return this.tickets.resolved(tx, e.data, ctx);
      case "carrier.claim.updated":
        return this.tickets.claim(tx, e.data, ctx);
      case "usage.monthly":
        return this.usage.usage(tx, e.data, ctx);
      case "report.published":
        return this.usage.report(tx, e.data, ctx);
      case "access.recorded":
        return this.access.record(tx, e.data, ctx);
      case "monitoring.status":
        return this.controls.store(tx, e.data, ctx.simulated ? "simulador" : "webhook", ctx.now);
    }
  }

  /** Re-applies one stored delivery (sweep or admin retry) under a row lock; the stored body is parsed again. */
  private async reapply(id: string, now: Date, statuses: readonly DeliveryStatus[]): Promise<DeliveryStatus | null> {
    return this.db.transaction(async (tx) => {
      const [row] = await tx
        .select()
        .from(schema.webhookDeliveries)
        .where(and(eq(schema.webhookDeliveries.id, id), inArray(schema.webhookDeliveries.status, [...statuses])))
        .for("update", { skipLocked: true });
      if (!row) return null;
      const parsed = parseDelivery(row.event, row.payload, now);
      const r = await this.settle(tx, row.id, parsed, { deliveryId: row.deliveryId, simulated: row.simulated, now }, row.attempts + 1, row.receivedAt);
      this.webhooksTotal({ event: row.event, status: r.status });
      return r.status;
    });
  }

  /** Deliveries loop pass (§7): due `pendiente` rows re-applied; dropped after the retry window; 90-day retention. */
  async deliveriesPass(now = new Date()): Promise<{ retried: number; procesado: number; descartado: number; deleted: number }> {
    const due = await this.db
      .select({ id: schema.webhookDeliveries.id })
      .from(schema.webhookDeliveries)
      .where(and(eq(schema.webhookDeliveries.status, "pendiente"), lte(schema.webhookDeliveries.nextAttemptAt, now)))
      .orderBy(schema.webhookDeliveries.receivedAt)
      .limit(SWEEP_BATCH);
    let procesado = 0;
    let descartado = 0;
    for (const d of due) {
      try {
        const s = await this.reapply(d.id, now, ["pendiente"]);
        if (s === "procesado") procesado++;
        if (s === "descartado") descartado++;
      } catch (err) {
        this.log.error({ err, id: d.id }, "netops: reintento de entrega falló");
      }
    }
    const deleted = await this.db
      .delete(schema.webhookDeliveries)
      .where(lt(schema.webhookDeliveries.receivedAt, new Date(now.getTime() - RETENTION_MS)))
      .returning({ id: schema.webhookDeliveries.id });
    return { retried: due.length, procesado, descartado, deleted: deleted.length };
  }

  /** `POST /deliveries/:id/retry` (admin): a pendiente, descartado or rechazado delivery is applied again now. */
  async retry(id: string, now = new Date()): Promise<{ status: DeliveryStatus }> {
    const [row] = await this.db.select().from(schema.webhookDeliveries).where(eq(schema.webhookDeliveries.id, id));
    if (!row) throw new NotFoundException({ message: "Entrega no encontrada", errors: [{ path: "id", code: "no_encontrada", message: "Entrega no encontrada" }] });
    const status = await this.reapply(id, now, ["pendiente", "descartado", "rechazado"]);
    if (!status) {
      throw new ConflictException({
        message: "Solo se reintentan entregas pendientes, descartadas o rechazadas",
        errors: [{ path: "id", code: "no_reintentable", message: "Solo se reintentan entregas pendientes, descartadas o rechazadas" }],
      });
    }
    return { status };
  }

  async list(q: { status?: DeliveryStatus | undefined; event?: string | undefined; limit: number }): Promise<DeliveryView[]> {
    const where = and(
      q.status ? eq(schema.webhookDeliveries.status, q.status) : undefined,
      q.event ? eq(schema.webhookDeliveries.event, q.event) : undefined,
    );
    const rows = await this.db.select().from(schema.webhookDeliveries).where(where).orderBy(desc(schema.webhookDeliveries.receivedAt)).limit(q.limit);
    return rows.map(deliveryView);
  }

  async byDeliveryId(deliveryId: string): Promise<DeliveryRow | undefined> {
    const [row] = await this.db
      .select()
      .from(schema.webhookDeliveries)
      .where(and(eq(schema.webhookDeliveries.tenantId, this.env.TENANT_ID), eq(schema.webhookDeliveries.deliveryId, deliveryId)));
    return row;
  }

  /** `GET /status` figures. */
  async stats(now = new Date()): Promise<{ lastWebhookAt: string | null; pendiente: number; rechazado24h: number; procesado24h: number }> {
    const since = new Date(now.getTime() - 86_400_000);
    const [last] = await this.db.select({ at: max(schema.webhookDeliveries.receivedAt) }).from(schema.webhookDeliveries);
    const [pending] = await this.db.select({ n: count() }).from(schema.webhookDeliveries).where(eq(schema.webhookDeliveries.status, "pendiente"));
    const recent = await this.db
      .select({ status: schema.webhookDeliveries.status, n: count() })
      .from(schema.webhookDeliveries)
      .where(and(gte(schema.webhookDeliveries.receivedAt, since), inArray(schema.webhookDeliveries.status, ["rechazado", "procesado"])))
      .groupBy(schema.webhookDeliveries.status);
    const by = new Map(recent.map((r) => [r.status, Number(r.n)]));
    return {
      lastWebhookAt: last?.at ? new Date(last.at).toISOString() : null,
      pendiente: Number(pending?.n ?? 0),
      rechazado24h: by.get("rechazado") ?? 0,
      procesado24h: by.get("procesado") ?? 0,
    };
  }
}
