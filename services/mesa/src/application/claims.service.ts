import { Inject, Injectable } from "@nestjs/common";
import { type PayloadOf, ReclamoAviso } from "@vijor/events";
import { type AuthUser, DB, LOGGER, type Logger, OutboxWriter } from "@vijor/service-kit";
import { and, asc, desc, eq, inArray, lte, sql } from "drizzle-orm";

import {
  type ClaimCategory,
  type ClaimDisplay,
  type ClaimStage,
  claimChannelOf,
  claimDeadline,
  claimDisplay,
  claimNumber,
  dueClaimStages,
  nextClaimCheckAt,
  businessDaysLeft,
} from "../domain/claims.js";
import { fmtDay } from "../domain/text.js";
import { toPanama } from "../domain/time.js";
import * as schema from "../infrastructure/db/index.js";

import type { MesaTx } from "./agenda.service.js";
import { ReadModelService } from "./read-model.service.js";
import { SlaService } from "./sla.service.js";
import { type MesaDb, fail, iso, staffName } from "./support.js";
import { insertTicketEvent } from "./ticket-events.js";
import { TicketsService } from "./tickets.service.js";

/** The last day a written answer is on time: the Panamá day before `dueAt` (00:00 of the next day). */
const dueDay = (dueAt: Date): string => fmtDay(new Date(dueAt.getTime() - 1));

type ClaimRow = typeof schema.customerClaims.$inferSelect;
type TicketRow = typeof schema.tickets.$inferSelect;
type AvisoPayload = PayloadOf<typeof ReclamoAviso>;

const SWEEP_BATCH = 50;
const BACKDATE_MAX_MS = 30 * 86_400_000;
const claimKey = (ticketId: string, what: string) => `claim:${ticketId}:${what}`;

export interface ClaimView {
  ticketId: string;
  ticketNumber: string;
  number: string;
  subject: string;
  accountId: string | null;
  company: string | null;
  channel: ClaimRow["channel"];
  category: ClaimCategory;
  receivedAt: string;
  dueAt: string;
  status: ClaimRow["status"];
  display: ClaimDisplay;
  businessDaysLeft: number;
  answeredOnTime: boolean | null;
  respondedAt: string | null;
  responseText: string | null;
  responseUrl: string | null;
  respondedBy: string | null;
  escalatedAt: string | null;
  escalationNote: string | null;
  closedAt: string | null;
  noticesSent: string[];
}

const STAGE_BODY: Record<ClaimStage, (left: number, due: string) => string> = {
  por_vencer: (left, due) => `Reclamo por vencer: quedan ${left} días hábiles para la respuesta escrita (vence el ${due}).`,
  ultimo_dia: (_l, due) => `Último día hábil para la respuesta escrita del reclamo (vence el ${due}).`,
  vencido: (_l, due) => `Reclamo vencido sin respuesta escrita (venció el ${due}): el cliente puede acudir a la ASEP.`,
};

/**
 * A2 «Reclamos y derechos del usuario» (owner 2026-11-21: "plazo de reclamos, crea una función que vigila"). A ticket from
 * a customer channel is marked as a claim (RC-YYYY-NNNN, due in 10 Panamá business days); the watch — the 60-s sweep, plus
 * the BullMQ repeatable `claims-watch` that only adds a check — notifies the team (and the owner when overdue) once per
 * stage through `mesa.reclamo.aviso.v1`; «Registrar respuesta escrita» stops the clock. Never a customer message.
 */
@Injectable()
export class ClaimsService {
  constructor(
    @Inject(DB) private readonly db: MesaDb,
    @Inject(OutboxWriter) private readonly outbox: OutboxWriter,
    @Inject(LOGGER) private readonly log: Logger,
    @Inject(TicketsService) private readonly tickets: TicketsService,
    @Inject(SlaService) private readonly sla: SlaService,
    @Inject(ReadModelService) private readonly readModel: ReadModelService,
  ) {}

  private async holidays(tx: MesaTx | MesaDb): Promise<ReadonlySet<string>> {
    return (await this.sla.calendar(tx as MesaTx)).holidays;
  }

  private async nextNumber(tx: MesaTx, now: Date): Promise<string> {
    const year = toPanama(now).year;
    const [row] = await tx
      .insert(schema.counters)
      .values({ kind: "RC", year, value: 1 })
      .onConflictDoUpdate({ target: [schema.counters.kind, schema.counters.year], set: { value: sql`${schema.counters.value} + 1`, updatedAt: now } })
      .returning({ value: schema.counters.value });
    return claimNumber(year, row!.value);
  }

