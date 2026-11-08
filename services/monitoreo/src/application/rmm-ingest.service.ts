import { Inject, Injectable, Optional } from "@nestjs/common";
import { AlertaCritica, AlertaResuelta } from "@vijor/events";
import { DB, LOGGER, type Logger, OutboxWriter } from "@vijor/service-kit";
import { type SQL, and, desc, eq, inArray, isNotNull, isNull, lt } from "drizzle-orm";
import { v7 as uuidv7 } from "uuid";

import { type ParsedRmmWebhook, type RmmWebhookEvent, alertKind } from "../domain/rmm-webhook.js";
import { type AgentRow, type AlertRow, type AlertView, alertView } from "../http/views.js";
import * as schema from "../infrastructure/db/index.js";
import { RMM_CLIENT, RmmApiError, type RmmClient, type RmmOpenAlert } from "../infrastructure/rmm.client.js";

import { AgentsService } from "./agents.service.js";
import { ReadModelService } from "./read-model.service.js";
import { RemoteAccessService } from "./remote-access.service.js";
import type { MonitoreoDb, MonitoreoTx } from "./support.js";

type Reader = MonitoreoDb | MonitoreoTx;

export interface IngestResult {
  duplicate: boolean;
  event: RmmWebhookEvent;
  alertId: string;
  ticketId?: string | undefined;
}

export interface RmmSyncResult {
  mode: "real" | "simulated";
  agents: number;
  alerts: number;
  resolved: number;
}

/** `monitoreo_settings` key of the last `rmm-sync` run (`/status.rmmSyncError`). */
export const SYNC_KEY = "rmm_sync";
/** F9.8: a local open alert missing from TRMM's open list is checked only after this age. */
const RECONCILE_AFTER_MS = 10 * 60 * 1000;
const NO_MESSAGE = "Alerta sin descripción";
/**
 * `/status.rmmSyncError` for a failure that is not an RMM API error (database, bug): staff read it after the ERP's
 * "Falló la última sincronización de equipos y alertas:"; the error itself is logged by the caller (loop or
 * problem filter).
 */
export const SYNC_INTERNAL_ERROR = "error interno del monitoreo; revisa el registro del servicio";

/** An open alert pulled by the reconciliation, shaped like the webhook body it replaces (same claim key). */
export function openAlertAsWebhook(a: RmmOpenAlert): ParsedRmmWebhook {
  return {
    event: "alert.failure",
    alert: {
      id: a.id,
      type: a.type.slice(0, 60) || "custom",
      severity: a.severity,
      message: (a.message.trim() || NO_MESSAGE).slice(0, 2000),
      time: a.time,
      resolvedOn: null,
    },
    agent: { agentId: a.rmmAgentId, hostname: null, plat: null, monitoringType: null, lastSeen: null },
    client: { id: null, name: null, accountId: null },
    site: { id: null, name: null },
    check: { type: null, desc: null },
  };
}

function resolvedAsWebhook(a: AlertRow, resolvedOn: Date | null): ParsedRmmWebhook {
  return {
    event: "alert.resolved",
    alert: {
      id: a.rmmAlertId,
      type: a.kind,
      severity: a.severity,
      message: a.message,
      time: a.at,
      resolvedOn,
    },
    agent: { agentId: null, hostname: null, plat: null, monitoringType: null, lastSeen: null },
    client: { id: null, name: null, accountId: null },
    site: { id: null, name: null },
    check: { type: null, desc: null },
  };
}

/**
 * RMM alerts (F9, N13, N14): the Tactical RMM webhook, the dev simulator and the real-mode reconciliation all go
 * through `handle`, idempotent by `webhook_inbox ("rmm", "<alertId>:failure|resolved")` (C5). A critical alert of an
 * `activo` account pre-allocates the mesa ticket id (`alerts.ticket_ref`, N1) and emits `alerta.critica`; its
 * resolution emits `alerta.resuelta` once. Both events use the ticket id as correlation id, so the whole chain
 * (alert → ticket → resolution) shares one trace.
 */
