import { Inject, Injectable, NotFoundException, type OnModuleDestroy, type OnModuleInit } from "@nestjs/common";
import { AgendaCupos, VisitaConfirmada, VisitaExtraAnulada, VisitaRechazada } from "@vijor/events";
import { type AuthUser, DB, type Database, ENV, LOGGER, type Logger, OutboxWriter, type Tx } from "@vijor/service-kit";
import { and, asc, desc, eq, gte, inArray, isNull, lt, sql } from "drizzle-orm";
import { v7 as uuidv7 } from "uuid";

import type { MesaEnv } from "../app.module.js";
import {
  type CalendarConfig,
  DEFAULT_CALENDAR,
  HOLIDAYS_SEEDED_UNTIL_KEY,
  calendarConfigSchema,
  candidateSlots,
  freeSlots,
  holidayStatus,
  holidaysToSeed,
} from "../domain/agenda.js";
import { PANAMA_HOLIDAYS } from "../domain/holidays-pa.js";
import { quotaPeriod } from "../domain/quota.js";
import { STANDARD_POLICY } from "../domain/sla.js";
import { addDays } from "../domain/time.js";
import { type VisitKind, visitTransition } from "../domain/visit.js";
import * as schema from "../infrastructure/db/index.js";

type Db = Database<typeof schema>;
export type MesaTx = Tx<typeof schema>;
export type VisitRow = typeof schema.visits.$inferSelect;

/**
 * `mesa_settings` key written once at the first Phase-3 boot (replay cutover, N2). Phase 8: the monitoreo cutover is
 * no longer created; an existing `monitoreo_events_since` row is left in place, unused.
 */
export const SETTING_WHATSAPP_TICKETS_SINCE = "whatsapp_tickets_since";

export interface ListFreeOpts {
  /** preventa (or omitted) keeps the calendar notice; soporte and preventiva use `earliest` instead. */
  kind?: VisitKind | undefined;
  earliest?: Date | undefined;
  /** Exclusive end, may go beyond the horizon (preventive booking for a period, N38). */
  until?: Date | undefined;
}

export interface ReserveInput {
  visitRequestId?: string | undefined;
  leadId?: string | undefined;
  accountId?: string | undefined;
  ticketId?: string | undefined;
  ticketNumber?: string | undefined;
  siteId?: string | undefined;
  siteName?: string | undefined;
  customerWhatsapp?: string | undefined;
  contactName?: string | undefined;
  kind: VisitKind;
  wantedAt?: Date | undefined;
  earliest?: Date | undefined;
  until?: Date | undefined;
  address: string;
  durationMin: number;
  billableExtra?: boolean | undefined;
  /** Quota bucket; defaults to the Panamá month of the slot for soporte/preventiva (null for preventa). */
  period?: string | undefined;
  /** Envelope correlation of the events (C3: a ticket visit passes the ticket's correlation id). */
  correlationId?: string | undefined;
  causationId?: string | undefined;
}
export type ReserveResult =
  | { ok: true; visitId: string; startAt: Date; technicianId: string; technicianName: string }
  | { ok: false; reason: "sin_cupo"; nextAvailableAt?: Date | undefined };
export type CancelVisitResult = { ok: true; visit: VisitRow } | { ok: false; code: "not_found" | "already_done" | "visit_closed" };

const SNAPSHOT_EVERY_MS = 15 * 60 * 1000;
const PG_UNIQUE_VIOLATION = "23505";

function isUniqueViolation(err: unknown): boolean {
  const e = err as { code?: string; cause?: { code?: string } };
  return e?.code === PG_UNIQUE_VIOLATION || e?.cause?.code === PG_UNIQUE_VIOLATION;
}

/**
 * The technician agenda (data-model.md: TECHNICIAN, BUSINESS_CALENDAR, HOLIDAY,
 * TECH_SLOT, VISIT). Rules live in domain/agenda.ts; this service only loads,
 * writes and publishes. Every public method takes the caller's transaction so a
 * consumer's inbox row, the reservation and the outbox event commit together.
 * Phase 3: support and preventive visits share the same capacity (single technician,
 * decision 25) with their own notice; a reservation without a visit request never emits
 * `mesa.visita.rechazada` (trap #12).
 */
