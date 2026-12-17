import { Inject, Injectable } from "@nestjs/common";
import { DB, ENV, JobsService, LOGGER, type Logger } from "@vijor/service-kit";
import { and, asc, eq, gt, inArray, isNull, lte } from "drizzle-orm";

import type { MesaEnv } from "../app.module.js";
import { quotaPeriod } from "../domain/quota.js";
import { OPEN_STATUSES } from "../domain/ticket.js";
import { toPanama } from "../domain/time.js";
import type { SweepResult } from "../http/views.js";
import * as schema from "../infrastructure/db/index.js";
import { safely } from "../infrastructure/jobs.js";

import { ClaimsService } from "./claims.service.js";
import { KpiService } from "./kpi.service.js";
import { PreventiveService } from "./preventive.service.js";
import { SecurityService } from "./security.service.js";
import { SlaService } from "./sla.service.js";
import type { MesaDb } from "./support.js";
import { TicketsService } from "./tickets.service.js";
import { VisitsService } from "./visits.service.js";

const MINUTE_MS = 60_000;
const SWEEP_BATCH = 50;
const POISON_RETRY_MS = 5 * MINUTE_MS;
/** Panamá days of the month on which the hourly maintenance catches up the preventive visits (F7.1). */
const PREVENTIVE_CATCH_UP_DAYS = 7;
/** BullMQ cron of the monthly preventive run: 06:30 Panamá on day 1 (server time is UTC). */
export const PREVENTIVE_CRON = "30 11 1 * *";
/** A2: BullMQ repeatable of the customer-claim watch (every 15 minutes). */
export const CLAIMS_WATCH_CRON = "*/15 * * * *";

/**
 * The in-process loops of mesa (§7, decision 14, N6): the 60-s SLA and check-in sweep that always
 * runs (Redis only adds precision), the hourly maintenance (preventive catch-up, scheduler
 * re-registration) and the boot re-scheduling of the delayed jobs. Timers live in `MesaJobs`.
 */
@Injectable()
export class MaintenanceService {
  private lastSweep: Date | null = null;
  private sweeping = false;

  constructor(
    @Inject(DB) private readonly db: MesaDb,
    @Inject(SlaService) private readonly sla: SlaService,
    @Inject(VisitsService) private readonly visits: VisitsService,
    @Inject(PreventiveService) private readonly preventive: PreventiveService,
    @Inject(SecurityService) private readonly security: SecurityService,
    @Inject(KpiService) private readonly kpi: KpiService,
    @Inject(ClaimsService) private readonly claims: ClaimsService,
    @Inject(JobsService) private readonly jobs: JobsService,
    @Inject(ENV) private readonly env: MesaEnv,
    @Inject(TicketsService) private readonly tickets: TicketsService,
    @Inject(LOGGER) private readonly log: Logger,
  ) {}

  get lastSweepAt(): Date | null {
    return this.lastSweep;
  }

