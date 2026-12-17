import { ConflictException, Inject, Injectable } from "@nestjs/common";
import {
  type CotizacionAceptada,
  type CotizacionEnviada,
  type PayloadOf,
  VisitaCheckin,
  VisitaAnulada,
  VisitaEnCamino,
  VisitaCheckout,
  VisitaExtraRequerida,
  type VisitaExtraRechazada,
  VisitaSinCheckin,
} from "@vijor/events";
import { type AuthUser, ENV, JobsService, LOGGER, type Logger, OutboxWriter, StorageService } from "@vijor/service-kit";
import { and, asc, count, eq, gt, gte, inArray, isNotNull, isNull, lt, ne, or } from "drizzle-orm";
import { v7 as uuidv7 } from "uuid";

import type { MesaEnv } from "../app.module.js";
import { candidateSlots, freeSlots } from "../domain/agenda.js";
import { SUSPENDED_VISIT_MESSAGE, SUSPENSION_REASON, serviceSuspended } from "../domain/contract.js";
import { isExtraVisit, quotaPeriod } from "../domain/quota.js";
import { earliestOnsiteStart, onsiteDueAt } from "../domain/sla.js";
import { fmtWhen, whatsappDigits } from "../domain/text.js";
import { dedupeKeys, isOpen } from "../domain/ticket.js";
import { addDays } from "../domain/time.js";
import {
  VISIT_STATUSES,
  type VisitStatus,
  appendVisitNote,
  checkinFlags,
  checkinWatchJobId,
  correctDeviceTime,
  countsTowardQuota,
  formatVisitNote,
  visitTransition,
} from "../domain/visit.js";
import type { CheckinBody, CheckoutBody, DevSeedVisitBody, NoShowBody, ScheduleVisitBody, VisitNoteBody, VisitsQuery } from "../http/dto.js";
import type { DevSeedVisitResult, MeVisit, QuotaView, ScheduleVisitResult, VisitCommandResult, VisitView, WatchResult } from "../http/views.js";
import * as schema from "../infrastructure/db/index.js";
import { safely } from "../infrastructure/jobs.js";

import { AgendaService, type MesaTx, type VisitRow } from "./agenda.service.js";
import { type CommandOutcome, ClientCommandsService } from "./client-commands.service.js";
import { QuotaService } from "./quota.service.js";
import { ReadModelService } from "./read-model.service.js";
import { SlaService, type TicketRow } from "./sla.service.js";
import { type EventMeta, fail, isUniqueViolation, iso, staffName } from "./support.js";
import { type TechnicianRow, TechniciansService } from "./technicians.service.js";
import { TicketsService } from "./tickets.service.js";
import { equipmentView, loadVisitViews } from "./views.js";

export type ScheduleOutcome =
  | { ok: true; result: ScheduleVisitResult }
  | { ok: false; code: "sin_cupo"; message: string; nextAvailableAt?: Date | undefined };

/** Accepted photo types → file extension of the Garage key (F5.5). */
export const PHOTO_TYPES: Readonly<Record<string, string>> = { "image/jpeg": "jpg", "image/png": "png", "image/webp": "webp" };

/** How far a full horizon is searched to name the next free slot in a `sin_cupo` answer. */
const NO_SLOT_SEARCH_DAYS = 120;
const MINUTE_MS = 60_000;

const unique = (values: readonly (string | null)[]): string[] => [...new Set(values.filter((v): v is string => v !== null))];
/** The `ticketNumber` format the A1 events accept. */
const TICKET_NUMBER = /^TK-\d{4}-\d{4,}$/;
/** At most this many visits per manual republish (§5.4). */
const REPUBLISH_LIMIT = 100;

type QuoteSent = PayloadOf<typeof CotizacionEnviada>;
type QuoteAccepted = PayloadOf<typeof CotizacionAceptada>;
type QuoteRejected = PayloadOf<typeof VisitaExtraRechazada>;

/**
 * On-site visits of tickets (F4–F6, N3, N4, N32, N34): scheduling for the next on-site business day
 * with the included-visits quota, the technician commands through the `client_commands` ledger,
 * photos to Garage, the missing check-in watch, and the technician's reads.
 */
@Injectable()
export class VisitsService {
  constructor(
    @Inject(AgendaService) private readonly agenda: AgendaService,
    @Inject(TicketsService) private readonly tickets: TicketsService,
    @Inject(SlaService) private readonly sla: SlaService,
    @Inject(QuotaService) private readonly quota: QuotaService,
    @Inject(ReadModelService) private readonly readModel: ReadModelService,
    @Inject(TechniciansService) private readonly technicians: TechniciansService,
    @Inject(ClientCommandsService) private readonly commands: ClientCommandsService,
    @Inject(OutboxWriter) private readonly outbox: OutboxWriter,
    @Inject(JobsService) private readonly jobs: JobsService,
    @Inject(StorageService) private readonly storage: StorageService,
    @Inject(ENV) private readonly env: MesaEnv,
    @Inject(LOGGER) private readonly log: Logger,
  ) {}

  get storageConfigured(): boolean {
    return Boolean(this.env.S3_ACCESS_KEY && this.env.S3_SECRET_KEY);
  }

  // ── scheduling (F4.2, F6.1–F6.2) ─────────────────────────────────────────