@Injectable()
export class AgendaService implements OnModuleInit, OnModuleDestroy {
  private timer: NodeJS.Timeout | undefined;

  constructor(
    @Inject(DB) private readonly db: Db,
    @Inject(OutboxWriter) private readonly outbox: OutboxWriter,
    @Inject(LOGGER) private readonly log: Logger,
    @Inject(ENV) private readonly env: MesaEnv,
  ) {}

  async onModuleInit() {
    await this.db.transaction((tx) => this.ensureDefaults(tx));
    if (this.env.ENV_NAME === "test") return;
    await this.db.transaction((tx) => this.publishSnapshot(tx)).catch((err: unknown) => this.log.error({ err }, "initial agenda snapshot failed"));
    this.timer = setInterval(() => {
      void this.db.transaction((tx) => this.publishSnapshot(tx)).catch((err: unknown) => this.log.error({ err }, "agenda snapshot failed"));
    }, SNAPSHOT_EVERY_MS);
    this.timer.unref();
  }

  onModuleDestroy() {
    if (this.timer) clearInterval(this.timer);
  }

  /**
   * Calendar, Panamá holidays and the Phase-1 technician exist even before `db:seed`; Phase 3
   * adds the `estandar` SLA policy, the replay cutovers (N2), the default technician's e-mail
   * (N42) and the N28 back-fills of `visits.technician_id` / `visits.period`. Idempotent, every boot.
   * Each static holiday is seeded once (`mesa_settings.holidays_seeded_until`): a holiday the admin
   * deleted stays deleted after a reboot (decision 26).
   */
  async ensureDefaults(tx: MesaTx, now = new Date()): Promise<void> {
    const cal = await tx.query.businessCalendar.findFirst();
    if (!cal) await tx.insert(schema.businessCalendar).values({ weekly: DEFAULT_CALENDAR, createdBy: "system", updatedBy: "system" });
    await this.seedHolidays(tx, now);
    const tech = await tx.query.technicians.findFirst({ where: eq(schema.technicians.active, true) });
    if (!tech) await tx.insert(schema.technicians).values({ name: this.env.MESA_DEFAULT_TECHNICIAN, createdBy: "system", updatedBy: "system" });

    await tx
      .insert(schema.slaPolicies)
      .values({
        code: STANDARD_POLICY.code,
        responseMinutes: STANDARD_POLICY.responseMin,
        onsiteNextBusinessDay: STANDARD_POLICY.onsiteNextBusinessDay,
        escalateAtMinutes1: STANDARD_POLICY.escalateAt[0] ?? 60,
        escalateAtMinutes2: STANDARD_POLICY.escalateAt[1] ?? 90,
        createdBy: "system",
        updatedBy: "system",
      })
      .onConflictDoNothing({ target: [schema.slaPolicies.tenantId, schema.slaPolicies.code] });
    await tx
      .insert(schema.mesaSettings)
      .values({ key: SETTING_WHATSAPP_TICKETS_SINCE, value: now.toISOString() })
      .onConflictDoNothing();
    await this.ensureDefaultTechnicianEmail(tx, now);
    await tx.execute(
      sql`update visits set technician_id = s.technician_id from tech_slots s where visits.slot_id = s.id and visits.technician_id is null`,
    );
    await tx.execute(
      sql`update visits set period = to_char(scheduled_at at time zone 'America/Panama', 'YYYY-MM') where period is null and kind <> 'preventa'`,
    );
    const last = await tx.query.holidays.findFirst({ orderBy: [desc(schema.holidays.day)] });
    const horizon = holidayStatus(last?.day ?? null, now);
    if (horizon.holidayWarning) {
      this.log.warn({ holidaysUntil: horizon.holidaysUntil }, "fewer than 183 days of holidays left: add next year's with POST /api/v1/holidays");
    }
  }

