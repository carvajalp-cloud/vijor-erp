import { Inject, Injectable, NotFoundException, type OnModuleDestroy, type OnModuleInit } from "@nestjs/common";
import { AgendaCupos, VisitaConfirmada, VisitaRechazada } from "@vijor/events";
import { type AuthUser, type BaseEnv, DB, type Database, ENV, LOGGER, type Logger, OutboxWriter, type Tx } from "@vijor/service-kit";
import { and, asc, eq, gte, inArray, lt } from "drizzle-orm";

import { type CalendarConfig, DEFAULT_CALENDAR, calendarConfigSchema, candidateSlots, freeSlots } from "../domain/agenda.js";
import { PANAMA_HOLIDAYS } from "../domain/holidays-pa.js";
import { addDays } from "../domain/time.js";
import * as schema from "../infrastructure/db/index.js";

type Db = Database<typeof schema>;
export type MesaTx = Tx<typeof schema>;

export interface ReserveInput {
  visitRequestId: string;
  leadId?: string;
  accountId?: string;
  ticketId?: string;
  kind: "preventa" | "soporte" | "preventiva";
  wantedAt?: Date;
  address: string;
  durationMin: number;
}
export type ReserveResult =
  | { ok: true; visitId: string; startAt: Date; technicianId: string; technicianName: string }
  | { ok: false; reason: "sin_cupo"; nextAvailableAt?: Date };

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
 */
@Injectable()
export class AgendaService implements OnModuleInit, OnModuleDestroy {
  private timer: NodeJS.Timeout | undefined;

