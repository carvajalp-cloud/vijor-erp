import { Inject, Injectable } from "@nestjs/common";
import { DB, LOGGER, type Logger } from "@vijor/service-kit";
import { type AnyColumn, type SQL, and, eq, gte, inArray, isNotNull, like, lt, or, sql } from "drizzle-orm";

import {
  type KpiReport,
  firstResponseMinutes,
  firstResponseStats,
  hoursStats,
  isEndpoint,
  ratio,
  slaPct,
  visitHours,
} from "../domain/kpi.js";
import { periodEnd, periodStart, quotaPeriod } from "../domain/quota.js";
import { addDays } from "../domain/time.js";
import type { SlaBreachView } from "../http/views.js";
import * as schema from "../infrastructure/db/index.js";

import type { MesaTx } from "./agenda.service.js";
import { SlaService, type TicketRow } from "./sla.service.js";
import type { MesaDb } from "./support.js";

/** C10: accounts whose company starts with this are test fixtures. */
const TEST_PREFIX = "TEST ";
const BREACH_LIMIT = 500;
const BREACH_DEFAULT_DAYS = 90;

export interface KpiOptions {
  includeSimulated?: boolean | undefined;
  includeTest?: boolean | undefined;
}

/** The Panamá month before `now` (the default of `GET /stats/kpis` and the period the monthly snapshot freezes). */
export function previousPeriod(now: Date): string {
  return quotaPeriod(new Date(periodStart(quotaPeriod(now)).getTime() - 1));
}

/**
 * KPI data capture (A1, D31, §5.5): computed on read from mesa's own tables, plus a monthly snapshot
 * that freezes the point-in-time values; the breach record of an account (`GET /sla-breaches`).
 * Read-only: no event, no consumer, no call to another service.
 */
@Injectable()
export class KpiService {
  constructor(
    @Inject(DB) private readonly db: MesaDb,
    @Inject(SlaService) private readonly sla: SlaService,
    @Inject(LOGGER) private readonly log: Logger,
  ) {}

  /** The report of a Panamá month as of `now` (source "live"). */
  async compute(tx: MesaTx, period: string, now: Date, opts: KpiOptions = {}): Promise<KpiReport> {
    const start = periodStart(period);
    const end = periodEnd(period);
    const testIds = new Set(
      (await tx.select({ id: schema.accountRm.accountId }).from(schema.accountRm).where(like(schema.accountRm.company, `${TEST_PREFIX}%`))).map((r) => r.id),
    );
    const isTest = (accountId: string | null): boolean => accountId !== null && testIds.has(accountId);
    const inPeriod = (col: AnyColumn) => and(gte(col, start), lt(col, end));
    const rows = await tx
      .select()
      .from(schema.tickets)
      .where(or(inPeriod(schema.tickets.openedAt), inPeriod(schema.tickets.firstResponseDueAt), inPeriod(schema.tickets.onsiteDueAt)));
    const excluded = { simulatedTickets: 0, testAccountTickets: 0 };
    const kept: TicketRow[] = [];
    for (const t of rows) {
      if (!opts.includeSimulated && t.slaState.simulated === true) excluded.simulatedTickets++;
      else if (!opts.includeTest && isTest(t.accountId)) excluded.testAccountTickets++;
      else kept.push(t);
    }
    const within = (d: Date | null): boolean => d !== null && d >= start && d < end;

    // Tickets per contracted user: soporte contracts overlapping the period, the latest one per account.
    const contracts = (await tx.select().from(schema.contractRm).where(eq(schema.contractRm.kind, "soporte"))).filter(
      (c) => c.startAt < end && (c.effectiveEndAt ?? c.endAt) > start && (opts.includeTest || !testIds.has(c.accountId)),
    );
    const latest = new Map<string, (typeof contracts)[number]>();
    for (const c of contracts) {
      const prev = latest.get(c.accountId);
      if (!prev || c.startAt > prev.startAt) latest.set(c.accountId, c);
    }
    const opened = kept.filter((t) => within(t.openedAt) && !t.slaExempt);
    const perUser = opened.filter((t) => t.accountId !== null && latest.has(t.accountId)).length;
    const users = [...latest.values()].reduce((sum, c) => sum + c.users, 0);

    const cal = await this.sla.calendar(tx);
    const minutes = opened
      .map((t) => firstResponseMinutes({ clockStartsAt: t.slaClockStartsAt, openedAt: t.openedAt, firstResponseAt: t.firstResponseAt, pausedMinutes: t.pausedMinutes }, cal))
      .filter((m): m is number => m !== null);

    const respuesta = kept.filter((t) => within(t.firstResponseDueAt) && !t.slaExempt && t.contractId !== null);
    const sitio = kept.filter((t) => within(t.onsiteDueAt) && t.slaState.onsiteDeferredByCustomer !== true);
    const r = { eligible: respuesta.length, met: respuesta.filter((t) => !t.slaState.breached?.respuesta).length };
    const s = { eligible: sitio.length, met: sitio.filter((t) => !t.slaState.breached?.sitio).length };

    const activeAccounts = (await tx.select({ id: schema.accountRm.accountId }).from(schema.accountRm).where(eq(schema.accountRm.status, "activo")))
      .map((a) => a.id)
      .filter((id) => opts.includeTest || !testIds.has(id));
    const equipment =
      activeAccounts.length > 0
        ? await tx
            .select({ type: schema.equipment.type })
            .from(schema.equipment)
            .where(and(eq(schema.equipment.status, "activo"), inArray(schema.equipment.accountId, activeAccounts)))
        : [];
    const endpoints = equipment.filter((e) => isEndpoint(e.type)).length;
    const technicians = (await tx.select({ id: schema.technicians.id }).from(schema.technicians).where(eq(schema.technicians.active, true))).length;

    const visits = await tx
      .select()
      .from(schema.visits)
      .where(and(eq(schema.visits.status, "hecha"), inArray(schema.visits.kind, ["soporte", "preventiva"]), eq(schema.visits.period, period)));
    const hours = visits
      .filter((v) => opts.includeTest || !isTest(v.accountId))
      .map((v) => visitHours(v.checkinAt, v.checkoutAt))
      .filter((h): h is number => h !== null);

    return {
      period,
      source: "live",
      generatedAt: now.toISOString(),
      ticketsPerUser: { tickets: perUser, users, value: ratio(perUser, users) },
      firstResponse: firstResponseStats(minutes),
      slaMet: { respuesta: r, sitio: s, pct: slaPct(r, s) },
      endpointsPerTechnician: { endpoints, technicians, value: ratio(endpoints, technicians), asOf: now.toISOString() },
      hoursPerVisit: hoursStats(hours),
      excluded,
    };
  }