  /**
   * `POST /tickets/:id/visits`. A full horizon returns `{ ok: false }` after writing the ticket
   * event: the controller commits and then answers 409 `sin_cupo` (F4.2.4). Thrown errors roll back.
   */
  async scheduleForTicket(
    tx: MesaTx,
    ticketId: string,
    body: ScheduleVisitBody,
    user: AuthUser | undefined,
    now = new Date(),
  ): Promise<ScheduleOutcome> {
    const t = await this.tickets.lock(tx, ticketId);
    if (!isOpen(t.status)) throw fail.conflict("ticket_closed");
    if (!t.accountId) throw fail.conflict("sin_cuenta");
    const account = await this.readModel.account(tx, t.accountId);
    if (!account) throw fail.conflict("account_not_synced");
    // Phase 4 (P17): no support or extra visit is scheduled while the account is suspended for non-payment.
    if (serviceSuspended(account.status)) {
      throw new ConflictException({
        message: SUSPENDED_VISIT_MESSAGE,
        errors: [{ path: "", code: SUSPENSION_REASON, message: SUSPENDED_VISIT_MESSAGE }],
      });
    }
    const site = body.siteId ? account.sites.find((s) => s.siteId === body.siteId) : undefined;
    if (body.siteId && !site) throw fail.badRequest("site_not_in_account");
    if (site && !site.onsiteCoverage) throw fail.conflict("fuera_de_cobertura");
    const address = site?.address ?? body.address;
    if (!address) throw fail.badRequest("site_not_in_account");
    const install = body.kind === "instalacion";
    const contract = install ? null : await this.readModel.activeContract(tx, account.accountId, now);
    if (!install && !contract) throw fail.conflict("sin_contrato_activo");
    const cal = await this.sla.calendar(tx);
    const earliest = earliestOnsiteStart("soporte", now, cal);
    const contactName = t.requesterName ?? account.contacts[0]?.name;
    const customerWhatsapp = whatsappDigits(t.customerWhatsapp) ?? whatsappDigits(account.whatsapp);

    for (let attempt = 0; attempt < 2; attempt++) {
      const free = await this.agenda.listFree(tx, now, { kind: "soporte", earliest });
      let candidate: Date | undefined;
      if (body.wantedAt) {
        const wanted = body.wantedAt;
        if (wanted < earliest || !free.slots.some((s) => s.getTime() === wanted.getTime())) throw fail.conflict("slot_not_free");
        candidate = wanted;
      } else {
        candidate = free.slots[0];
      }
      if (!candidate) return this.noSlot(tx, t, earliest, now);
      const period = quotaPeriod(candidate);
      // O4: an installation never uses nor counts toward the included visits
      const q = install ? null : await this.quota.lockForBooking(tx, account.accountId, period, candidate, now);
      const billableExtra = q ? isExtraVisit(q.committed, q.row.included) : false;
      const r = await this.agenda.reserve(
        tx,
        {
          kind: install ? "instalacion" : "soporte",
          ticketId: t.id,
          ticketNumber: t.number,
          accountId: account.accountId,
          ...(site ? { siteId: site.siteId, siteName: site.name } : {}),
          ...(customerWhatsapp ? { customerWhatsapp } : {}),
          ...(contactName ? { contactName } : {}),
          wantedAt: candidate,
          earliest,
          address,
          durationMin: cal.cfg.visitDurationMin,
          billableExtra,
          ...(install ? {} : { period }),
          correlationId: t.correlationId,
        },
        now,
      );
      if (!r.ok) {
        if (body.wantedAt) throw fail.conflict("slot_not_free");
        continue; // 23505 race: the next free slot (F4.2.6)
      }
      if (body.note) {
        await tx
          .update(schema.visits)
          .set({ notes: formatVisitNote(now, body.note) })
          .where(eq(schema.visits.id, r.visitId));
      }
      const ticket = await this.tickets.applyVisitScheduled(
        tx,
        t,
        { visitId: r.visitId, scheduledAt: r.startAt, billableExtra, customerRequested: body.customerRequested, user },
        now,
      );
      if (billableExtra && q) {
        if (q.row.contractId) {
          await this.outbox.enqueue(
            tx,
            VisitaExtraRequerida,
            {
              accountId: account.accountId,
              contractId: q.row.contractId,
              period,
              visitsUsed: q.committed,
              visitsIncluded: q.row.included,
              ticketId: t.id,
              visitId: r.visitId,
              scheduledAt: r.startAt.toISOString(),
              ...(TICKET_NUMBER.test(t.number) ? { ticketNumber: t.number } : {}),
            },
            { correlationId: t.correlationId },
          );
        } else {
          this.log.warn({ visitId: r.visitId, accountId: account.accountId, period }, "extra visit without a contract in its month: no event");
        }
      }
      this.scheduleWatch(r.visitId, r.startAt);
      const [row] = await tx.select().from(schema.visits).where(eq(schema.visits.id, r.visitId));
      const [visit] = await loadVisitViews(tx, [row!]);
      return {
        ok: true,
        result: {
          visit: visit!,
          billableExtra,
          onsiteDueAt: (ticket.onsiteDueAt ?? onsiteDueAt(now, cal)).toISOString(),
          quota: await this.quota.view(tx, account.accountId, period, now),
        },
      };
    }
    return this.noSlot(tx, t, earliest, now);
  }

  /** F4.2.4: the attempt stays in the timeline (committed by the controller); no `VisitaRechazada` (no visit request). */
  private async noSlot(tx: MesaTx, t: TicketRow, earliest: Date, now: Date): Promise<ScheduleOutcome> {
    const later = await this.agenda.listFree(tx, now, { kind: "soporte", earliest, until: addDays(now, NO_SLOT_SEARCH_DAYS) });
    const next = later.slots[0];
    const label = next ? fmtWhen(next) : `sin cupo en los próximos ${NO_SLOT_SEARCH_DAYS} días`;
    await this.tickets.addSystemEvent(
      tx,
      t.id,
      { kind: "visita", body: `Sin cupo en el horizonte (próximo libre: ${label})`, data: { nextAvailableAt: iso(next) } },
      now,
    );
    const message = next
      ? `No hay cupo para la visita en el horizonte de agenda; el próximo horario libre es el ${fmtWhen(next)}`
      : `No hay cupo para la visita en los próximos ${NO_SLOT_SEARCH_DAYS} días`;
    return { ok: false, code: "sin_cupo", message, ...(next ? { nextAvailableAt: next } : {}) };
  }

  // ── technician commands (F5, N3, N4) ─────────────────────────────────────

  checkin(
    tx: MesaTx,
    visitId: string,
    body: CheckinBody,
    user: AuthUser | undefined,
    receivedAt = new Date(),
  ): Promise<CommandOutcome<VisitCommandResult>> {
    const claim = { clientEventId: body.clientEventId, op: "checkin" as const, targetId: visitId, actorSub: user?.sub, deviceAt: body.at, receivedAt };
    return this.commands.run(tx, claim, 200, async () => {
      const v = await this.lockVisit(tx, visitId);
      const tech = await this.technicians.assertVisitAccess(tx, user, v.technicianId);
      const step = visitTransition(v.status, "checkin");
      if (!step.ok) throw fail.conflict(step.code);
      const checkinAt = correctDeviceTime({ at: body.at, sentAt: body.sentAt, receivedAt, notBefore: v.createdAt });
      const [u] = await tx
        .update(schema.visits)
        .set({
          status: step.to,
          checkinAt,
          checkinDeviceAt: body.at,
          checkinReceivedAt: receivedAt,
          checkinGeo: body.geo ?? null,
          updatedAt: receivedAt,
          updatedBy: user?.sub ?? "system",
        })
        .where(eq(schema.visits.id, visitId))
        .returning();
      const visit = u!;
      const technician = await this.technicianOf(tx, visit);
      const ticket = visit.ticketId
        ? await this.tickets.onVisitCheckin(
            tx,
            visit.ticketId,
            {
              visitId,
              kind: visit.kind,
              checkinAt,
              technicianName: technician.name,
              clientEventId: body.clientEventId,
              alertedBefore: v.sinCheckinAlertedAt !== null,
            },
            receivedAt,
          )
        : null;
      const flags = checkinFlags(checkinAt, visit.scheduledAt, this.env.MESA_CHECKIN_GRACE_MIN);
      const onsiteDue = ticket?.onsiteDueAt ?? null;
      await this.outbox.enqueue(
        tx,
        VisitaCheckin,
        {
          visitId,
          ...(visit.ticketId ? { ticketId: visit.ticketId } : {}),
          ...(ticket ? { ticketNumber: ticket.number } : {}),
          ...(visit.accountId ? { accountId: visit.accountId } : {}),
          ...(visit.leadId ? { leadId: visit.leadId } : {}),
          kind: visit.kind,
          technicianId: technician.id,
          technicianName: technician.name,
          at: checkinAt.toISOString(),
          deviceAt: body.at.toISOString(),
          receivedAt: receivedAt.toISOString(),
          ...(body.geo ? { geo: body.geo } : {}),
          scheduledAt: visit.scheduledAt.toISOString(),
          address: visit.address,
          late: flags.late,
          early: flags.early,
          ...(onsiteDue ? { onsiteDueAt: onsiteDue.toISOString(), onsiteOk: checkinAt <= onsiteDue } : {}),
        },
        ticket ? { correlationId: ticket.correlationId } : {},
      );
      this.cancelWatch(visitId);
      return { body: await this.commandResult(tx, visit, ticket), technicianId: tech?.id ?? null };
    });
  }

