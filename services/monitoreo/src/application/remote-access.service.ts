import { Inject, Injectable } from "@nestjs/common";
import { AccesoRegistrado } from "@vijor/events";
import { DB, ENV, LOGGER, type Logger, OutboxWriter } from "@vijor/service-kit";
import { and, desc, eq } from "drizzle-orm";
import { v7 as uuidv7 } from "uuid";

import { type RemoteAccessView, remoteAccessView } from "../http/views.js";
import * as schema from "../infrastructure/db/index.js";
import type { MonitoreoEnv } from "../infrastructure/env.js";
import { RMM_CLIENT, type RemoteAccessAction, type RmmClient } from "../infrastructure/rmm.client.js";

import { AgentsService } from "./agents.service.js";
import { ReadModelService } from "./read-model.service.js";
import type { MonitoreoDb } from "./support.js";

/** `monitoreo_settings` key of the audit pull cursor (`{ since, lastRunAt }`). */
export const AUDIT_CURSOR_KEY = "rmm_audit_cursor";
/** `webhook_inbox.source` of remote sessions (idempotency by RMM session id). */
export const AUDIT_INBOX_SOURCE = "rmm_audit";
/** First real pull without a cursor looks this far back. */
export const AUDIT_FIRST_LOOKBACK_MS = 24 * 60 * 60 * 1000;

export interface RemoteSessionInput {
  rmmSessionId: string;
  rmmAgentId: string;
  technicianId: string;
  technicianName?: string | undefined;
  action: RemoteAccessAction;
  at: Date;
  source: "rmm" | "simulado";
}

export interface RemoteIngestResult {
  ingested: boolean;
  /** `remote_access_log.id` of a new row. */
  accessId?: string | undefined;
  /** `monitoreo.acceso.registrado` was enqueued (agent of an active customer). */
  published?: boolean | undefined;
  reason?: "duplicate" | "agent_unknown" | undefined;
}

export interface AuditPullResult {
  pulled: number;
  ingested: number;
  since: string | null;
}

/**
 * Phase 5 remote access log (CONTRACT D14, F5.4, §5.4, §7.3): one `remote_access_log` row per RMM session id, idempotent
 * by `webhook_inbox ("rmm_audit", rmmSessionId)` plus the unique session index; `monitoreo.acceso.registrado` only for a
 * non-retired agent of a customer that is not cancelled (reportes shows it in the portal "Bitácora"). The real audit
 * pull (`pullAudit`, inside `rmm-sync`) and the dev simulator (`POST /dev/rmm/sessions`) share `ingest`.
 */
@Injectable()
export class RemoteAccessService {
  constructor(
    @Inject(DB) private readonly db: MonitoreoDb,
    @Inject(OutboxWriter) private readonly outbox: OutboxWriter,
    @Inject(ENV) private readonly env: MonitoreoEnv,
    @Inject(LOGGER) private readonly log: Logger,
    @Inject(RMM_CLIENT) private readonly rmm: RmmClient,
    @Inject(AgentsService) private readonly agents: AgentsService,
    @Inject(ReadModelService) private readonly readModel: ReadModelService,
  ) {}