  /** «Marcar como reclamo»: idempotent (an existing claim is returned as is). */
  async register(tx: MesaTx, ticketId: string, body: { category?: ClaimCategory | undefined; receivedAt?: Date | undefined }, user: AuthUser | undefined, now = new Date()): Promise<ClaimView> {
    const [t] = await tx.select().from(schema.tickets).where(eq(schema.tickets.id, ticketId)).for("update");
    if (!t) throw fail.notFound("not_found");
    const [existing] = await tx.select().from(schema.customerClaims).where(eq(schema.customerClaims.ticketId, ticketId));
    if (existing) return this.view(tx, existing, t, now);
    const channel = claimChannelOf(t.channel);
    if (!channel) throw fail.conflict("claim_channel");
    const receivedAt = body.receivedAt ?? t.openedAt;
    if (receivedAt.getTime() > now.getTime() || receivedAt.getTime() < t.openedAt.getTime() - BACKDATE_MAX_MS) throw fail.badRequest("received_at_invalid");
    const holidays = await this.holidays(tx);
    const dl = claimDeadline(receivedAt, holidays);
    const number = await this.nextNumber(tx, now);
    const state = { sent: {} };
    const [row] = await tx
      .insert(schema.customerClaims)
      .values({
        ticketId,
        accountId: t.accountId,
        number,
        channel,
        category: body.category ?? "otro",
        receivedAt,
        dueAt: dl.dueAt,
        registeredBy: staffName(user),
        state,
        nextCheckAt: nextClaimCheckAt({ receivedAt, status: "abierto", sent: {} }, holidays),
        createdBy: user?.sub ?? "system",
        updatedBy: user?.sub ?? "system",
      })
      .returning();
    await insertTicketEvent(
      tx,
      ticketId,
      { kind: "sistema", body: `Reclamo ${number} registrado: respuesta escrita a más tardar el ${dueDay(dl.dueAt)}.`, data: { claim: number, dueAt: dl.dueAt.toISOString() }, dedupeKey: claimKey(ticketId, "registrado") },
      now,
    );
    this.log.info({ ticketId, number, dueAt: dl.dueAt.toISOString() }, "customer claim registered");
    return this.view(tx, row!, t, now);
  }

  private async lockClaim(tx: MesaTx, ticketId: string): Promise<{ c: ClaimRow; t: TicketRow }> {
    const [c] = await tx.select().from(schema.customerClaims).where(eq(schema.customerClaims.ticketId, ticketId)).for("update");
    if (!c) throw fail.notFound("claim_unknown");
    const [t] = await tx.select().from(schema.tickets).where(eq(schema.tickets.id, ticketId));
    if (!t) throw fail.notFound("not_found");
    return { c, t };
  }

  /** «Registrar respuesta escrita»: text and/or link of what was sent; stops the clock (also after the deadline). */
  async respond(tx: MesaTx, ticketId: string, body: { text?: string | undefined; url?: string | undefined; respondedAt?: Date | undefined }, user: AuthUser | undefined, now = new Date()): Promise<ClaimView> {
    const { c, t } = await this.lockClaim(tx, ticketId);
    if (c.status !== "abierto") throw fail.conflict("claim_not_open");
    if (!body.text && !body.url) throw fail.badRequest("claim_answer_required");
    const respondedAt = body.respondedAt && body.respondedAt.getTime() <= now.getTime() && body.respondedAt.getTime() >= c.receivedAt.getTime() ? body.respondedAt : now;
    const [row] = await tx
      .update(schema.customerClaims)
      .set({ status: "respondido", respondedAt, responseText: body.text ?? null, responseUrl: body.url ?? null, respondedBy: staffName(user), nextCheckAt: null, updatedAt: now, updatedBy: user?.sub ?? "system" })
      .where(eq(schema.customerClaims.ticketId, ticketId))
      .returning();
    await insertTicketEvent(tx, ticketId, { kind: "sistema", body: `Respuesta escrita del reclamo ${c.number} registrada por ${staffName(user)}.`, data: { claim: c.number, respondedAt: respondedAt.toISOString() }, dedupeKey: claimKey(ticketId, "respondido") }, now);
    return this.view(tx, row!, t, now);
  }