  /** O12: "Voy en camino": confirmada → en_camino and the customer's WhatsApp (sent without authorization, Pablo 15-12). */
  depart(tx: MesaTx, visitId: string, body: CheckinBody, user: AuthUser | undefined, receivedAt = new Date()): Promise<CommandOutcome<VisitCommandResult>> {
    const claim = { clientEventId: body.clientEventId, op: "depart" as const, targetId: visitId, actorSub: user?.sub, deviceAt: body.at, receivedAt };
    return this.commands.run(tx, claim, 200, async () => {
      const v = await this.lockVisit(tx, visitId);
      const tech = await this.technicians.assertVisitAccess(tx, user, v.technicianId);
      const step = visitTransition(v.status, "depart");
      if (!step.ok) throw fail.conflict(step.code);
      const [u] = await tx
        .update(schema.visits)
        .set({ status: step.to, updatedAt: receivedAt, updatedBy: user?.sub ?? "system" })
        .where(eq(schema.visits.id, visitId))
        .returning();
      const visit = u!;
      const technician = await this.technicianOf(tx, visit);
      const [ticket] = visit.ticketId ? await tx.select().from(schema.tickets).where(eq(schema.tickets.id, visit.ticketId)) : [];
      await this.outbox.enqueue(
        tx,
        VisitaEnCamino,
        {
          visitId,
          ...(visit.ticketId ? { ticketId: visit.ticketId } : {}),
          ...(ticket ? { ticketNumber: ticket.number } : {}),
          ...(visit.accountId ? { accountId: visit.accountId } : {}),
          ...(visit.leadId ? { leadId: visit.leadId } : {}),
          kind: visit.kind,
          technicianName: technician.name,
          address: visit.address,
          scheduledAt: visit.scheduledAt.toISOString(),
          at: receivedAt.toISOString(),
        },
        ticket ? { correlationId: ticket.correlationId } : {},
      );
      return { body: await this.commandResult(tx, visit, ticket ?? null), technicianId: tech?.id ?? null };
    });
  }

  /** O4: the customer's signature (PNG in bucket `firmas`) or the "customer absent" mark of the service form. */
  private async signatureColumns(visitId: string, body: CheckoutBody): Promise<Partial<typeof schema.visits.$inferInsert>> {
    if (!body.signature) return body.customerAbsent ? { customerAbsent: true } : {};
    const png = Buffer.from(body.signature.image.slice(body.signature.image.indexOf(",") + 1), "base64");
    const key = `visitas/${visitId}/firma.png`;
    await this.storage.put("firmas", key, png, "image/png");
    return { signerName: body.signature.name, signerIdNumber: body.signature.idNumber ?? null, signatureKey: key, customerAbsent: false };
  }

  checkout(
    tx: MesaTx,
    visitId: string,
    body: CheckoutBody,
    user: AuthUser | undefined,
    receivedAt = new Date(),
  ): Promise<CommandOutcome<VisitCommandResult>> {
    const claim = { clientEventId: body.clientEventId, op: "checkout" as const, targetId: visitId, actorSub: user?.sub, deviceAt: body.at, receivedAt };
    return this.commands.run(tx, claim, 200, async () => {
      const v = await this.lockVisit(tx, visitId);
      const tech = await this.technicians.assertVisitAccess(tx, user, v.technicianId);
      const step = visitTransition(v.status, "checkout");
      if (!step.ok) throw fail.conflict(step.code);
      await this.lockTicketOf(tx, v); // before the quota row (lock order visit → ticket → quota)
      const corrected = correctDeviceTime({ at: body.at, sentAt: body.sentAt, receivedAt, notBefore: v.createdAt });
      const checkinAt = v.checkinAt ?? corrected;
      const checkoutAt = corrected < checkinAt ? checkinAt : corrected;
      let freed = false;
      if (v.slotId) {
        const [slot] = await tx.select().from(schema.techSlots).where(eq(schema.techSlots.id, v.slotId));
        if (slot && checkoutAt < slot.startAt) {
          await tx.delete(schema.techSlots).where(eq(schema.techSlots.id, slot.id)); // N32: visits.slot_id → null
          freed = true;
        } else if (slot) {
          await tx
            .update(schema.techSlots)
            .set({ status: "hecho", updatedAt: receivedAt, updatedBy: user?.sub ?? "system" })
            .where(eq(schema.techSlots.id, slot.id));
        }
      }
      const [u] = await tx
        .update(schema.visits)
        .set({
          status: step.to,
          checkoutAt,
          checkoutDeviceAt: body.at,
          checkoutReceivedAt: receivedAt,
          checkoutGeo: body.geo ?? null,
          ...(body.summary ? { summary: body.summary } : {}),
          ...(body.checklist ? { checklist: body.checklist } : {}),
          ...(await this.signatureColumns(visitId, body)),
          updatedAt: receivedAt,
          updatedBy: user?.sub ?? "system",
        })
        .where(eq(schema.visits.id, visitId))
        .returning();
      const visit = u!;
      if (freed) await this.agenda.publishSnapshot(tx);
      const quotaRow =
        countsTowardQuota(visit.kind) && visit.accountId && visit.period
          ? await this.quota.recompute(tx, visit.accountId, visit.period, visit.scheduledAt, receivedAt)
          : null;
      const technician = await this.technicianOf(tx, visit);
      const ticket = visit.ticketId
        ? await this.tickets.onVisitCheckout(
            tx,
            visit.ticketId,
            { visitId, summary: body.summary, clientEventId: body.clientEventId, at: checkoutAt, technicianName: technician.name },
            receivedAt,
          )
        : null;
      const [photos] = await tx.select({ n: count() }).from(schema.visitPhotos).where(eq(schema.visitPhotos.visitId, visitId));
      await this.outbox.enqueue(
        tx,
        VisitaCheckout,
        {
          visitId,
          ...(visit.ticketId ? { ticketId: visit.ticketId } : {}),
          ...(visit.accountId ? { accountId: visit.accountId } : {}),
          ...(quotaRow?.contractId ? { contractId: quotaRow.contractId } : {}),
          ...(visit.leadId ? { leadId: visit.leadId } : {}),
          kind: visit.kind,
          technicianId: technician.id,
          at: checkoutAt.toISOString(),
          deviceAt: body.at.toISOString(),
          receivedAt: receivedAt.toISOString(),
          ...(body.geo ? { geo: body.geo } : {}),
          checkinAt: checkinAt.toISOString(),
          durationMin: Math.max(0, Math.round((checkoutAt.getTime() - checkinAt.getTime()) / MINUTE_MS)),
          ...(body.summary ? { summary: body.summary } : {}),
          photos: Number(photos?.n ?? 0),
          billableExtra: visit.billableExtra,
          ...(visit.period ? { period: visit.period } : {}),
          ...(quotaRow ? { quota: { included: quotaRow.included, used: quotaRow.used } } : {}),
        },
        ticket ? { correlationId: ticket.correlationId } : {},
      );
      this.cancelWatch(visitId);
      return { body: await this.commandResult(tx, visit, ticket), technicianId: tech?.id ?? null };
    });
  }

