import { Inject, Injectable } from "@nestjs/common";
import { ConteoEquiposMensual } from "@vijor/events";
import { DB, ENV, LOGGER, type Logger, OutboxWriter } from "@vijor/service-kit";
import { type SQL, and, asc, desc, eq, gte, isNotNull, lt, ne } from "drizzle-orm";

import { type AgentForCount, countDevices, payloadHash } from "../domain/devices.js";
import { periodEnd, previousPeriod } from "../domain/time.js";
import { type DeviceCountView, deviceCountView } from "../http/views.js";
import * as schema from "../infrastructure/db/index.js";
import type { MonitoreoEnv } from "../infrastructure/env.js";

import type { MonitoreoDb, MonitoreoTx } from "./support.js";

export interface DeviceCountRun {
  period: string;
  accounts: { accountId: string; count: number; emitted: boolean }[];
}

/**
 * Monthly billable device count (F12, N15, REQ-14): per account with agents, `windowEnd = min(now, periodEnd)`,
 * `countDevices` (domain) and an atomic upsert of `device_counts (account_id, period)` whose update only happens when
 * `payload_hash` changed, so `monitoreo.conteo_equipos.mensual.v1` leaves for a new row or a changed count only. An
 * unchanged count over a longer window only moves the row's `window_end` forward, silently.
 */
@Injectable()
export class DevicesService {
  constructor(
    @Inject(DB) private readonly db: MonitoreoDb,
    @Inject(OutboxWriter) private readonly outbox: OutboxWriter,
    @Inject(ENV) private readonly env: MonitoreoEnv,
    @Inject(LOGGER) private readonly log: Logger,
  ) {}

  /** `accountIds` narrows the run (catch-up, tests); otherwise every account that has agents. One transaction per account. */
  async count(
    period: string,
    opts: { accountIds?: readonly string[] | undefined } = {},
    now = new Date(),
  ): Promise<DeviceCountRun> {
    const windowEnd = new Date(Math.min(now.getTime(), periodEnd(period).getTime()));
    const ids = opts.accountIds ? [...new Set(opts.accountIds)] : await this.accountsWithAgents();
    const accounts: DeviceCountRun["accounts"] = [];
    for (const accountId of ids) {
      accounts.push(
        await this.db.transaction((tx) => this.countAccount(tx, accountId, period, windowEnd, now)),
      );
    }
    const emitted = accounts.filter((a) => a.emitted).length;
    if (emitted > 0) this.log.info({ period, accounts: accounts.length, emitted }, "device counts computed");
    return { period, accounts };
  }

  /**
   * Hourly catch-up (§7.1, C6): the previous Panamá month for the accounts with agents whose `device_counts` row is
   * missing or does not cover the whole month (`window_end < periodEnd`: the month was counted while in progress, e.g.
   * the ERP's "mes en curso" or the demo). So the month is counted over its full window even when the day-1 cron never
   * ran (no Redis, Redis down at 06:00 Panamá, attempts exhausted). `accountIds` narrows the candidates (tests).
   */
  async catchUp(
    now = new Date(),
    opts: { accountIds?: readonly string[] | undefined } = {},
  ): Promise<DeviceCountRun> {
    const period = previousPeriod(now);
    const scope = opts.accountIds ? new Set(opts.accountIds) : null;
    const candidates = (await this.accountsWithAgents()).filter((id) => scope === null || scope.has(id));
    if (candidates.length === 0) return { period, accounts: [] };
    const complete = new Set(
      (
        await this.db
          .select({ accountId: schema.deviceCounts.accountId })
          .from(schema.deviceCounts)
          .where(
            and(
              eq(schema.deviceCounts.period, period),
              gte(schema.deviceCounts.windowEnd, periodEnd(period)),
            ),
          )
      ).map((r) => r.accountId),
    );
    const missing = candidates.filter((id) => !complete.has(id));
    if (missing.length === 0) return { period, accounts: [] };
    return this.count(period, { accountIds: missing }, now);
  }