  /**
   * Stores one session. `unknownAgent: "reject"` (simulator) answers `agent_unknown` before claiming anything;
   * `"store"` (real audit) keeps the row without account or event, since the audit cursor moves on.
   */
  ingest(
    input: RemoteSessionInput,
    opts: { unknownAgent: "reject" | "store" },
    now = new Date(),
  ): Promise<RemoteIngestResult> {
    return this.db.transaction(async (tx): Promise<RemoteIngestResult> => {
      const agent = await this.agents.byRmmId(tx, input.rmmAgentId);
      if (!agent && opts.unknownAgent === "reject") return { ingested: false, reason: "agent_unknown" };
      const claimed = await tx
        .insert(schema.webhookInbox)
        .values({
          source: AUDIT_INBOX_SOURCE,
          externalId: input.rmmSessionId,
          payload: { rmmAgentId: input.rmmAgentId, action: input.action, at: input.at.toISOString(), source: input.source },
          receivedAt: now,
        })
        .onConflictDoNothing()
        .returning({ externalId: schema.webhookInbox.externalId });
      if (claimed.length === 0) return { ingested: false, reason: "duplicate" };
      const account = agent?.accountId ? await this.readModel.account(tx, agent.accountId) : undefined;
      const customer =
        agent !== undefined && agent.retiredAt === null && account !== undefined && account.status !== "cancelado";
      const id = uuidv7();
      const by = input.source === "simulado" ? "simulador" : "rmm";
      const inserted = await tx
        .insert(schema.remoteAccessLog)
        .values({
          id,
          rmmSessionId: input.rmmSessionId,
          accountId: customer ? account.accountId : null,
          agentId: agent?.id ?? null,
          rmmAgentId: input.rmmAgentId,
          hostname: (agent?.hostname ?? input.rmmAgentId).slice(0, 120),
          technicianId: input.technicianId,
          technicianName: input.technicianName ?? null,
          action: input.action,
          at: input.at,
          source: input.source,
          published: customer,
          tenantId: this.env.TENANT_ID,
          createdAt: now,
          updatedAt: now,
          createdBy: by,
          updatedBy: by,
        })
        .onConflictDoNothing({ target: schema.remoteAccessLog.rmmSessionId })
        .returning({ id: schema.remoteAccessLog.id });
      await tx
        .update(schema.webhookInbox)
        .set({ processedAt: now })
        .where(
          and(
            eq(schema.webhookInbox.source, AUDIT_INBOX_SOURCE),
            eq(schema.webhookInbox.externalId, input.rmmSessionId),
          ),
        );
      if (inserted.length === 0) return { ingested: false, reason: "duplicate" };
      if (customer) {
        await this.outbox.enqueue(
          tx,
          AccesoRegistrado,
          {
            accountId: account.accountId,
            agentId: agent.id,
            hostname: agent.hostname.slice(0, 120),
            technicianId: input.technicianId.slice(0, 120),
            ...(input.technicianName ? { technicianName: input.technicianName.slice(0, 120) } : {}),
            action: input.action,
            at: input.at.toISOString(),
            rmmSessionId: input.rmmSessionId,
          },
          { correlationId: id, actor: { kind: input.source === "simulado" ? "system" : "webhook" } },
        );
        this.log.info({ accessId: id, accountId: account.accountId, action: input.action }, "remote access recorded");
      }
      return { ingested: true, accessId: id, published: customer };
    });
  }

  /**
   * Real mode only, called by `rmm-sync` after the agents are synced: entries since the cursor (inclusive; boundary
   * duplicates are absorbed by the idempotency keys), then the cursor moves to the newest entry seen.
   */
  async pullAudit(now = new Date()): Promise<AuditPullResult> {
    if (this.rmm.mode !== "real") return { pulled: 0, ingested: 0, since: null };
    const since = (await this.cursor()) ?? new Date(now.getTime() - AUDIT_FIRST_LOOKBACK_MS);
    const entries = await this.rmm.listAuditLogs({ since });
    let ingested = 0;
    let newest = since;
    for (const e of entries) {
      const r = await this.ingest({ ...e, source: "rmm" }, { unknownAgent: "store" }, now);
      if (r.ingested) ingested++;
      if (e.at.getTime() > newest.getTime()) newest = e.at;
    }
    await this.saveCursor(newest, now);
    if (ingested > 0) this.log.info({ pulled: entries.length, ingested }, "rmm audit pulled");
    return { pulled: entries.length, ingested, since: newest.toISOString() };
  }

  /** `GET /accounts/:id/remote-access` (staff), newest first. */
  async listForAccount(accountId: string, limit: number): Promise<RemoteAccessView[]> {
    const rows = await this.db
      .select()
      .from(schema.remoteAccessLog)
      .where(
        and(
          eq(schema.remoteAccessLog.accountId, accountId),
          eq(schema.remoteAccessLog.tenantId, this.env.TENANT_ID),
        ),
      )
      .orderBy(desc(schema.remoteAccessLog.at), desc(schema.remoteAccessLog.id))
      .limit(limit);
    return rows.map(remoteAccessView);
  }

  async cursor(): Promise<Date | null> {
    const [row] = await this.db
      .select()
      .from(schema.monitoreoSettings)
      .where(eq(schema.monitoreoSettings.key, AUDIT_CURSOR_KEY));
    const v = row?.value;
    if (typeof v !== "object" || v === null) return null;
    const s = (v as Record<string, unknown>)["since"];
    const d = typeof s === "string" ? new Date(s) : null;
    return d && !Number.isNaN(d.getTime()) ? d : null;
  }

  private async saveCursor(since: Date, now: Date): Promise<void> {
    const value = { since: since.toISOString(), lastRunAt: now.toISOString() };
    await this.db
      .insert(schema.monitoreoSettings)
      .values({ key: AUDIT_CURSOR_KEY, value, createdAt: now, updatedAt: now })
      .onConflictDoUpdate({ target: schema.monitoreoSettings.key, set: { value, updatedAt: now } });
  }
}