  /** `GET /stats/kpis`: the snapshot of a closed period when one exists (default read only), else computed now. */
  async report(tx: MesaTx, period: string | undefined, now: Date, opts: KpiOptions = {}): Promise<KpiReport> {
    const p = period ?? previousPeriod(now);
    const closed = periodEnd(p) <= now;
    if (closed && !opts.includeSimulated && !opts.includeTest) {
      const [snap] = await tx.select().from(schema.kpiSnapshots).where(eq(schema.kpiSnapshots.period, p));
      if (snap) return { ...snap.report, source: "snapshot" };
    }
    return this.compute(tx, p, now, opts);
  }

  /** Hourly maintenance (Panamá days 1–7): freezes the previous period once (idempotent). True when a snapshot was written. */
  async snapshotPrevious(now: Date): Promise<boolean> {
    const period = previousPeriod(now);
    return this.db.transaction(async (tx) => {
      const [existing] = await tx.select({ period: schema.kpiSnapshots.period }).from(schema.kpiSnapshots).where(eq(schema.kpiSnapshots.period, period));
      if (existing) return false;
      const report = await this.compute(tx, period, now);
      const inserted = await tx
        .insert(schema.kpiSnapshots)
        .values({ period, computedAt: now, report: { ...report, source: "snapshot" }, createdAt: now, updatedAt: now })
        .onConflictDoNothing()
        .returning({ period: schema.kpiSnapshots.period });
      if (inserted.length > 0) this.log.info({ period }, "KPI snapshot written");
      return inserted.length > 0;
    });
  }

  /** `GET /sla-breaches`: the recorded breaches (newest first, ≤ 500) from `tickets.sla_state.breached`. */
  async breaches(
    tx: MesaTx,
    q: { accountId?: string | undefined; from?: Date | undefined; to?: Date | undefined; includeSimulated?: boolean | undefined },
    now: Date,
  ): Promise<SlaBreachView[]> {
    const from = q.from ?? addDays(now, -BREACH_DEFAULT_DAYS);
    const to = q.to ?? now;
    const st = schema.tickets.slaState;
    const f = from.toISOString();
    const t = to.toISOString();
    const conds: SQL[] = [
      sql`(((${st}->'breached'->>'respuesta') >= ${f} and (${st}->'breached'->>'respuesta') <= ${t}) or ((${st}->'breached'->>'sitio') >= ${f} and (${st}->'breached'->>'sitio') <= ${t}))`,
    ];
    if (q.accountId) conds.push(eq(schema.tickets.accountId, q.accountId));
    else conds.push(isNotNull(schema.tickets.accountId));
    const rows = await tx
      .select()
      .from(schema.tickets)
      .where(and(...conds))
      .limit(BREACH_LIMIT * 2);
    const out: SlaBreachView[] = [];
    for (const row of rows) {
      const simulated = row.slaState.simulated === true;
      if (simulated && !q.includeSimulated) continue;
      for (const kind of ["respuesta", "sitio"] as const) {
        const at = row.slaState.breached?.[kind];
        if (!at || at < f || at > t) continue;
        const due = (kind === "respuesta" ? row.firstResponseDueAt : row.onsiteDueAt) ?? new Date(at);
        out.push({
          ticketId: row.id,
          number: row.number,
          kind,
          dueAt: due.toISOString(),
          breachedAt: new Date(at).toISOString(),
          period: quotaPeriod(due),
          published: !(row.slaState.unpublished ?? []).includes(kind),
          simulated,
        });
      }
    }
    return out.sort((a, b) => b.breachedAt.localeCompare(a.breachedAt)).slice(0, BREACH_LIMIT);
  }
}