@Injectable()
export class RmmIngestService {
  constructor(
    @Inject(DB) private readonly db: MonitoreoDb,
    @Inject(OutboxWriter) private readonly outbox: OutboxWriter,
    @Inject(LOGGER) private readonly log: Logger,
    @Inject(RMM_CLIENT) private readonly rmm: RmmClient,
    @Inject(ReadModelService) private readonly readModel: ReadModelService,
    @Inject(AgentsService) private readonly agents: AgentsService,
    /** Phase 5: the TRMM audit pull (remote sessions) runs at the end of every real-mode sync. */
    @Optional() @Inject(RemoteAccessService) private readonly remoteAccess?: RemoteAccessService,
  ) {}

  async handle(
    tx: MonitoreoTx,
    w: ParsedRmmWebhook,
    opts: { simulated: boolean; raw?: unknown },
    now = new Date(),
  ): Promise<IngestResult> {
    const externalId = `${w.alert.id}:${w.event === "alert.failure" ? "failure" : "resolved"}`;
    const claimed = await tx
      .insert(schema.webhookInbox)
      .values({ source: "rmm", externalId, payload: opts.raw ?? null, receivedAt: now })
      .onConflictDoNothing()
      .returning({ externalId: schema.webhookInbox.externalId });
    if (claimed.length === 0) {
      const known = await this.alertByRmmId(tx, w.alert.id);
      return {
        duplicate: true,
        event: w.event,
        alertId: w.alert.id,
        ...(known?.ticketRef ? { ticketId: known.ticketRef } : {}),
      };
    }
    const result =
      w.event === "alert.failure"
        ? await this.failure(tx, w, opts, now)
        : await this.resolved(tx, w, opts, now);
    await tx
      .update(schema.webhookInbox)
      .set({ processedAt: now })
      .where(and(eq(schema.webhookInbox.source, "rmm"), eq(schema.webhookInbox.externalId, externalId)));
    return result;
  }

  /**
   * Real-mode reconciliation (F9.8), every 10 minutes and on `POST /jobs/rmm-sync`: agents and backup fields, open
   * alerts TRMM has and we lack (as failures), and local open alerts TRMM no longer lists that `GET /alerts/<id>/`
   * reports resolved (never resolved on absence alone). Network calls run outside any transaction. The outcome is
   * stored in `monitoreo_settings["rmm_sync"]`; a failure is rethrown after recording it.
   */
  async sync(now = new Date()): Promise<RmmSyncResult> {
    if (this.rmm.mode !== "real") return { mode: this.rmm.mode, agents: 0, alerts: 0, resolved: 0 };
    try {
      const infos = await this.rmm.listAgents();
      const synced = await this.db.transaction((tx) => this.agents.syncFromRmm(tx, infos, now));
      const open = (await this.rmm.listOpenAlerts()).filter((a) => a.id.length <= 120);
      const openIds = new Set(open.map((a) => a.id));
      const known = new Set(
        openIds.size === 0
          ? []
          : (
              await this.db
                .select({ id: schema.alerts.rmmAlertId })
                .from(schema.alerts)
                .where(inArray(schema.alerts.rmmAlertId, [...openIds]))
            ).map((r) => r.id),
      );
      let alerts = 0;
      for (const a of open) {
        if (known.has(a.id)) continue;
        const r = await this.db.transaction((tx) =>
          this.handle(
            tx,
            openAlertAsWebhook(a),
            { simulated: false, raw: { source: "rmm-sync", alertId: a.id } },
            now,
          ),
        );
        if (!r.duplicate) alerts++;
      }
      const stale = await this.db
        .select()
        .from(schema.alerts)
        .where(
          and(
            isNull(schema.alerts.resolvedAt),
            eq(schema.alerts.simulated, false),
            lt(schema.alerts.at, new Date(now.getTime() - RECONCILE_AFTER_MS)),
          ),
        );
      let resolved = 0;
      for (const local of stale) {
        if (openIds.has(local.rmmAlertId)) continue;
        const remote = await this.rmm.getAlert(local.rmmAlertId);
        if (!remote?.resolved) continue;
        const r = await this.db.transaction((tx) =>
          this.handle(
            tx,
            resolvedAsWebhook(local, remote.resolvedOn),
            { simulated: false, raw: { source: "rmm-sync", alertId: local.rmmAlertId, resolved: true } },
            now,
          ),
        );
        if (!r.duplicate) resolved++;
      }
      // Phase 5 (CONTRACT F5.4): remote sessions from the TRMM audit log, after the agents are known
      if (this.remoteAccess) await this.remoteAccess.pullAudit(now);
      await this.saveSync({
        lastRunAt: now.toISOString(),
        error: null,
        agents: synced.agents,
        alerts,
        resolved,
      });
      return { mode: "real", agents: synced.agents, alerts, resolved };
    } catch (err) {
      // RmmApiError messages are Spanish (tactical-rmm.client.ts); anything else must not leak English to staff
      const message = err instanceof RmmApiError ? err.message.slice(0, 500) : SYNC_INTERNAL_ERROR;
      await this.saveSync({ lastRunAt: now.toISOString(), error: message }).catch((saveErr: unknown) =>
        this.log.warn({ err: saveErr }, "rmm-sync state not saved"),
      );
      throw err;
    }
  }