  /**
   * Inserts the entries of holidays-pa.ts after the stored seed mark (the whole list on the first
   * boot) and moves the mark to the last one. Holiday edits go through `CalendarService` (POST/DELETE
   * /holidays), which re-plans the open tickets; the boot never re-inserts what an admin removed.
   */
  private async seedHolidays(tx: MesaTx, now: Date): Promise<void> {
    const [mark] = await tx.select().from(schema.mesaSettings).where(eq(schema.mesaSettings.key, HOLIDAYS_SEEDED_UNTIL_KEY));
    const value = mark?.value;
    const stored = typeof value === "string" ? value : null;
    const plan = holidaysToSeed(PANAMA_HOLIDAYS, stored);
    if (plan.rows.length > 0) {
      await tx
        .insert(schema.holidays)
        .values(plan.rows.map((h) => ({ day: h.day, name: h.name })))
        .onConflictDoNothing();
    }
    if (plan.seededUntil !== null && plan.seededUntil !== stored) {
      await tx
        .insert(schema.mesaSettings)
        .values({ key: HOLIDAYS_SEEDED_UNTIL_KEY, value: plan.seededUntil })
        .onConflictDoUpdate({ target: schema.mesaSettings.key, set: { value: plan.seededUntil, updatedAt: now } });
    }
  }

  /** The first active technician gets lower(MESA_DEFAULT_TECHNICIAN_EMAIL) when it has none and no other row holds it. */
  private async ensureDefaultTechnicianEmail(tx: MesaTx, now: Date): Promise<void> {
    const email = this.env.MESA_DEFAULT_TECHNICIAN_EMAIL?.trim().toLowerCase();
    if (!email) return;
    const first = await this.technician(tx);
    if (first.email !== null) return;
    const holder = await tx.query.technicians.findFirst({ where: eq(schema.technicians.email, email) });
    if (holder) return;
    await tx
      .update(schema.technicians)
      .set({ email, updatedAt: now, updatedBy: "system" })
      .where(and(eq(schema.technicians.id, first.id), isNull(schema.technicians.email)));
  }

  async calendar(tx: MesaTx): Promise<{ cfg: CalendarConfig; holidays: Set<string>; holidayList: { day: string; name: string }[] }> {
    const row = await tx.query.businessCalendar.findFirst();
    const cfg = row ? calendarConfigSchema.parse(row.weekly) : DEFAULT_CALENDAR;
    const holidayList = await tx.query.holidays.findMany({ orderBy: [asc(schema.holidays.day)] });
    return { cfg, holidays: new Set(holidayList.map((h) => h.day)), holidayList };
  }

  async updateCalendar(tx: MesaTx, cfg: CalendarConfig, actor: AuthUser | undefined): Promise<CalendarConfig> {
    const row = await tx.query.businessCalendar.findFirst();
    if (!row) throw new NotFoundException("calendar not initialised");
    await tx
      .update(schema.businessCalendar)
      .set({ weekly: cfg, updatedAt: new Date(), updatedBy: actor?.sub ?? "system" })
      .where(eq(schema.businessCalendar.id, row.id));
    await this.publishSnapshot(tx);
    return cfg;
  }

  async technician(tx: MesaTx) {
    const tech = await tx.query.technicians.findFirst({ where: eq(schema.technicians.active, true), orderBy: [asc(schema.technicians.createdAt)] });
    if (!tech) throw new NotFoundException("no active technician");
    return tech;
  }

  /**
   * Free slots of the technician. Without `kind` (or preventa) it is the pre-sale list the
   * public site may offer (calendar notice, horizon); soporte/preventiva drop the notice and
   * start at `earliest`; `until` may reach beyond the horizon.
   */
  async listFree(tx: MesaTx, now = new Date(), opts: ListFreeOpts = {}) {
    const { cfg, holidays } = await this.calendar(tx);
    const tech = await this.technician(tx);
    const noticeHours = opts.kind === undefined || opts.kind === "preventa" ? cfg.minNoticeHours : 0;
    const candidates = candidateSlots(cfg, holidays, now, { noticeHours, earliest: opts.earliest, until: opts.until });
    const horizonEnd = addDays(now, cfg.horizonDays + 1);
    const queryEnd = opts.until && opts.until > horizonEnd ? opts.until : horizonEnd;
    const occupied = await tx
      .select({ startAt: schema.techSlots.startAt })
      .from(schema.techSlots)
      .where(and(eq(schema.techSlots.technicianId, tech.id), gte(schema.techSlots.startAt, now), lt(schema.techSlots.startAt, queryEnd)));
    return {
      cfg,
      technician: tech,
      from: now,
      to: opts.until ?? addDays(now, cfg.horizonDays),
      slots: freeSlots(
        candidates,
        occupied.map((o) => o.startAt),
      ),
    };
  }