  /** F5.4: the slot stays `hecho` (the technician's time was used); the quota unit is released. */
  noShow(
    tx: MesaTx,
    visitId: string,
    body: NoShowBody,
    user: AuthUser | undefined,
    receivedAt = new Date(),
  ): Promise<CommandOutcome<VisitCommandResult>> {
    const claim = { clientEventId: body.clientEventId, op: "no_show" as const, targetId: visitId, actorSub: user?.sub, deviceAt: body.at, receivedAt };
    return this.commands.run(tx, claim, 200, async () => {
      const v = await this.lockVisit(tx, visitId);
      const tech = await this.technicians.assertVisitAccess(tx, user, v.technicianId);
      const step = visitTransition(v.status, "no_show");
      if (!step.ok) throw fail.conflict(step.code);
      await this.lockTicketOf(tx, v); // before the quota row (lock order visit → ticket → quota)
      const at = correctDeviceTime({ at: body.at, sentAt: body.sentAt, receivedAt, notBefore: v.createdAt });
      if (v.slotId) {
        await tx
          .update(schema.techSlots)
          .set({ status: "hecho", updatedAt: receivedAt, updatedBy: user?.sub ?? "system" })
          .where(eq(schema.techSlots.id, v.slotId));
      }
      const line = formatVisitNote(at, `Cliente ausente${body.note ? `: ${body.note}` : ""}`);
      const [u] = await tx
        .update(schema.visits)
        .set({ status: step.to, notes: appendVisitNote(v.notes, line), updatedAt: receivedAt, updatedBy: user?.sub ?? "system" })
        .where(eq(schema.visits.id, visitId))
        .returning();
      const visit = u!;
      if (countsTowardQuota(visit.kind) && visit.accountId && visit.period) {
        await this.quota.recompute(tx, visit.accountId, visit.period, visit.scheduledAt, receivedAt);
      }
      const technician = await this.technicianOf(tx, visit);
      const ticket = visit.ticketId
        ? await this.tickets.onVisitNoShow(
            tx,
            visit.ticketId,
            { visitId, note: body.note, clientEventId: body.clientEventId, technicianName: technician.name },
            receivedAt,
          )
        : null;
      if (visit.billableExtra) {
        // A1 (D10): a no-show extra visit is never billed; ventas voids its quote.
        const [voided] = await tx
          .update(schema.visits)
          .set({ extraQuoteStatus: "anulada" })
          .where(eq(schema.visits.id, visitId))
          .returning();
        await this.agenda.emitExtraVoided(tx, voided ?? visit, "no_show", receivedAt);
      }
      this.cancelWatch(visitId);
      return { body: await this.commandResult(tx, visit, ticket), technicianId: tech?.id ?? null };
    });
  }

  /** F5.5: a ticket visit's note goes to the ticket timeline; a ticketless one is appended to `visits.notes`. */
  note(
    tx: MesaTx,
    visitId: string,
    body: VisitNoteBody,
    user: AuthUser | undefined,
    receivedAt = new Date(),
  ): Promise<CommandOutcome<VisitCommandResult>> {
    const claim = { clientEventId: body.clientEventId, op: "visit_note" as const, targetId: visitId, actorSub: user?.sub, receivedAt };
    return this.commands.run(tx, claim, 200, async () => {
      const v = await this.lockVisit(tx, visitId);
      const tech = await this.technicians.assertVisitAccess(tx, user, v.technicianId);
      const authorName = tech?.name ?? staffName(user);
      const ticket = v.ticketId
        ? await this.tickets.addVisitNote(
            tx,
            v.ticketId,
            { visitId, body: body.body, clientEventId: body.clientEventId, authorId: user?.sub ?? null, authorName },
            receivedAt,
          )
        : null;
      let visit = v;
      if (!ticket) {
        const [u] = await tx
          .update(schema.visits)
          .set({ notes: appendVisitNote(v.notes, formatVisitNote(receivedAt, body.body)), updatedAt: receivedAt, updatedBy: user?.sub ?? "system" })
          .where(eq(schema.visits.id, visitId))
          .returning();
        visit = u ?? v;
      }
      return { body: await this.commandResult(tx, visit, ticket), technicianId: tech?.id ?? null };
    });
  }

  /** F5.5: the bytes go to Garage after the ledger claim and before commit (deterministic key: a retry overwrites the same object). */
  photo(
    tx: MesaTx,
    visitId: string,
    input: { clientEventId: string; at?: Date | undefined; contentType: string; ext: string; body: Buffer },
    user: AuthUser | undefined,
    receivedAt = new Date(),
  ): Promise<CommandOutcome<VisitCommandResult>> {
    const claim = { clientEventId: input.clientEventId, op: "photo" as const, targetId: visitId, actorSub: user?.sub, deviceAt: input.at, receivedAt };
    return this.commands.run(tx, claim, 201, async () => {
      const v = await this.lockVisit(tx, visitId);
      const tech = await this.technicians.assertVisitAccess(tx, user, v.technicianId);
      const key = `visits/${visitId}/${input.clientEventId}.${input.ext}`;
      try {
        await this.storage.put("fotos", key, input.body, input.contentType);
      } catch (err) {
        this.log.error({ err, visitId, key }, "photo upload to object storage failed");
        throw fail.unavailable();
      }
      const inserted = await tx
        .insert(schema.visitPhotos)
        .values({
          visitId,
          clientEventId: input.clientEventId,
          key,
          contentType: input.contentType,
          bytes: input.body.length,
          takenAt: input.at ?? null,
          createdBy: user?.sub ?? "system",
          updatedBy: user?.sub ?? "system",
          createdAt: receivedAt,
          updatedAt: receivedAt,
        })
        .onConflictDoNothing()
        .returning();
      const [photo] =
        inserted.length > 0
          ? inserted
          : await tx.select().from(schema.visitPhotos).where(eq(schema.visitPhotos.clientEventId, input.clientEventId));
      if (v.ticketId && inserted.length > 0) {
        await this.tickets.addSystemEvent(
          tx,
          v.ticketId,
          {
            kind: "adjunto",
            authorKind: "staff",
            authorId: user?.sub ?? null,
            authorName: tech?.name ?? staffName(user),
            body: "Foto de la visita",
            data: { visitId, photoId: photo?.id ?? null, contentType: input.contentType, bytes: input.body.length },
            dedupeKey: dedupeKeys.pwa(input.clientEventId),
          },
          receivedAt,
        );
      }
      const result = await this.commandResult(tx, v, null);
      return { body: { ...result, ...(photo ? { photoId: photo.id } : {}) }, technicianId: tech?.id ?? null };
    });
  }