  /**
   * Tickets with `next_sla_check_at <= now` and visits past their check-in grace, 50 of each, one
   * short transaction per row (`FOR UPDATE` inside). A failing ticket is retried in 5 minutes.
   */
  async sweep(now = new Date(), opts: { simulated?: boolean | undefined } = {}): Promise<SweepResult> {
    const result: SweepResult = {
      at: now.toISOString(),
      evaluated: 0,
      escalated: 0,
      breached: 0,
      watched: 0,
      alerted: 0,
      securityNotices: 0,
      extraVisitsExpired: 0,
      claimNotices: 0,
    };
    const due = await this.db
      .select({ id: schema.tickets.id })
      .from(schema.tickets)
      .where(lte(schema.tickets.nextSlaCheckAt, now))
      .orderBy(asc(schema.tickets.nextSlaCheckAt))
      .limit(SWEEP_BATCH);
    for (const { id } of due) {
      try {
        const r = await this.db.transaction((tx) => this.sla.evaluate(tx, id, now, { simulated: opts.simulated }));
        if (!r) continue;
        result.evaluated++;
        result.escalated += r.escalated.length;
        result.breached += r.breached.length;
      } catch (err) {
        this.log.error({ err, ticketId: id }, "SLA evaluation failed; retried in 5 minutes");
        await this.db
          .update(schema.tickets)
          .set({ nextSlaCheckAt: new Date(Date.now() + POISON_RETRY_MS) })
          .where(eq(schema.tickets.id, id))
          .catch((e: unknown) => this.log.error({ err: e, ticketId: id }, "could not postpone the SLA check"));
      }
    }
    const graceMs = this.env.MESA_CHECKIN_GRACE_MIN * MINUTE_MS;
    const watch = await this.db
      .select({ id: schema.visits.id })
      .from(schema.visits)
      .where(
        and(
          inArray(schema.visits.kind, ["soporte", "preventiva"]),
          inArray(schema.visits.status, ["confirmada", "en_camino"]),
          isNull(schema.visits.checkinAt),
          isNull(schema.visits.sinCheckinAlertedAt),
          lte(schema.visits.scheduledAt, new Date(now.getTime() - graceMs)),
        ),
      )
      .orderBy(asc(schema.visits.scheduledAt))
      .limit(SWEEP_BATCH);
    for (const { id } of watch) {
      try {
        const w = await this.db.transaction((tx) => this.visits.watch(tx, id, now, { simulated: opts.simulated }));
        result.watched++;
        if (w.alerted) result.alerted++;
      } catch (err) {
        this.log.error({ err, visitId: id }, "check-in watch failed");
      }
    }
    // A1 (§5.2.5): the stages of the 72-hour clock of open security incidents.
    const security = await this.db
      .select({ id: schema.securityIncidents.ticketId })
      .from(schema.securityIncidents)
      .where(and(eq(schema.securityIncidents.status, "abierto"), lte(schema.securityIncidents.nextCheckAt, now)))
      .orderBy(asc(schema.securityIncidents.nextCheckAt))
      .limit(SWEEP_BATCH);
    for (const { id } of security) {
      try {
        const r = await this.db.transaction((tx) => this.security.evaluate(tx, id, now, { simulated: opts.simulated }));
        result.securityNotices += r?.emitted.length ?? 0;
      } catch (err) {
        this.log.error({ err, ticketId: id }, "security clock evaluation failed; retried in 5 minutes");
        await this.db
          .update(schema.securityIncidents)
          .set({ nextCheckAt: new Date(Date.now() + POISON_RETRY_MS) })
          .where(eq(schema.securityIncidents.ticketId, id))
          .catch((e: unknown) => this.log.error({ err: e, ticketId: id }, "could not postpone the security check"));
      }
    }
    // A1 (§5.4): extra visits whose quote was sent and not accepted before the deadline are cancelled.
    const expired = await this.db
      .select({ id: schema.visits.id })
      .from(schema.visits)
      .where(
        and(
          eq(schema.visits.billableExtra, true),
          inArray(schema.visits.status, ["confirmada", "en_camino"]),
          eq(schema.visits.extraQuoteStatus, "enviada"),
          lte(schema.visits.extraQuoteValidUntil, now),
        ),
      )
      .orderBy(asc(schema.visits.extraQuoteValidUntil))
      .limit(SWEEP_BATCH);
    for (const { id } of expired) {
      try {
        const r = await this.db.transaction((tx) => this.visits.expireExtraVisit(tx, id, now));
        if (r?.expired) result.extraVisitsExpired++;
      } catch (err) {
        this.log.error({ err, visitId: id }, "extra-visit expiry failed");
      }
    }
    // A2: the 10-business-day clock of open customer claims (each stage once)
    try {
      result.claimNotices = await this.claims.watchDue(now, opts);
    } catch (err) {
      this.log.error({ err }, "claim watch failed");
    }
    this.lastSweep = new Date();
    return result;
  }