  /** `/status.rmmSyncError`: the error of the last real-mode sync, null when it worked or never ran. */
  async syncError(): Promise<string | null> {
    const [row] = await this.db
      .select()
      .from(schema.monitoreoSettings)
      .where(eq(schema.monitoreoSettings.key, SYNC_KEY));
    const v = row?.value;
    if (typeof v !== "object" || v === null) return null;
    const error = (v as Record<string, unknown>)["error"];
    return typeof error === "string" ? error : null;
  }

  async alertByRmmId(r: Reader, rmmAlertId: string): Promise<AlertRow | undefined> {
    const [a] = await r.select().from(schema.alerts).where(eq(schema.alerts.rmmAlertId, rmmAlertId));
    return a;
  }

  /** `GET /alerts` (newest first). */
  async listAlerts(q: {
    accountId?: string | undefined;
    open?: boolean | undefined;
    severity?: "critical" | "warning" | "info" | undefined;
    rmmAlertId?: string | undefined;
    ticketId?: string | undefined;
    unmapped?: boolean | undefined;
    limit: number;
  }): Promise<AlertView[]> {
    const where: SQL[] = [];
    if (q.accountId) where.push(eq(schema.alerts.accountId, q.accountId));
    if (q.open === true) where.push(isNull(schema.alerts.resolvedAt));
    if (q.open === false) where.push(isNotNull(schema.alerts.resolvedAt));
    if (q.severity) where.push(eq(schema.alerts.severity, q.severity));
    if (q.rmmAlertId) where.push(eq(schema.alerts.rmmAlertId, q.rmmAlertId));
    if (q.ticketId) where.push(eq(schema.alerts.ticketRef, q.ticketId));
    if (q.unmapped === true) where.push(isNull(schema.alerts.accountId));
    if (q.unmapped === false) where.push(isNotNull(schema.alerts.accountId));
    const rows = await this.db
      .select({ alert: schema.alerts, hostname: schema.agents.hostname })
      .from(schema.alerts)
      .leftJoin(schema.agents, eq(schema.agents.id, schema.alerts.agentId))
      .where(and(...where))
      .orderBy(desc(schema.alerts.at), desc(schema.alerts.createdAt))
      .limit(q.limit);
    return rows.map((r) => alertView(r.alert, r.hostname ?? null));
  }