  async photoFile(tx: MesaTx, visitId: string, photoId: string): Promise<{ body: Buffer; contentType: string }> {
    const [p] = await tx
      .select()
      .from(schema.visitPhotos)
      .where(and(eq(schema.visitPhotos.id, photoId), eq(schema.visitPhotos.visitId, visitId)));
    if (!p) throw fail.notFound("not_found", "No encontramos esa foto");
    if (!this.storageConfigured) throw fail.unavailable();
    try {
      return { body: await this.storage.get("fotos", p.key), contentType: p.contentType };
    } catch (err) {
      this.log.warn({ err, photoId, key: p.key }, "photo not readable from object storage");
      throw fail.notFound("not_found", "La foto no está disponible en el almacenamiento");
    }
  }

  /** F5.8: `visita.sin_checkin` once per visit, `MESA_CHECKIN_GRACE_MIN` after the start, unless it was checked in or cancelled. */
  async watch(tx: MesaTx, visitId: string, now: Date, opts: { simulated?: boolean | undefined } = {}): Promise<WatchResult> {
    const v = await this.lockVisit(tx, visitId);
    const kind = v.kind;
    const result = (alerted: boolean, reason: WatchResult["reason"]): WatchResult => ({ visitId, alerted, reason });
    if (kind === "preventa" || v.status === "cancelada" || v.status === "no_show") return result(false, "no_aplica");
    if (v.checkinAt !== null || v.status === "en_sitio" || v.status === "hecha") return result(false, "con_llegada");
    if (v.sinCheckinAlertedAt !== null) return result(false, "ya_alertado");
    const graceMin = this.env.MESA_CHECKIN_GRACE_MIN;
    if (v.scheduledAt.getTime() + graceMin * MINUTE_MS > now.getTime()) return result(false, "dentro_de_tolerancia");
    await tx.update(schema.visits).set({ sinCheckinAlertedAt: now, updatedAt: now }).where(eq(schema.visits.id, visitId));
    const [ticket] = v.ticketId ? await tx.select().from(schema.tickets).where(eq(schema.tickets.id, v.ticketId)) : [];
    if (ticket) {
      await this.tickets.addSystemEvent(
        tx,
        ticket.id,
        {
          kind: "visita",
          body: `Sin llegada marcada ${graceMin} minutos después de la hora programada (${fmtWhen(v.scheduledAt)})`,
          data: { visitId, expectedAt: v.scheduledAt.toISOString(), simulated: opts.simulated === true },
          dedupeKey: dedupeKeys.watch(visitId),
        },
        now,
      );
    }
    const technician = await this.technicianOf(tx, v);
    const account = v.accountId ? await this.readModel.account(tx, v.accountId) : undefined;
    await this.outbox.enqueue(
      tx,
      VisitaSinCheckin,
      {
        visitId,
        ...(ticket ? { ticketId: ticket.id, ticketNumber: ticket.number } : {}),
        ...(v.accountId ? { accountId: v.accountId } : {}),
        ...(account ? { company: account.company } : {}),
        kind,
        technicianId: technician.id,
        technicianName: technician.name,
        expectedAt: v.scheduledAt.toISOString(),
        detectedAt: now.toISOString(),
        graceMin,
        address: v.address,
        simulated: opts.simulated === true,
      },
      ticket ? { correlationId: ticket.correlationId } : {},
    );
    return result(true, "alertado");
  }

  /** `POST /dev/visits/:id/checkin-watch {at?}`: the watch as of `at` (default scheduled + grace), simulated. */
  async devWatch(tx: MesaTx, visitId: string, at?: Date): Promise<WatchResult> {
    const [v] = await tx.select({ scheduledAt: schema.visits.scheduledAt }).from(schema.visits).where(eq(schema.visits.id, visitId));
    if (!v) throw fail.notFound("not_found", "No encontramos esa visita");
    const when = at ?? new Date(v.scheduledAt.getTime() + this.env.MESA_CHECKIN_GRACE_MIN * MINUTE_MS);
    return this.watch(tx, visitId, when, { simulated: true });
  }

  /** `POST /visits/:id/cancel`: support and preventive visits only (pre-sale visits are cancelled from ventas). */
  async cancel(tx: MesaTx, visitId: string, reason: string | undefined, user: AuthUser | undefined, now = new Date()): Promise<VisitView> {
    const [v] = await tx.select().from(schema.visits).where(eq(schema.visits.id, visitId));
    if (!v) throw fail.notFound("not_found", "No encontramos esa visita");
    if (v.kind === "preventa") throw fail.conflict("invalid_transition", "Las visitas de preventa se cancelan desde ventas");
    const r = await this.agenda.cancelVisit(tx, visitId, reason, user, now);
    if (!r.ok) {
      if (r.code === "not_found") throw fail.notFound("not_found", "No encontramos esa visita");
      throw fail.conflict("visit_closed");
    }
    if (r.visit.ticketId) {
      await this.tickets.addSystemEvent(
        tx,
        r.visit.ticketId,
        {
          kind: "visita",
          authorKind: user ? "staff" : "sistema",
          authorId: user?.sub ?? null,
          authorName: staffName(user),
          body: `Visita cancelada${reason ? `: ${reason}` : ""}`,
          data: { visitId },
        },
        now,
      );
    }
    if (r.visit.accountId) {
      await this.outbox.enqueue(tx, VisitaAnulada, {
        visitId,
        ...(r.visit.ticketId ? { ticketId: r.visit.ticketId } : {}),
        accountId: r.visit.accountId,
        kind: r.visit.kind,
        scheduledAt: r.visit.scheduledAt.toISOString(),
        at: now.toISOString(),
      });
    }
    this.cancelWatch(visitId);
    const [view] = await loadVisitViews(tx, [r.visit]);
    return view!;
  }

  // ── extra-visit quotes (A1, D10, §5.4) ───────────────────────────────────

  /** `ventas.cotizacion.enviada.v1 {kind visita_extra}`: the visit records its quote and the acceptance deadline. */
  async onExtraQuoteSent(tx: MesaTx, p: QuoteSent, meta: EventMeta, now = new Date()): Promise<void> {
    const ref = p.extraVisit;
    if (!ref) return;
    const v = await this.findVisitForUpdate(tx, ref.visitId);
    if (!v || !v.billableExtra) {
      this.log.warn({ visitId: ref.visitId, quoteId: p.quoteId, causationId: meta.causationId }, "extra-visit quote for an unknown or non-extra visit: ignored");
      return;
    }
    const sendable = (v.status === "confirmada" || v.status === "en_camino") && (v.extraQuoteStatus === null || v.extraQuoteStatus === "pendiente");
    await tx
      .update(schema.visits)
      .set({
        extraQuoteId: p.quoteId,
        extraQuoteNumber: p.number,
        extraQuoteValidUntil: new Date(p.validUntil),
        ...(sendable ? { extraQuoteStatus: "enviada" as const } : {}),
        updatedAt: now,
        updatedBy: "ventas",
      })
      .where(eq(schema.visits.id, v.id));
    if (v.ticketId) {
      await this.tickets.addSystemEvent(
        tx,
        v.ticketId,
        {
          kind: "visita",
          body: `Visita adicional cotizada al cliente: ${p.number} ($${p.total.amount}), aceptación hasta el ${fmtWhen(new Date(p.validUntil))}`,
          data: { visitId: v.id, quoteId: p.quoteId, number: p.number, validUntil: p.validUntil },
          dedupeKey: dedupeKeys.extraQuote(p.quoteId, "enviada"),
        },
        now,
      );
    }
  }