  /**
   * Reserves a slot (a ventas visit request, or a ticket's support/preventive visit). The
   * unique index (technician, start) is the last guard against a race; it fires inside a
   * savepoint so the caller's transaction (inbox row included) survives. A failure answers
   * `mesa.visita.rechazada` only for a visit request (the event requires its id).
   */
  async reserve(tx: MesaTx, input: ReserveInput, now = new Date()): Promise<ReserveResult> {
    const free = await this.listFree(tx, now, { kind: input.kind, ...(input.earliest ? { earliest: input.earliest } : {}), ...(input.until ? { until: input.until } : {}) });
    const startAt = input.wantedAt ?? free.slots[0];
    const isFree = startAt !== undefined && free.slots.some((s) => s.getTime() === startAt.getTime());
    const envelope = {
      ...(input.correlationId ? { correlationId: input.correlationId } : {}),
      ...(input.causationId ? { causationId: input.causationId } : {}),
    };
    const reject = async (nextAvailableAt: Date | undefined): Promise<ReserveResult> => {
      if (input.visitRequestId) {
        await this.outbox.enqueue(
          tx,
          VisitaRechazada,
          { visitRequestId: input.visitRequestId, reason: "sin_cupo", ...(nextAvailableAt ? { nextAvailableAt: nextAvailableAt.toISOString() } : {}) },
          envelope,
        );
      }
      return { ok: false, reason: "sin_cupo", ...(nextAvailableAt ? { nextAvailableAt } : {}) };
    };
    if (!startAt || !isFree) {
      return reject(free.slots.find((s) => s.getTime() !== startAt?.getTime()));
    }
    const period = input.period ?? (input.kind === "preventa" ? null : quotaPeriod(startAt));
    let visitId: string | undefined;
    try {
      await tx.transaction(async (sp) => {
        const [slot] = await sp
          .insert(schema.techSlots)
          .values({
            technicianId: free.technician.id,
            startAt,
            durationMin: input.durationMin,
            kind: input.kind,
            status: "reservado",
            createdBy: "system",
            updatedBy: "system",
          })
          .returning({ id: schema.techSlots.id });
        const [visit] = await sp
          .insert(schema.visits)
          .values({
            slotId: slot!.id,
            scheduledAt: startAt,
            visitRequestId: input.visitRequestId ?? null,
            leadId: input.leadId ?? null,
            accountId: input.accountId ?? null,
            ticketId: input.ticketId ?? null,
            technicianId: free.technician.id,
            siteId: input.siteId ?? null,
            period,
            kind: input.kind,
            status: "confirmada",
            address: input.address,
            billableExtra: input.billableExtra ?? false,
            // A1 (D10): a billable extra visit waits for ventas' automatic quote.
            extraQuoteStatus: input.billableExtra ? "pendiente" : null,
            createdBy: "system",
            updatedBy: "system",
          })
          .returning({ id: schema.visits.id });
        visitId = visit!.id;
      });
    } catch (err) {
      if (!isUniqueViolation(err)) throw err;
      this.log.warn({ visitRequestId: input.visitRequestId, ticketId: input.ticketId, startAt }, "slot taken concurrently");
      return reject(free.slots.find((s) => s.getTime() !== startAt.getTime()));
    }
    const whatsapp = input.customerWhatsapp?.trim();
    await this.outbox.enqueue(
      tx,
      VisitaConfirmada,
      {
        visitId: visitId!,
        ...(input.visitRequestId ? { visitRequestId: input.visitRequestId } : {}),
        ...(input.leadId ? { leadId: input.leadId } : {}),
        ...(input.accountId ? { accountId: input.accountId } : {}),
        ...(input.ticketId ? { ticketId: input.ticketId } : {}),
        at: startAt.toISOString(),
        durationMin: input.durationMin,
        technicianId: free.technician.id,
        technicianName: free.technician.name,
        address: input.address,
        kind: input.kind,
        ...(input.ticketNumber ? { ticketNumber: input.ticketNumber } : {}),
        ...(input.siteId ? { siteId: input.siteId } : {}),
        ...(input.siteName ? { siteName: input.siteName } : {}),
        ...(whatsapp && whatsapp.length >= 6 && whatsapp.length <= 20 ? { customerWhatsapp: whatsapp } : {}),
        ...(input.contactName ? { contactName: input.contactName } : {}),
        ...(input.billableExtra !== undefined ? { billableExtra: input.billableExtra } : {}),
      },
      envelope,
    );
    await this.publishSnapshot(tx);
    return { ok: true, visitId: visitId!, startAt, technicianId: free.technician.id, technicianName: free.technician.name };
  }