  async list(q: {
    accountId?: string | undefined;
    period?: string | undefined;
    limit: number;
  }): Promise<DeviceCountView[]> {
    const where: SQL[] = [];
    if (q.accountId) where.push(eq(schema.deviceCounts.accountId, q.accountId));
    if (q.period) where.push(eq(schema.deviceCounts.period, q.period));
    const rows = await this.db
      .select()
      .from(schema.deviceCounts)
      .where(and(...where))
      .orderBy(desc(schema.deviceCounts.period), asc(schema.deviceCounts.accountId))
      .limit(q.limit);
    return rows.map(deviceCountView);
  }

  private async countAccount(
    tx: MonitoreoTx,
    accountId: string,
    period: string,
    windowEnd: Date,
    now: Date,
  ): Promise<{ accountId: string; count: number; emitted: boolean }> {
    const rows = await tx.select().from(schema.agents).where(eq(schema.agents.accountId, accountId));
    const input: AgentForCount[] = rows.map((a) => ({
      agentId: a.id,
      rmmAgentId: a.rmmAgentId,
      hostname: a.hostname,
      firstSeenAt: a.createdAt,
      lastSeenAt: a.lastSeenAt,
      countedForBilling: a.countedForBilling,
      retiredAt: a.retiredAt,
    }));
    const { count, agents } = countDevices(input, windowEnd, this.env.DEVICE_ACTIVE_DAYS);
    const hash = payloadHash(
      count,
      agents.map((a) => a.agentId),
    );
    const stored: schema.CountedAgent[] = agents.map((a) => ({
      agentId: a.agentId,
      rmmAgentId: a.rmmAgentId,
      hostname: a.hostname,
      lastSeenAt: a.lastSeenAt ? a.lastSeenAt.toISOString() : null,
      countedForBilling: a.countedForBilling,
    }));
    const set = { count, agents: stored, windowEnd, computedAt: now, payloadHash: hash, updatedAt: now };
    const changed = await tx
      .insert(schema.deviceCounts)
      .values({ accountId, period, ...set, createdAt: now })
      .onConflictDoUpdate({
        target: [schema.deviceCounts.accountId, schema.deviceCounts.period],
        set,
        setWhere: ne(schema.deviceCounts.payloadHash, hash),
      })
      .returning({ id: schema.deviceCounts.id });
    const emitted = changed.length > 0;
    if (emitted) {
      await this.outbox.enqueue(tx, ConteoEquiposMensual, {
        accountId,
        period,
        count,
        computedAt: now.toISOString(),
        windowEnd: windowEnd.toISOString(),
        agents: agents.map((a) => ({
          agentId: a.agentId,
          rmmAgentId: a.rmmAgentId,
          hostname: a.hostname.slice(0, 120),
          ...(a.lastSeenAt ? { lastSeenAt: a.lastSeenAt.toISOString() } : {}),
          countedForBilling: a.countedForBilling,
        })),
      });
    } else {
      // same count and agents over a longer window (a month counted while in progress, counted again later): the row
      // now covers that window, without an event (N15), so the catch-up no longer selects it
      await tx
        .update(schema.deviceCounts)
        .set({ agents: stored, windowEnd, computedAt: now, updatedAt: now })
        .where(
          and(
            eq(schema.deviceCounts.accountId, accountId),
            eq(schema.deviceCounts.period, period),
            lt(schema.deviceCounts.windowEnd, windowEnd),
          ),
        );
    }
    return { accountId, count, emitted };
  }

  private async accountsWithAgents(): Promise<string[]> {
    const rows = await this.db
      .selectDistinct({ accountId: schema.agents.accountId })
      .from(schema.agents)
      .where(isNotNull(schema.agents.accountId))
      .orderBy(asc(schema.agents.accountId));
    return rows.map((r) => r.accountId).filter((a): a is string => a !== null);
  }
}