  /** `ventas.cotizacion.aceptada.v1 {kind visita_extra}`: the visit is accepted (Phase 4 bills it once checked out). */
  async onExtraQuoteAccepted(tx: MesaTx, p: QuoteAccepted, meta: EventMeta, now = new Date()): Promise<void> {
    const ref = p.extraVisit;
    if (!ref) return;
    const v = await this.findVisitForUpdate(tx, ref.visitId);
    if (!v || !v.billableExtra) {
      this.log.warn({ visitId: ref.visitId, quoteId: p.quoteId, causationId: meta.causationId }, "extra-visit acceptance for an unknown or non-extra visit: ignored");
      return;
    }
    const number = v.extraQuoteNumber ?? p.quoteId;
    if (v.status === "cancelada" || v.status === "no_show") {
      if (v.ticketId) {
        await this.tickets.addSystemEvent(
          tx,
          v.ticketId,
          {
            kind: "visita",
            body: "La aceptación de la visita adicional llegó con la visita ya cancelada: no se cobra",
            data: { visitId: v.id, quoteId: p.quoteId },
            dedupeKey: dedupeKeys.extraQuote(p.quoteId, "aceptada_tarde"),
          },
          now,
        );
      }
      return;
    }
    await tx
      .update(schema.visits)
      .set({ extraQuoteStatus: "aceptada", extraQuoteId: v.extraQuoteId ?? p.quoteId, updatedAt: now, updatedBy: "ventas" })
      .where(eq(schema.visits.id, v.id));
    if (v.ticketId) {
      await this.tickets.addSystemEvent(
        tx,
        v.ticketId,
        {
          kind: "visita",
          body: `El cliente aceptó la visita adicional (${number})`,
          data: { visitId: v.id, quoteId: p.quoteId },
          dedupeKey: dedupeKeys.extraQuote(p.quoteId, "aceptada"),
        },
        now,
      );
    }
  }

  /** `ventas.visita_extra.rechazada.v1`: the visit is cancelled (or marked rechazada when already under way); never billed. */
  async onExtraQuoteRejected(tx: MesaTx, p: QuoteRejected, meta: EventMeta, now = new Date()): Promise<void> {
    const v = await this.findVisitForUpdate(tx, p.visitId);
    if (!v || !v.billableExtra) {
      this.log.warn({ visitId: p.visitId, quoteId: p.quoteId, causationId: meta.causationId }, "extra-visit rejection for an unknown or non-extra visit: ignored");
      return;
    }
    if (v.status === "cancelada" || v.status === "no_show") return;
    if (v.extraQuoteId === null) {
      await tx.update(schema.visits).set({ extraQuoteId: p.quoteId, extraQuoteNumber: v.extraQuoteNumber ?? p.number }).where(eq(schema.visits.id, v.id));
    }
    if (v.status === "confirmada" || v.status === "en_camino") {
      const r = await this.agenda.cancelVisit(tx, v.id, "Visita adicional no aceptada por el cliente", undefined, now, { extraReason: "rechazada" });
      if (!r.ok) return;
      this.cancelWatch(v.id);
      if (v.ticketId) {
        await this.tickets.deferOnsiteByCustomer(tx, v.ticketId, now);
        await this.tickets.addSystemEvent(
          tx,
          v.ticketId,
          {
            kind: "visita",
            body: "El cliente no necesita la visita adicional: seguimos de forma remota",
            data: { visitId: v.id, quoteId: p.quoteId, ...(p.reason ? { reason: p.reason } : {}) },
            dedupeKey: dedupeKeys.extraQuote(p.quoteId, "rechazada"),
          },
          now,
        );
      }
      return;
    }
    // en_sitio | hecha: the visit is already under way or done; it is simply not billed (P2).
    await tx.update(schema.visits).set({ extraQuoteStatus: "rechazada", updatedAt: now, updatedBy: "ventas" }).where(eq(schema.visits.id, v.id));
    if (v.ticketId) {
      await this.tickets.addSystemEvent(
        tx,
        v.ticketId,
        {
          kind: "visita",
          body: "El cliente rechazó la visita adicional cuando ya estaba en curso: no se cobra",
          data: { visitId: v.id, quoteId: p.quoteId },
          dedupeKey: dedupeKeys.extraQuote(p.quoteId, "rechazada"),
        },
        now,
      );
    }
  }

  /**
   * Sweep (and `POST /dev/visits/:id/extra-quote/expire`): a billable extra visit still `enviada` at its
   * acceptance deadline is cancelled and the customer is told (ventas voids the quote, notificaciones sends
   * `visita_extra_no_aceptada`). A visit never quoted (`pendiente`) is never auto-cancelled. Null when missing.
   */
  async expireExtraVisit(tx: MesaTx, visitId: string, now: Date): Promise<{ expired: boolean; visit: VisitRow } | null> {
    const v = await this.findVisitForUpdate(tx, visitId);
    if (!v) return null;
    const due =
      v.billableExtra &&
      (v.status === "confirmada" || v.status === "en_camino") &&
      v.extraQuoteStatus === "enviada" &&
      v.extraQuoteValidUntil !== null &&
      v.extraQuoteValidUntil.getTime() <= now.getTime();
    if (!due) return { expired: false, visit: v };
    const r = await this.agenda.cancelVisit(tx, v.id, "Visita adicional no aceptada a tiempo", undefined, now, { extraReason: "sin_aceptar" });
    if (!r.ok) return { expired: false, visit: v };
    this.cancelWatch(v.id);
    if (v.ticketId) {
      await this.tickets.deferOnsiteByCustomer(tx, v.ticketId, now);
      await this.tickets.addSystemEvent(
        tx,
        v.ticketId,
        {
          kind: "visita",
          body: "La visita adicional no fue aceptada antes del plazo: la cancelamos y seguimos de forma remota",
          data: { visitId: v.id, quoteId: v.extraQuoteId },
          dedupeKey: dedupeKeys.extraQuote(v.id, "sin_aceptar"),
        },
        now,
      );
    }
    return { expired: true, visit: r.visit };
  }

  /** `POST /dev/visits/:id/extra-quote/expire {at?}`: the sweep's method as of `at` (default: the acceptance deadline). */
  async devExpireExtraVisit(tx: MesaTx, visitId: string, at?: Date): Promise<VisitView> {
    const [v] = await tx.select().from(schema.visits).where(eq(schema.visits.id, visitId));
    if (!v) throw fail.notFound("not_found", "No encontramos esa visita");
    const when = at ?? v.extraQuoteValidUntil ?? new Date();
    const r = await this.expireExtraVisit(tx, visitId, when);
    const [row] = await tx.select().from(schema.visits).where(eq(schema.visits.id, visitId));
    const [view] = await loadVisitViews(tx, [row ?? r?.visit ?? v]);
    return view!;
  }