  /** F9.4: agent (created unmapped when unknown), account chain, alert upsert, ticket for critical + activo. */
  private async failure(
    tx: MonitoreoTx,
    w: ParsedRmmWebhook,
    opts: { simulated: boolean; raw?: unknown },
    now: Date,
  ): Promise<IngestResult> {
    const agent = await this.agentFor(tx, w, opts.simulated, now);
    const accountId = await this.readModel.resolveAccount(tx, {
      accountId: w.client.accountId,
      agentAccountId: agent?.accountId ?? null,
      clientId: w.client.id,
    });
    const by = opts.simulated ? "simulador" : "rmm";
    const values = {
      severity: w.alert.severity,
      kind: alertKind(w),
      message: w.alert.message,
      at: w.alert.time ?? now,
      agentId: agent?.id ?? null,
      accountId,
      raw: opts.raw ?? null,
      simulated: opts.simulated,
      updatedAt: now,
      updatedBy: by,
    };
    const [row] = await tx
      .insert(schema.alerts)
      .values({ rmmAlertId: w.alert.id, ...values, createdAt: now, createdBy: by })
      .onConflictDoUpdate({ target: schema.alerts.rmmAlertId, set: values })
      .returning();
    const account = accountId ? await this.readModel.account(tx, accountId) : undefined;
    if (
      row &&
      agent &&
      account?.status === "activo" &&
      row.severity === "critical" &&
      row.resolvedAt === null &&
      row.ticketRef === null
    ) {
      const ticketId = uuidv7();
      await tx
        .update(schema.alerts)
        .set({ ticketRef: ticketId, updatedAt: now })
        .where(eq(schema.alerts.id, row.id));
      const siteName = w.site.name ?? agent.siteName;
      await this.outbox.enqueue(
        tx,
        AlertaCritica,
        {
          alertId: row.rmmAlertId,
          ticketId,
          accountId: account.accountId,
          agentId: agent.id,
          rmmAgentId: agent.rmmAgentId,
          hostname: agent.hostname.slice(0, 120),
          ...(siteName ? { siteName } : {}),
          kind: row.kind.slice(0, 60),
          severity: "critical",
          message: row.message.slice(0, 2000),
          at: row.at.toISOString(),
          simulated: opts.simulated,
        },
        { correlationId: ticketId, actor: { kind: opts.simulated ? "system" : "webhook" } },
      );
      this.log.info(
        { alertId: row.rmmAlertId, ticketId, accountId: account.accountId },
        "critical RMM alert → ticket",
      );
      return { duplicate: false, event: w.event, alertId: w.alert.id, ticketId };
    }
    return {
      duplicate: false,
      event: w.event,
      alertId: w.alert.id,
      ...(row?.ticketRef ? { ticketId: row.ticketRef } : {}),
    };
  }

