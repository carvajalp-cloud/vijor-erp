import { Inject, Injectable } from "@nestjs/common";
import { PeriodoCerrado, PeriodoReabierto } from "@vijor/events";
import { DB, ENV, LOGGER, type Logger, OutboxWriter } from "@vijor/service-kit";
import { and, eq, sql } from "drizzle-orm";

import { canClose, canReopen } from "../domain/index.js";
import * as schema from "../infrastructure/db/index.js";

import { LagService } from "./lag.service.js";
import { type Actor, type ContaDb, type ContaEnv, fail, iso } from "./support.js";

type PeriodRow = typeof schema.periods.$inferSelect;

export interface PeriodView {
  period: string;
  status: "abierto" | "cerrado";
  closedAt?: string | undefined;
  closedBy?: string | undefined;
  closeCount: number;
  reopenedAt?: string | undefined;
  reopenReason?: string | undefined;
  entries: number;
  pendingDocuments: number;
}

/**
 * Periods = Panamá months (D9). Close per D10 (month ended, no pending document dated in it, facturacion lag 0; row
 * `FOR UPDATE` so it never interleaves with a posting holding it `FOR SHARE`), reopen per D11 (admin, reason).
 */
@Injectable()
export class PeriodsService {
  constructor(
    @Inject(DB) private readonly db: ContaDb,
    @Inject(ENV) private readonly env: ContaEnv,
    @Inject(LOGGER) private readonly log: Logger,
    @Inject(OutboxWriter) private readonly outbox: OutboxWriter,
    @Inject(LagService) private readonly lag: LagService,
  ) {}

  /** Periods with entries, rows or pending documents, newest first. */
  async list(): Promise<PeriodView[]> {
    const t = this.env.TENANT_ID;
    const res = await this.db.execute(sql`
      with ps as (
        select period from periods where tenant_id = ${t}
        union select period from journal_entries where tenant_id = ${t}
        union select period from source_documents where tenant_id = ${t} and status = 'pendiente'
      )
      select ps.period,
             p.status, p.closed_at, p.closed_by_name, p.closed_by, p.close_count, p.reopened_at, p.reopen_reason,
             (select count(*)::int from journal_entries e where e.tenant_id = ${t} and e.period = ps.period) as entries,
             (select count(*)::int from source_documents d where d.tenant_id = ${t} and d.period = ps.period and d.status = 'pendiente') as pending
      from ps left join periods p on p.tenant_id = ${t} and p.period = ps.period
      order by ps.period desc`);
    return res.rows.map((r) => ({
      period: String(r["period"]),
      status: (r["status"] as "abierto" | "cerrado" | null) ?? "abierto",
      closedAt: r["closed_at"] ? new Date(r["closed_at"] as string).toISOString() : undefined,
      closedBy: (r["closed_by_name"] as string | null) ?? (r["closed_by"] as string | null) ?? undefined,
      closeCount: Number(r["close_count"] ?? 0),
      reopenedAt: r["reopened_at"] ? new Date(r["reopened_at"] as string).toISOString() : undefined,
      reopenReason: (r["reopen_reason"] as string | null) ?? undefined,
      entries: Number(r["entries"] ?? 0),
      pendingDocuments: Number(r["pending"] ?? 0),
    }));
  }

  async closedSet(): Promise<Set<string>> {
    const rows = await this.db
      .select({ period: schema.periods.period })
      .from(schema.periods)
      .where(and(eq(schema.periods.tenantId, this.env.TENANT_ID), eq(schema.periods.status, "cerrado")));
    return new Set(rows.map((r) => r.period));
  }

  async openPeriods(): Promise<string[]> {
    return (await this.list()).filter((p) => p.status === "abierto").map((p) => p.period).sort();
  }