  /** The customer went to the ASEP (open or answered claim): the clock stops; kept for the record. */
  async escalate(tx: MesaTx, ticketId: string, body: { note: string }, user: AuthUser | undefined, now = new Date()): Promise<ClaimView> {
    const { c, t } = await this.lockClaim(tx, ticketId);
    if (c.status !== "abierto" && c.status !== "respondido") throw fail.conflict("claim_not_open");
    const [row] = await tx
      .update(schema.customerClaims)
      .set({ status: "escalado_asep", escalatedAt: now, escalationNote: body.note, nextCheckAt: null, updatedAt: now, updatedBy: user?.sub ?? "system" })
      .where(eq(schema.customerClaims.ticketId, ticketId))
      .returning();
    await insertTicketEvent(tx, ticketId, { kind: "sistema", body: `Reclamo ${c.number}: el cliente acudió a la ASEP. ${body.note}`.slice(0, 2000), data: { claim: c.number }, dedupeKey: claimKey(ticketId, "asep") }, now);
    return this.view(tx, row!, t, now);
  }

  /** Close an answered (or escalated) claim. */
  async close(tx: MesaTx, ticketId: string, user: AuthUser | undefined, now = new Date()): Promise<ClaimView> {
    const { c, t } = await this.lockClaim(tx, ticketId);
    if (c.status !== "respondido" && c.status !== "escalado_asep") throw fail.conflict("claim_not_open", "Registra primero la respuesta escrita del reclamo");
    const [row] = await tx
      .update(schema.customerClaims)
      .set({ status: "cerrado", closedAt: now, nextCheckAt: null, updatedAt: now, updatedBy: user?.sub ?? "system" })
      .where(eq(schema.customerClaims.ticketId, ticketId))
      .returning();
    return this.view(tx, row!, t, now);
  }

  /** The watch on one claim at `now`: the most urgent due stage once (earlier unsent ones are skipped). */
  async evaluate(tx: MesaTx, ticketId: string, now: Date, opts: { simulated?: boolean | undefined } = {}): Promise<{ ticketId: string; emitted: ClaimStage[]; skipped: ClaimStage[]; nextCheckAt: string | null } | null> {
    const [c] = await tx.select().from(schema.customerClaims).where(eq(schema.customerClaims.ticketId, ticketId)).for("update");
    if (!c) return null;
    const [t] = await tx.select().from(schema.tickets).where(eq(schema.tickets.id, ticketId));
    if (!t) return null;
    const holidays = await this.holidays(tx);
    const view = { receivedAt: c.receivedAt, status: c.status, sent: c.state.sent };
    const { emit, skip } = dueClaimStages(view, now, holidays);
    const sent = { ...c.state.sent };
    const skipped = [...(c.state.skipped ?? [])];
    for (const s of skip) {
      sent[s] = now.toISOString();
      skipped.push(s);
    }
    const emitted: ClaimStage[] = [];
    const simulated = opts.simulated === true || c.state.simulated === true;
    if (emit) {
      sent[emit] = now.toISOString();
      const left = businessDaysLeft(c.receivedAt, now, holidays);
      const due = dueDay(c.dueAt);
      const ev = await insertTicketEvent(tx, ticketId, { kind: "sistema", body: STAGE_BODY[emit](left, due), data: { claim: c.number, stage: emit, simulated }, dedupeKey: claimKey(ticketId, emit) }, now);
      if (ev) {
        emitted.push(emit);
        await this.emit(tx, c, t, emit, left, simulated);
      }
    }
    const next = nextClaimCheckAt({ ...view, sent }, holidays);
    await tx
      .update(schema.customerClaims)
      .set({ state: { ...c.state, sent, skipped, ...(opts.simulated === true && emitted.length > 0 ? { simulated: true } : {}) }, nextCheckAt: next, ...(emit || skip.length ? { updatedAt: now } : {}) })
      .where(eq(schema.customerClaims.ticketId, ticketId));
    return { ticketId, emitted, skipped: skip, nextCheckAt: iso(next) };
  }

  private async emit(tx: MesaTx, c: ClaimRow, t: TicketRow, stage: ClaimStage, left: number, simulated: boolean): Promise<void> {
    const account = c.accountId ? await this.readModel.account(tx, c.accountId) : undefined;
    const payload: AvisoPayload = {
      ticketId: t.id,
      number: t.number,
      claimNumber: c.number,
      ...(c.accountId ? { accountId: c.accountId } : {}),
      ...(account?.company ? { company: account.company } : {}),
      stage,
      channel: c.channel,
      receivedAt: c.receivedAt.toISOString(),
      dueAt: c.dueAt.toISOString(),
      businessDaysLeft: left,
      ...(t.subject ? { subject: t.subject.slice(0, 300) } : {}),
      simulated,
    };
    await this.outbox.enqueue(tx, ReclamoAviso, payload, this.tickets.envelope(t));
  }