  constructor(
    @Inject(DB) private readonly db: Db,
    @Inject(OutboxWriter) private readonly outbox: OutboxWriter,
    @Inject(LOGGER) private readonly log: Logger,
    @Inject(ENV) private readonly env: BaseEnv & { MESA_DEFAULT_TECHNICIAN: string },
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

  /** Calendar, Panamá holidays and the Phase-1 technician exist even before `db:seed`. Idempotent. */
  async ensureDefaults(tx: MesaTx): Promise<void> {
    const cal = await tx.query.businessCalendar.findFirst();
    if (!cal) await tx.insert(schema.businessCalendar).values({ weekly: DEFAULT_CALENDAR, createdBy: "system", updatedBy: "system" });
    await tx
      .insert(schema.holidays)
      .values(PANAMA_HOLIDAYS.map((h) => ({ day: h.day, name: h.name })))
      .onConflictDoNothing();
    const tech = await tx.query.technicians.findFirst({ where: eq(schema.technicians.active, true) });
    if (!tech) await tx.insert(schema.technicians).values({ name: this.env.MESA_DEFAULT_TECHNICIAN, createdBy: "system", updatedBy: "system" });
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

  /** Free pre-sale slots for the booking horizon (what the public site may offer). */
  async listFree(tx: MesaTx, now = new Date()) {
    const { cfg, holidays } = await this.calendar(tx);
    const tech = await this.technician(tx);
    const candidates = candidateSlots(cfg, holidays, now);
    const occupied = await tx
      .select({ startAt: schema.techSlots.startAt })
      .from(schema.techSlots)
      .where(and(eq(schema.techSlots.technicianId, tech.id), gte(schema.techSlots.startAt, now), lt(schema.techSlots.startAt, addDays(now, cfg.horizonDays + 1))));
    return {
      cfg,
      technician: tech,
      from: now,
      to: addDays(now, cfg.horizonDays),
      slots: freeSlots(
        candidates,
        occupied.map((o) => o.startAt),
      ),
    };
  }

  /**
   * Reserves a slot for a visit request. The unique index (technician, start)
   * is the last guard against a race; it fires inside a savepoint so the
   * caller's transaction (inbox row included) survives and a `rechazada`
   * event goes out instead.
   */
  async reserve(tx: MesaTx, input: ReserveInput, now = new Date()): Promise<ReserveResult> {
    const free = await this.listFree(tx, now);
    const startAt = input.wantedAt ?? free.slots[0];
    const isFree = startAt !== undefined && free.slots.some((s) => s.getTime() === startAt.getTime());
    const reject = async (nextAvailableAt: Date | undefined): Promise<ReserveResult> => {
      await this.outbox.enqueue(tx, VisitaRechazada, {
        visitRequestId: input.visitRequestId,
        reason: "sin_cupo",
        ...(nextAvailableAt ? { nextAvailableAt: nextAvailableAt.toISOString() } : {}),
      });
      return { ok: false, reason: "sin_cupo", ...(nextAvailableAt ? { nextAvailableAt } : {}) };
    };
    if (!startAt || !isFree) {
      return reject(free.slots.find((s) => s.getTime() !== startAt?.getTime()));
    }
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
            visitRequestId: input.visitRequestId,
            leadId: input.leadId ?? null,
            accountId: input.accountId ?? null,
            ticketId: input.ticketId ?? null,
            kind: input.kind,
            status: "confirmada",
            address: input.address,
            createdBy: "system",
            updatedBy: "system",
          })
          .returning({ id: schema.visits.id });
        visitId = visit!.id;
      });
    } catch (err) {
      if (!isUniqueViolation(err)) throw err;
      this.log.warn({ visitRequestId: input.visitRequestId, startAt }, "slot taken concurrently");
      return reject(free.slots.find((s) => s.getTime() !== startAt.getTime()));
    }
    await this.outbox.enqueue(tx, VisitaConfirmada, {
      visitId: visitId!,
      visitRequestId: input.visitRequestId,
      ...(input.leadId ? { leadId: input.leadId } : {}),
      ...(input.accountId ? { accountId: input.accountId } : {}),
      ...(input.ticketId ? { ticketId: input.ticketId } : {}),
      at: startAt.toISOString(),
      durationMin: input.durationMin,
      technicianId: free.technician.id,
      technicianName: free.technician.name,
      address: input.address,
    });
    await this.publishSnapshot(tx, now);
    return { ok: true, visitId: visitId!, startAt, technicianId: free.technician.id, technicianName: free.technician.name };
  }

  /** The lead cancelled: the visit is marked and the slot row removed, so the slot is offered again. */
  async cancelByRequest(tx: MesaTx, visitRequestId: string, reason: string | undefined, now = new Date()): Promise<boolean> {
    const visit = await tx.query.visits.findFirst({ where: eq(schema.visits.visitRequestId, visitRequestId) });
    if (!visit || visit.status === "cancelada") return false;
    await tx
      .update(schema.visits)
      .set({ status: "cancelada", updatedAt: new Date(), updatedBy: "system" })
      .where(eq(schema.visits.id, visit.id));
    if (visit.slotId) await tx.delete(schema.techSlots).where(eq(schema.techSlots.id, visit.slotId)); // FK sets visits.slot_id to null
    this.log.info({ visitRequestId, reason }, "visit cancelled, slot freed");
    await this.publishSnapshot(tx, now);
    return true;
  }

  /** Blocks every calendar slot that starts inside [from, to) — vacations, training, a long job. */
  async block(tx: MesaTx, from: Date, to: Date, note: string | undefined, actor: AuthUser | undefined, now = new Date()) {
    const free = await this.listFree(tx, now);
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
      await this.publishSnapshot(tx, now);
    }
    return { blocked: targets.length };
  }

  async unblock(tx: MesaTx, ids: string[], now = new Date()) {
    if (ids.length === 0) return { removed: 0 };
    const removed = await tx
      .delete(schema.techSlots)
      .where(and(inArray(schema.techSlots.id, ids), eq(schema.techSlots.status, "bloqueado")))
      .returning({ id: schema.techSlots.id });
    if (removed.length > 0) await this.publishSnapshot(tx, now);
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

  /** `mesa.agenda.cupos`: what ventas serves to the public site (its SLOT_RM). */
  async publishSnapshot(tx: MesaTx, now = new Date()): Promise<number> {
    const free = await this.listFree(tx, now);
    await this.outbox.enqueue(tx, AgendaCupos, {
      kind: "preventa",
      from: free.from.toISOString(),
      to: free.to.toISOString(),
      generatedAt: now.toISOString(),
      slots: free.slots.map((s) => ({ startAt: s.toISOString(), durationMin: free.cfg.visitDurationMin, technicianId: free.technician.id })),
    });
    return free.slots.length;
  }
}