  /**
   * Cancels a visit (`confirmada | en_camino` only): status `cancelada`, the reason kept, the
   * slot row deleted (the FK nulls `visits.slot_id`; `technician_id` and `scheduled_at` keep the
   * history) and the pre-sale snapshot republished. Used by the ventas cancellation and by
   * `POST /visits/:id/cancel`; the caller maps a refusal to its error (C4).
   */
  async cancelVisit(
    tx: MesaTx,
    visitId: string,
    reason: string | undefined,
    actor: AuthUser | undefined,
    now = new Date(),
    opts: { extraReason?: "cancelada" | "rechazada" | "sin_aceptar" | undefined } = {},
  ): Promise<CancelVisitResult> {
    const [visit] = await tx.select().from(schema.visits).where(eq(schema.visits.id, visitId)).for("update");
    if (!visit) return { ok: false, code: "not_found" };
    const t = visitTransition(visit.status, "cancel");
    if (!t.ok) return { ok: false, code: t.code === "already_done" ? "already_done" : "visit_closed" };
    if (visit.slotId) await tx.delete(schema.techSlots).where(eq(schema.techSlots.id, visit.slotId)); // FK sets visits.slot_id to null
    const extraStatus = visit.billableExtra ? (opts.extraReason === "rechazada" ? "rechazada" : "anulada") : visit.extraQuoteStatus;
    const [updated] = await tx
      .update(schema.visits)
      .set({ status: t.to, cancelReason: reason ?? null, extraQuoteStatus: extraStatus, updatedAt: now, updatedBy: actor?.sub ?? "system" })
      .where(eq(schema.visits.id, visit.id))
      .returning();
    this.log.info({ visitId, kind: visit.kind, reason }, "visit cancelled, slot freed");
    if (updated!.billableExtra) await this.emitExtraVoided(tx, updated!, opts.extraReason ?? "cancelada", now);
    await this.publishSnapshot(tx);
    return { ok: true, visit: updated! };
  }

  /**
   * A1 (D10): ⇒ `mesa.visita_extra.anulada.v1` for a billable extra visit that ended without being done
   * (ventas voids its quote; billing never charges it). The ticket's correlation, or a fresh one.
   */
  async emitExtraVoided(tx: MesaTx, v: VisitRow, reason: "cancelada" | "no_show" | "rechazada" | "sin_aceptar", now: Date): Promise<void> {
    if (!v.accountId) {
      this.log.warn({ visitId: v.id }, "billable extra visit without an account: no anulada event");
      return;
    }
    const [ticket] = v.ticketId
      ? await tx.select({ number: schema.tickets.number, correlationId: schema.tickets.correlationId }).from(schema.tickets).where(eq(schema.tickets.id, v.ticketId))
      : [];
    await this.outbox.enqueue(
      tx,
      VisitaExtraAnulada,
      {
        visitId: v.id,
        ...(v.ticketId ? { ticketId: v.ticketId } : {}),
        ...(ticket && /^TK-\d{4}-\d{4,}$/.test(ticket.number) ? { ticketNumber: ticket.number } : {}),
        accountId: v.accountId,
        ...(v.extraQuoteId ? { quoteId: v.extraQuoteId } : {}),
        scheduledAt: v.scheduledAt.toISOString(),
        reason,
        at: now.toISOString(),
      },
      { correlationId: ticket?.correlationId ?? uuidv7() },
    );
  }