  /**
   * F9.6: `resolved_at` and, once per ticketed alert, `alerta.resuelta`. An unknown alert is stored resolved, unless a
   * failure of the same alert commits meanwhile: that row is then resolved like any other.
   */
  private async resolved(
    tx: MonitoreoTx,
    w: ParsedRmmWebhook,
    opts: { simulated: boolean; raw?: unknown },
    now: Date,
  ): Promise<IngestResult> {
    let existing = await this.lockAlert(tx, w.alert.id);
    const by = opts.simulated ? "simulador" : "rmm";
    if (!existing) {
      // the failure webhook was lost: keep the resolved alert for the record, so a late failure opens no ticket
      const agent = await this.agentFor(tx, w, opts.simulated, now);
      const accountId = await this.readModel.resolveAccount(tx, {
        accountId: w.client.accountId,
        agentAccountId: agent?.accountId ?? null,
        clientId: w.client.id,
      });
      const inserted = await tx
        .insert(schema.alerts)
        .values({
          rmmAlertId: w.alert.id,
          severity: w.alert.severity,
          kind: alertKind(w),
          message: w.alert.message,
          at: w.alert.time ?? now,
          resolvedAt: w.alert.resolvedOn ?? now,
          agentId: agent?.id ?? null,
          accountId,
          raw: opts.raw ?? null,
          simulated: opts.simulated,
          createdAt: now,
          updatedAt: now,
          createdBy: by,
          updatedBy: by,
        })
        .onConflictDoNothing({ target: schema.alerts.rmmAlertId })
        .returning({ id: schema.alerts.id });
      if (inserted.length > 0) return { duplicate: false, event: w.event, alertId: w.alert.id };
      // Nothing inserted: the failure of this alert was being ingested by another transaction (its uncommitted row was
      // invisible to the select above; the insert waited for its commit). Resolve that row now, or the resolution is
      // lost for good: this claim is taken, also for the rmm-sync reconciliation.
      existing = await this.lockAlert(tx, w.alert.id);
      if (!existing) throw new Error(`alert ${w.alert.id} conflicted on insert but is not visible`);
    }
    const resolvedAt = existing.resolvedAt ?? w.alert.resolvedOn ?? now;
    const { ticketRef, accountId, agentId } = existing;
    const emit =
      ticketRef !== null && accountId !== null && agentId !== null && existing.resolvedEmittedAt === null;
    await tx
      .update(schema.alerts)
      .set({ resolvedAt, ...(emit ? { resolvedEmittedAt: now } : {}), updatedAt: now, updatedBy: by })
      .where(eq(schema.alerts.id, existing.id));
    if (emit) {
      const agent = await this.agents.byId(tx, agentId);
      await this.outbox.enqueue(
        tx,
        AlertaResuelta,
        {
          alertId: existing.rmmAlertId,
          ticketId: ticketRef,
          accountId,
          agentId,
          hostname: (agent?.hostname ?? existing.rmmAlertId).slice(0, 120),
          resolvedAt: resolvedAt.toISOString(),
          resolvedBy: "rmm",
          simulated: opts.simulated || existing.simulated,
        },
        { correlationId: ticketRef, actor: { kind: opts.simulated ? "system" : "webhook" } },
      );
      this.log.info(
        { alertId: existing.rmmAlertId, ticketId: ticketRef },
        "RMM alert resolved → ticket auto-resolution",
      );
    }
    return {
      duplicate: false,
      event: w.event,
      alertId: w.alert.id,
      ...(ticketRef ? { ticketId: ticketRef } : {}),
    };
  }

  private async lockAlert(tx: MonitoreoTx, rmmAlertId: string): Promise<AlertRow | undefined> {
    const [a] = await tx
      .select()
      .from(schema.alerts)
      .where(eq(schema.alerts.rmmAlertId, rmmAlertId))
      .for("update");
    return a;
  }

  /** The agent of the alert; an unknown one is inserted with `account_id null` (F9.4), mapped later by rmm-sync. */
  private async agentFor(
    tx: MonitoreoTx,
    w: ParsedRmmWebhook,
    simulated: boolean,
    now: Date,
  ): Promise<AgentRow | null> {
    const rmmAgentId = w.agent.agentId;
    if (rmmAgentId === null) return null;
    const existing = await this.agents.byRmmId(tx, rmmAgentId);
    if (existing) return existing;
    const by = simulated ? "simulador" : "rmm";
    const [created] = await tx
      .insert(schema.agents)
      .values({
        rmmAgentId,
        accountId: null,
        hostname: w.agent.hostname ?? rmmAgentId,
        os: w.agent.plat,
        monitoringType: w.agent.monitoringType,
        clientRmmId: w.client.id,
        siteName: w.site.name,
        lastSeenAt: w.agent.lastSeen,
        countedForBilling: w.agent.monitoringType !== "server",
        simulated,
        createdAt: now,
        updatedAt: now,
        createdBy: by,
        updatedBy: by,
      })
      .onConflictDoNothing({ target: schema.agents.rmmAgentId })
      .returning();
    return created ?? (await this.agents.byRmmId(tx, rmmAgentId)) ?? null;
  }

  private async saveSync(value: Record<string, unknown>): Promise<void> {
    const now = new Date();
    await this.db
      .insert(schema.monitoreoSettings)
      .values({ key: SYNC_KEY, value, createdAt: now, updatedAt: now })
      .onConflictDoUpdate({ target: schema.monitoreoSettings.key, set: { value, updatedAt: now } });
  }
}