  /** `POST /periods/:period/close {at?}` — `at` replaces "now" for rule (a) only in dev|test (checked by the controller). */
  async close(period: string, actor: Actor, at?: Date): Promise<PeriodView> {
    const now = at ?? new Date();
    const lag = await this.lag.facturacionLag();
    const view = await this.db.transaction(async (tx) => {
      await tx.insert(schema.periods).values({ period, tenantId: this.env.TENANT_ID }).onConflictDoNothing();
      const [row] = await tx
        .select()
        .from(schema.periods)
        .where(and(eq(schema.periods.tenantId, this.env.TENANT_ID), eq(schema.periods.period, period)))
        .for("update");
      const p = row as PeriodRow;
      const [pending] = await tx
        .select({ n: sql<number>`count(*)::int` })
        .from(schema.sourceDocuments)
        .where(and(eq(schema.sourceDocuments.tenantId, this.env.TENANT_ID), eq(schema.sourceDocuments.period, period), eq(schema.sourceDocuments.status, "pendiente")));
      // an unreadable lag (NATS down, durable missing) never closes a month: nothing may be in flight (D10 c)
      const check = canClose(period, now, { status: p.status, pendingDocuments: pending?.n ?? 0, lag: lag ?? 1 });
      if (!check.ok) throw fail.conflict(check.code);
      const closedAt = new Date();
      const closeCount = p.closeCount + 1;
      await tx
        .update(schema.periods)
        .set({ status: "cerrado", closedAt, closedBy: actor.sub, closedByName: actor.name ?? null, closeCount, updatedAt: closedAt })
        .where(and(eq(schema.periods.tenantId, this.env.TENANT_ID), eq(schema.periods.period, period)));
      const [tot] = await tx
        .select({
          entries: sql<number>`count(*)::int`,
          debit: sql<string>`coalesce(sum(${schema.journalEntries.totalDebit}), 0)::numeric(14,2)::text`,
          credit: sql<string>`coalesce(sum(${schema.journalEntries.totalCredit}), 0)::numeric(14,2)::text`,
        })
        .from(schema.journalEntries)
        .where(and(eq(schema.journalEntries.tenantId, this.env.TENANT_ID), eq(schema.journalEntries.period, period)));
      await this.outbox.enqueue(
        tx,
        PeriodoCerrado,
        {
          period,
          closedAt: closedAt.toISOString(),
          closedBy: { sub: actor.sub.slice(0, 120), ...(actor.name ? { name: actor.name.slice(0, 120) } : {}) },
          entries: tot?.entries ?? 0,
          debit: { amount: tot?.debit ?? "0.00", currency: "USD" },
          credit: { amount: tot?.credit ?? "0.00", currency: "USD" },
          closeCount,
        },
        { actor: { kind: actor.sub === "system" ? "system" : "user", id: actor.sub } },
      );
      return { period, status: "cerrado" as const, closedAt: closedAt.toISOString(), closedBy: actor.name ?? actor.sub, closeCount, entries: tot?.entries ?? 0, pendingDocuments: 0 };
    });
    this.log.info({ period }, "accounting period closed");
    return view;
  }

  /** `POST /periods/:period/reopen {reason}` (admin): audited exception; late entries are never moved back. */
  async reopen(period: string, reason: string, actor: Actor): Promise<PeriodView> {
    const view = await this.db.transaction(async (tx) => {
      const [row] = await tx
        .select()
        .from(schema.periods)
        .where(and(eq(schema.periods.tenantId, this.env.TENANT_ID), eq(schema.periods.period, period)))
        .for("update");
      const check = canReopen({ status: row?.status ?? "abierto" });
      if (!check.ok || !row) throw fail.conflict("ya_abierto");
      const now = new Date();
      await tx
        .update(schema.periods)
        .set({ status: "abierto", reopenedAt: now, reopenedBy: actor.sub, reopenReason: reason, updatedAt: now })
        .where(and(eq(schema.periods.tenantId, this.env.TENANT_ID), eq(schema.periods.period, period)));
      await this.outbox.enqueue(
        tx,
        PeriodoReabierto,
        { period, reopenedAt: now.toISOString(), reopenedBy: { sub: actor.sub.slice(0, 120), ...(actor.name ? { name: actor.name.slice(0, 120) } : {}) }, reason },
        { actor: { kind: actor.sub === "system" ? "system" : "user", id: actor.sub } },
      );
      const [counts] = await tx
        .select({ n: sql<number>`count(*)::int` })
        .from(schema.journalEntries)
        .where(and(eq(schema.journalEntries.tenantId, this.env.TENANT_ID), eq(schema.journalEntries.period, period)));
      return {
        period,
        status: "abierto" as const,
        closedAt: iso(row.closedAt) ?? undefined,
        closeCount: row.closeCount,
        reopenedAt: now.toISOString(),
        reopenReason: reason,
        entries: counts?.n ?? 0,
        pendingDocuments: 0,
      };
    });
    this.log.info({ period }, "accounting period reopened");
    return view;
  }
}