  /** The 60-s loop (never overlaps itself). */
  async tick(): Promise<void> {
    if (this.sweeping) return;
    this.sweeping = true;
    try {
      const r = await this.sweep(new Date());
      if (r.escalated + r.breached + r.alerted > 0) this.log.info(r, "SLA sweep recorded decisions");
    } catch (err) {
      this.log.error({ err }, "SLA sweep failed");
    } finally {
      this.sweeping = false;
    }
  }

  /** Hourly: on Panamá days 1–7 the previous period's KPI snapshot (A1) and the preventive catch-up; scheduler re-registration. */
  async hourly(now = new Date()): Promise<void> {
    this.registerSchedulers();
    // Plan A: resolved tickets without customer reply close on their own after 7 days
    try {
      const closed = await this.db.transaction((tx) => this.tickets.autoCloseResolved(tx, now));
      if (closed > 0) this.log.info({ closed }, "resolved tickets closed automatically");
    } catch (err) {
      this.log.error({ err }, "automatic close of resolved tickets failed");
    }
    if (toPanama(now).day > PREVENTIVE_CATCH_UP_DAYS) return;
    // A1 (D31): freeze the previous period's KPIs once, before the preventive catch-up.
    try {
      await this.kpi.snapshotPrevious(now);
    } catch (err) {
      this.log.error({ err }, "KPI snapshot failed");
    }
    try {
      await this.preventive.run(quotaPeriod(now), now);
    } catch (err) {
      this.log.error({ err }, "preventive catch-up failed");
    }
  }

  registerSchedulers(): void {
    if (!this.jobs.enabled) return;
    safely(this.log, "preventive-visits-monthly scheduler", () => this.jobs.every("preventive-visits-monthly", PREVENTIVE_CRON));
    // A2: an extra look at the customer claims every 15 minutes (the 60-s sweep already decides; Redis only adds a check)
    safely(this.log, "claims-watch scheduler", () => this.jobs.every("claims-watch", CLAIMS_WATCH_CRON));
  }

  /** F3.10 boot: re-schedules the delayed jobs of open tickets and future check-in watches (deterministic ids → no duplicates). */
  async rescheduleAll(now = new Date()): Promise<{ tickets: number; watches: number }> {
    if (!this.jobs.enabled) return { tickets: 0, watches: 0 };
    return this.db.transaction(async (tx) => {
      const rows = await tx
        .select()
        .from(schema.tickets)
        .where(and(inArray(schema.tickets.status, [...OPEN_STATUSES]), gt(schema.tickets.nextSlaCheckAt, now)))
        .limit(1000);
      const cal = await this.sla.calendar(tx);
      const policyOf = await this.sla.policyResolver(tx, rows);
      for (const t of rows) this.sla.schedule(t, { cal, policy: policyOf(t) });
      const graceMs = this.env.MESA_CHECKIN_GRACE_MIN * MINUTE_MS;
      const future = await tx
        .select({ id: schema.visits.id, scheduledAt: schema.visits.scheduledAt })
        .from(schema.visits)
        .where(
          and(
            inArray(schema.visits.kind, ["soporte", "preventiva"]),
            inArray(schema.visits.status, ["confirmada", "en_camino"]),
            isNull(schema.visits.checkinAt),
            isNull(schema.visits.sinCheckinAlertedAt),
            gt(schema.visits.scheduledAt, new Date(now.getTime() - graceMs)),
          ),
        )
        .limit(1000);
      for (const v of future) this.visits.scheduleWatch(v.id, v.scheduledAt);
      return { tickets: rows.length, watches: future.length };
    });
  }

  /** At boot (not in tests): one sweep, the re-scheduling, then the hourly work. Never throws. */
  async boot(): Promise<void> {
    await this.tick();
    try {
      const r = await this.rescheduleAll();
      if (r.tickets + r.watches > 0) this.log.info(r, "delayed jobs re-scheduled at boot");
    } catch (err) {
      this.log.error({ err }, "boot re-scheduling failed");
    }
    await this.hourly();
  }
}