  /**
   * `POST /admin/extra-visits/republish`: re-emits `mesa.visita_extra.requerida.v1` for future billable visits
   * never quoted (null or `pendiente`), at most 100; ventas is idempotent by `visit_id` (back-fill path, A-16).
   */
  async republishExtraVisits(tx: MesaTx, f: { visitId?: string | undefined; period?: string | undefined }, now = new Date()): Promise<{ emitted: number }> {
    const rows = await tx
      .select()
      .from(schema.visits)
      .where(
        and(
          eq(schema.visits.billableExtra, true),
          inArray(schema.visits.status, ["confirmada", "en_camino"]),
          gt(schema.visits.scheduledAt, now),
          or(isNull(schema.visits.extraQuoteStatus), eq(schema.visits.extraQuoteStatus, "pendiente")),
          f.visitId ? eq(schema.visits.id, f.visitId) : undefined,
          f.period ? eq(schema.visits.period, f.period) : undefined,
        ),
      )
      .orderBy(asc(schema.visits.scheduledAt))
      .limit(REPUBLISH_LIMIT);
    let emitted = 0;
    for (const v of rows) {
      if (!v.accountId || !v.ticketId || !v.period) continue;
      const [t] = await tx.select().from(schema.tickets).where(eq(schema.tickets.id, v.ticketId));
      const [q] = await tx
        .select()
        .from(schema.visitQuotas)
        .where(and(eq(schema.visitQuotas.accountId, v.accountId), eq(schema.visitQuotas.period, v.period)));
      const contractId = q?.contractId ?? null;
      if (!t || !q || !contractId) {
        this.log.warn({ visitId: v.id, period: v.period }, "extra visit without a contract in its month: not republished");
        continue;
      }
      await this.outbox.enqueue(
        tx,
        VisitaExtraRequerida,
        {
          accountId: v.accountId,
          contractId,
          period: v.period,
          visitsUsed: await this.quota.committed(tx, v.accountId, v.period),
          visitsIncluded: q.included,
          ticketId: t.id,
          visitId: v.id,
          scheduledAt: v.scheduledAt.toISOString(),
          ...(TICKET_NUMBER.test(t.number) ? { ticketNumber: t.number } : {}),
        },
        { correlationId: t.correlationId },
      );
      if (v.extraQuoteStatus === null) {
        await tx.update(schema.visits).set({ extraQuoteStatus: "pendiente", updatedAt: now }).where(eq(schema.visits.id, v.id));
      }
      emitted++;
    }
    return { emitted };
  }

  private async findVisitForUpdate(tx: MesaTx, id: string): Promise<VisitRow | undefined> {
    const [v] = await tx.select().from(schema.visits).where(eq(schema.visits.id, id)).for("update");
    return v;
  }

  // ── reads ────────────────────────────────────────────────────────────────

  /** `GET /visits/:id` (tecnico: own visits only). */
  async get(tx: MesaTx, visitId: string, user: AuthUser | undefined): Promise<VisitView> {
    const [v] = await tx.select().from(schema.visits).where(eq(schema.visits.id, visitId));
    if (!v) throw fail.notFound("not_found", "No encontramos esa visita");
    await this.technicians.assertVisitAccess(tx, user, v.technicianId);
    const [view] = await loadVisitViews(tx, [v]);
    return view!;
  }

  /** `GET /visits` (extended): default from now to +30 days; Phase-1 field names kept. */
  async list(tx: MesaTx, q: VisitsQuery): Promise<VisitView[]> {
    const from = q.from ?? new Date();
    const to = q.to ?? addDays(from, 30);
    const conds = [gte(schema.visits.scheduledAt, from), lt(schema.visits.scheduledAt, to)];
    if (q.technicianId) conds.push(eq(schema.visits.technicianId, q.technicianId));
    if (q.accountId) conds.push(eq(schema.visits.accountId, q.accountId));
    if (q.ticketId) conds.push(eq(schema.visits.ticketId, q.ticketId));
    if (q.status) {
      const statuses = q.status.split(",").filter((s): s is VisitStatus => (VISIT_STATUSES as readonly string[]).includes(s));
      conds.push(inArray(schema.visits.status, statuses));
    }
    const rows = await tx
      .select()
      .from(schema.visits)
      .where(and(...conds))
      .orderBy(asc(schema.visits.scheduledAt))
      .limit(1000);
    return loadVisitViews(tx, rows);
  }

  /** `GET /me/visits`: the technician's visits of the window, without cancelled ones, with what the PWA keeps offline. */
  async meVisits(tx: MesaTx, technicianId: string, from: Date, to: Date): Promise<MeVisit[]> {
    const rows = await tx
      .select()
      .from(schema.visits)
      .where(
        and(
          eq(schema.visits.technicianId, technicianId),
          gte(schema.visits.scheduledAt, from),
          lt(schema.visits.scheduledAt, to),
          ne(schema.visits.status, "cancelada"),
        ),
      )
      .orderBy(asc(schema.visits.scheduledAt));
    if (rows.length === 0) return [];
    const views = await loadVisitViews(tx, rows);
    const accounts = await this.readModel.accounts(
      tx,
      rows.map((r) => r.accountId),
    );
    const ticketIds = unique(rows.map((r) => r.ticketId));
    const tickets = ticketIds.length > 0 ? await tx.select().from(schema.tickets).where(inArray(schema.tickets.id, ticketIds)) : [];
    const accountIds = [...accounts.keys()];
    const equipment =
      accountIds.length > 0
        ? await tx
            .select()
            .from(schema.equipment)
            .where(and(inArray(schema.equipment.accountId, accountIds), ne(schema.equipment.status, "retirado")))
            .orderBy(asc(schema.equipment.hostnameNorm))
        : [];
    const ticketById = new Map(tickets.map((t) => [t.id, t]));
    return views.map((view, i) => {
      const v = rows[i]!;
      const account = v.accountId ? accounts.get(v.accountId) : undefined;
      const site = account && v.siteId ? account.sites.find((s) => s.siteId === v.siteId) : undefined;
      const t = v.ticketId ? ticketById.get(v.ticketId) : undefined;
      return {
        ...view,
        account: account
          ? {
              id: account.accountId,
              company: account.company,
              whatsapp: account.whatsapp,
              contacts: account.contacts.map((c) => ({ name: c.name, role: c.role ?? null, phone: c.phone ?? null, email: c.email ?? null })),
            }
          : null,
        site: site ? { id: site.siteId, name: site.name, address: site.address } : null,
        ticket: t
          ? { id: t.id, number: t.number, subject: t.subject, status: t.status, priority: t.priority, kind: t.kind, description: t.description }
          : null,
        equipment: account ? equipment.filter((e) => e.accountId === account.accountId).map(equipmentView) : [],
      };
    });
  }