  /** The lead cancelled: the visit is cancelled and its slot offered again. */
  async cancelByRequest(tx: MesaTx, visitRequestId: string, reason: string | undefined, now = new Date()): Promise<boolean> {
    const visit = await tx.query.visits.findFirst({ where: eq(schema.visits.visitRequestId, visitRequestId) });
    if (!visit || visit.status === "cancelada") return false;
    const result = await this.cancelVisit(tx, visit.id, reason, undefined, now);
    if (!result.ok) this.log.warn({ visitRequestId, status: visit.status }, "visit request cancelled but the visit is no longer cancellable");
    return result.ok;
  }

  /**
   * Blocks every calendar slot that starts inside [from, to) — vacations, training, a long job. The
   * single capacity is shared (decision 25): support visits book from the next on-site morning
   * without the pre-sale notice and preventive runs book past the horizon (N38), so the block
   * covers every free slot from now up to `to`, not only the pre-sale list.
   */
  async block(tx: MesaTx, from: Date, to: Date, note: string | undefined, actor: AuthUser | undefined, now = new Date()) {
    const free = await this.listFree(tx, now, { kind: "soporte", until: to });
    const targets = free.slots.filter((s) => s >= from && s < to);
    if (targets.length > 0) {
      await tx
        .insert(schema.techSlots)
        .values(
          targets.map((startAt) => ({
            technicianId: free.technician.id,
            startAt,
            durationMin: free.cfg.visitDurationMin,
            kind: "bloqueo" as const,
            status: "bloqueado" as const,
            note: note ?? null,
            createdBy: actor?.sub ?? "system",
            updatedBy: actor?.sub ?? "system",
          })),
        )
        .onConflictDoNothing();
      await this.publishSnapshot(tx);
    }
    return { blocked: targets.length };
  }

  async unblock(tx: MesaTx, ids: string[]) {
    if (ids.length === 0) return { removed: 0 };
    const removed = await tx
      .delete(schema.techSlots)
      .where(and(inArray(schema.techSlots.id, ids), eq(schema.techSlots.status, "bloqueado")))
      .returning({ id: schema.techSlots.id });
    if (removed.length > 0) await this.publishSnapshot(tx);
    return { removed: removed.length };
  }

  async listVisits(tx: MesaTx, from: Date, to: Date) {
    const rows = await tx
      .select({ visit: schema.visits, slot: schema.techSlots })
      .from(schema.visits)
      .leftJoin(schema.techSlots, eq(schema.visits.slotId, schema.techSlots.id))
      .where(and(gte(schema.visits.scheduledAt, from), lt(schema.visits.scheduledAt, to)))
      .orderBy(asc(schema.visits.scheduledAt));
    return rows.map((r) => ({ ...r.visit, slot: r.slot }));
  }

  /**
   * `mesa.agenda.cupos`: what ventas serves to the public site (its SLOT_RM). Always the pre-sale
   * list as of the wall clock, never a caller's business `now`: ventas keeps the newest snapshot by
   * `generatedAt`, so one stamped with a future (test or replay) clock would freeze its read model.
   */
  async publishSnapshot(tx: MesaTx): Promise<number> {
    const generatedAt = new Date();
    const free = await this.listFree(tx, generatedAt);
    await this.outbox.enqueue(tx, AgendaCupos, {
      kind: "preventa",
      from: free.from.toISOString(),
      to: free.to.toISOString(),
      generatedAt: generatedAt.toISOString(),
      slots: free.slots.map((s) => ({ startAt: s.toISOString(), durationMin: free.cfg.visitDurationMin, technicianId: free.technician.id })),
    });
    return free.slots.length;
  }
}