  /** The 60-s sweep and the `claims-watch` job: open claims whose next check is due, one short transaction each. */
  async watchDue(now = new Date(), opts: { simulated?: boolean | undefined } = {}): Promise<number> {
    const due = await this.db
      .select({ id: schema.customerClaims.ticketId })
      .from(schema.customerClaims)
      .where(and(eq(schema.customerClaims.status, "abierto"), lte(schema.customerClaims.nextCheckAt, now)))
      .orderBy(asc(schema.customerClaims.nextCheckAt))
      .limit(SWEEP_BATCH);
    let notices = 0;
    for (const { id } of due) {
      try {
        const r = await this.db.transaction((tx) => this.evaluate(tx, id, now, opts));
        notices += r?.emitted.length ?? 0;
      } catch (err) {
        this.log.error({ err, ticketId: id }, "claim watch failed; retried in 5 minutes");
        await this.db
          .update(schema.customerClaims)
          .set({ nextCheckAt: new Date(Date.now() + 5 * 60_000) })
          .where(eq(schema.customerClaims.ticketId, id))
          .catch((e: unknown) => this.log.error({ err: e, ticketId: id }, "could not postpone the claim check"));
      }
    }
    return notices;
  }

  /** `GET /claims`: the ERP list with its traffic light and the counters of the module's home. */
  async list(q: { status?: ClaimRow["status"] | "abiertos" | undefined; limit?: number | undefined }, now = new Date()) {
    const where =
      q.status === undefined ? undefined : q.status === "abiertos" ? eq(schema.customerClaims.status, "abierto") : eq(schema.customerClaims.status, q.status);
    const rows = await this.db
      .select()
      .from(schema.customerClaims)
      .where(where)
      .orderBy(q.status === "abiertos" || q.status === "abierto" ? asc(schema.customerClaims.dueAt) : desc(schema.customerClaims.receivedAt))
      .limit(q.limit ?? 100);
    const tickets = rows.length ? await this.db.select().from(schema.tickets).where(inArray(schema.tickets.id, rows.map((r) => r.ticketId))) : [];
    const items: ClaimView[] = [];
    for (const r of rows) {
      const t = tickets.find((x) => x.id === r.ticketId);
      if (t) items.push(await this.view(this.db, r, t, now));
    }
    return { items, counts: await this.counts(now) };
  }

  /** Open claims by traffic light (the counter of the module's home). */
  async counts(now = new Date()): Promise<{ abiertos: number; en_plazo: number; por_vencer: number; vencido: number }> {
    const open = await this.db.select({ receivedAt: schema.customerClaims.receivedAt }).from(schema.customerClaims).where(eq(schema.customerClaims.status, "abierto"));
    const holidays = await this.holidays(this.db);
    const out = { abiertos: open.length, en_plazo: 0, por_vencer: 0, vencido: 0 };
    for (const o of open) {
      const s = claimDisplay({ receivedAt: o.receivedAt, status: "abierto" }, now, holidays).state;
      if (s === "en_plazo" || s === "por_vencer" || s === "vencido") out[s]++;
    }
    return out;
  }

  async get(ticketId: string, now = new Date()): Promise<ClaimView> {
    const [c] = await this.db.select().from(schema.customerClaims).where(eq(schema.customerClaims.ticketId, ticketId));
    if (!c) throw fail.notFound("claim_unknown");
    const [t] = await this.db.select().from(schema.tickets).where(eq(schema.tickets.id, ticketId));
    if (!t) throw fail.notFound("not_found");
    return this.view(this.db, c, t, now);
  }

  private async view(tx: MesaTx | MesaDb, c: ClaimRow, t: TicketRow, now: Date): Promise<ClaimView> {
    const holidays = await this.holidays(tx);
    const d = claimDisplay({ receivedAt: c.receivedAt, status: c.status, respondedAt: c.respondedAt }, now, holidays);
    const account = c.accountId ? await this.readModel.account(tx as MesaTx, c.accountId) : undefined;
    return {
      ticketId: c.ticketId,
      ticketNumber: t.number,
      number: c.number,
      subject: t.subject,
      accountId: c.accountId,
      company: account?.company ?? null,
      channel: c.channel,
      category: c.category,
      receivedAt: c.receivedAt.toISOString(),
      dueAt: c.dueAt.toISOString(),
      status: c.status,
      display: d.state,
      businessDaysLeft: d.businessDaysLeft,
      answeredOnTime: d.answeredOnTime,
      respondedAt: iso(c.respondedAt),
      responseText: c.responseText,
      responseUrl: c.responseUrl,
      respondedBy: c.respondedBy,
      escalatedAt: iso(c.escalatedAt),
      escalationNote: c.escalationNote,
      closedAt: iso(c.closedAt),
      noticesSent: Object.keys(c.state.sent).filter((k) => !(c.state.skipped ?? []).includes(k)),
    };
  }
}