  /** Tickets linked to the technician's visits of the window (`GET /me/tickets`). */
  async ticketIdsOf(tx: MesaTx, technicianId: string, from: Date, to: Date): Promise<string[]> {
    const rows = await tx
      .select({ ticketId: schema.visits.ticketId })
      .from(schema.visits)
      .where(
        and(
          eq(schema.visits.technicianId, technicianId),
          gte(schema.visits.scheduledAt, from),
          lt(schema.visits.scheduledAt, to),
          ne(schema.visits.status, "cancelada"),
          isNotNull(schema.visits.ticketId),
        ),
      );
    return unique(rows.map((r) => r.ticketId));
  }

  /** `GET /accounts/:id/visit-quota` (404 `account_not_synced` when the account is not in the read model). */
  async quotaOf(tx: MesaTx, accountId: string, period: string, now = new Date()): Promise<QuotaView> {
    const account = await this.readModel.account(tx, accountId);
    if (!account) throw fail.notFound("account_not_synced");
    return this.quota.view(tx, accountId, period, now);
  }

  // ── dev (N39) ────────────────────────────────────────────────────────────

  /**
   * `POST /dev/visits/seed`: the first free calendar slot from now (no notice) of the technician,
   * rows written directly (no `VisitaConfirmada`, so no customer message), an SLA-exempt
   * `TEST E2E visita` ticket, and only the pre-sale snapshot published.
   */
  async devSeed(tx: MesaTx, body: DevSeedVisitBody, now = new Date()): Promise<DevSeedVisitResult> {
    const tech = body.technicianEmail ? await this.technicians.byEmail(tx, body.technicianEmail, true) : await this.technicians.defaultTechnician(tx);
    if (!tech) throw fail.notFound("technician_unknown");
    const account = body.accountId ? await this.readModel.account(tx, body.accountId) : undefined;
    if (body.accountId && !account) throw fail.notFound("account_unknown");
    const { cfg, holidays } = await this.agenda.calendar(tx);
    const occupied = await tx
      .select({ startAt: schema.techSlots.startAt })
      .from(schema.techSlots)
      .where(and(eq(schema.techSlots.technicianId, tech.id), gte(schema.techSlots.startAt, now)));
    const free = freeSlots(
      candidateSlots(cfg, holidays, now, { noticeHours: 0 }),
      occupied.map((o) => o.startAt),
    );
    if (free.length === 0) throw fail.conflict("sin_cupo");
    const ticket = await this.tickets.createTicket(
      tx,
      {
        id: uuidv7(),
        channel: "manual",
        kind: "solicitud",
        priority: "media",
        status: "asignado",
        subject: "TEST E2E visita",
        description: "Visita de prueba creada con /dev/visits/seed",
        accountId: account?.accountId ?? null,
        assigneeId: tech.id,
        notifyCustomer: false,
        openedAt: now,
        slaExempt: true,
        correlationId: uuidv7(),
        createdBy: "dev",
      },
      [{ kind: "sistema", body: "Ticket de prueba (dev/visits/seed)" }],
      { emit: false },
      now,
    );
    if (!ticket) throw fail.conflict("already_done");
    for (const startAt of free.slice(0, 5)) {
      try {
        const visitId = await tx.transaction(async (sp) => {
          const [slot] = await sp
            .insert(schema.techSlots)
            .values({ technicianId: tech.id, startAt, durationMin: body.durationMin, kind: "soporte", status: "reservado", createdBy: "dev", updatedBy: "dev" })
            .returning({ id: schema.techSlots.id });
          const [visit] = await sp
            .insert(schema.visits)
            .values({
              slotId: slot!.id,
              scheduledAt: startAt,
              accountId: account?.accountId ?? null,
              ticketId: ticket.id,
              technicianId: tech.id,
              period: quotaPeriod(startAt),
              kind: "soporte",
              status: "confirmada",
              address: body.address,
              createdBy: "dev",
              updatedBy: "dev",
            })
            .returning({ id: schema.visits.id });
          return visit!.id;
        });
        await this.agenda.publishSnapshot(tx);
        return { visitId, ticketId: ticket.id, technicianId: tech.id, scheduledAt: startAt.toISOString() };
      } catch (err) {
        if (!isUniqueViolation(err)) throw err;
      }
    }
    throw fail.conflict("sin_cupo");
  }

  // ── helpers ──────────────────────────────────────────────────────────────

  /** `checkin-watch-<visitId>` at `scheduled_at + MESA_CHECKIN_GRACE_MIN` (C6: `safely`). */
  scheduleWatch(visitId: string, scheduledAt: Date): void {
    if (!this.jobs.enabled) return;
    const at = new Date(scheduledAt.getTime() + this.env.MESA_CHECKIN_GRACE_MIN * MINUTE_MS);
    safely(this.log, "checkin-watch schedule", () => this.jobs.schedule("checkin-watch", { visitId }, at, checkinWatchJobId(visitId)));
  }

  private cancelWatch(visitId: string): void {
    if (!this.jobs.enabled) return;
    safely(this.log, "checkin-watch cancel", () => this.jobs.cancel(checkinWatchJobId(visitId)));
  }

  private async lockVisit(tx: MesaTx, id: string): Promise<VisitRow> {
    const [v] = await tx.select().from(schema.visits).where(eq(schema.visits.id, id)).for("update");
    if (!v) throw fail.notFound("not_found", "No encontramos esa visita");
    return v;
  }

  /**
   * Row lock of the visit's ticket, taken right after the visit's. Every visit command locks visit → ticket → quota
   * and scheduling locks ticket → quota (F4.2.1, F6.1), so a check-out or no-show that recomputes the quota never
   * deadlocks with a booking for the same ticket and month (§7.1 "safe to run concurrently").
   */
  private async lockTicketOf(tx: MesaTx, v: VisitRow): Promise<void> {
    if (v.ticketId) await tx.select({ id: schema.tickets.id }).from(schema.tickets).where(eq(schema.tickets.id, v.ticketId)).for("update");
  }

  private async technicianOf(tx: MesaTx, v: VisitRow): Promise<TechnicianRow> {
    if (v.technicianId) {
      const t = await this.technicians.byId(tx, v.technicianId);
      if (t) return t;
    }
    return this.agenda.technician(tx);
  }

  private async commandResult(tx: MesaTx, v: VisitRow, ticket: TicketRow | null): Promise<VisitCommandResult> {
    const quota = countsTowardQuota(v.kind) && v.accountId && v.period ? await this.quota.view(tx, v.accountId, v.period, new Date()) : null;
    let ticketStatus = ticket?.status ?? null;
    if (!ticket && v.ticketId) {
      const [t] = await tx.select({ status: schema.tickets.status }).from(schema.tickets).where(eq(schema.tickets.id, v.ticketId));
      ticketStatus = t?.status ?? null;
    }
    return {
      visitId: v.id,
      status: v.status,
      checkinAt: iso(v.checkinAt),
      checkoutAt: iso(v.checkoutAt),
      ticketId: v.ticketId,
      ticketStatus,
      quota,
    };
  }
}
