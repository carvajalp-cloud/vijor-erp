import { Inject, Injectable, NotFoundException } from "@nestjs/common";
import {
  type AlertaCritica,
  type AlertaResuelta,
  type EnlaceCaido,
  type EnlaceRecuperado,
  type MicrosoftUsuarioCambiado,
  type PayloadOf,
  type RespaldoFallido,
  TicketActualizado,
  TicketCerrado,
  TicketCreado,
  TicketResuelto,
  type WhatsappRecibido,
} from "@vijor/events";
import { type AuthUser, type EnqueueOptions, LOGGER, type Logger, OutboxWriter } from "@vijor/service-kit";
import { type SQL, and, asc, count, desc, eq, gt, gte, ilike, inArray, isNotNull, isNull, lt, ne, notInArray, or, sql } from "drizzle-orm";
import { v7 as uuidv7 } from "uuid";

import { classify, securityHint, subjectFrom } from "../domain/classify.js";
import { SUSPENDED_TICKET_NOTE, SUSPENSION_REASON, serviceSuspended, suspensionKeys } from "../domain/contract.js";
import { contactByPhone, samePhone } from "../domain/phone.js";
import { compareQueue } from "../domain/queue.js";
import { periodEnd, periodStart, quotaPeriod } from "../domain/quota.js";
import { securityDisplay } from "../domain/security.js";
import { type SlaState, initialSlaState, isOpenAt, nextOnsiteDay, onsiteDueAt, slaDecision, slaDisplay } from "../domain/sla.js";
import { clip, fmtDateTime, fmtWhen, whatsappDigits } from "../domain/text.js";
import {
  KIND_LABEL,
  OPEN_STATUSES,
  PRIORITY_LABEL,
  RESOLUTION_LABEL,
  type ResolutionCode,
  THANKS_WINDOW_HOURS,
  TICKET_STATUSES,
  type TicketChannel,
  type TicketKind,
  type TicketPriority,
  type TicketStatus,
  canTransition,
  countsAsFirstResponse,
  dedupeKeys,
  formatTicketNumber,
  isOpen,
  isThanksOnly,
  shouldAck,
  ticketRefs,
} from "../domain/ticket.js";
import { addDays, fromPanama, panamaDay, toPanama } from "../domain/time.js";
import type { VisitKind } from "../domain/visit.js";
import type {
  CreateTicketBody,
  PatchTicketBody,
  PortalMessageBody,
  PortalTicketBody,
  ResolveBody,
  StatusBody,
  TicketEventBody,
  TicketListQuery,
} from "../http/dto.js";
import type { HelpdeskStats, SlaPolicyView, TicketDetail, TicketEventView, TicketListItem } from "../http/views.js";
import * as schema from "../infrastructure/db/index.js";

import type { MesaTx } from "./agenda.service.js";
import { type CommandOutcome, ClientCommandsService } from "./client-commands.service.js";
import { type AccountRow, ReadModelService } from "./read-model.service.js";
import { SettingsService } from "./settings.service.js";
import { type SlaContext, SlaService, type TicketRow } from "./sla.service.js";
import { type EventMeta, LOCK_TICKET_REF, actorOf, fail, iso, notAfter, staffName, xactLock } from "./support.js";
import { type NewTicketEvent, type TicketEventRow, hasTicketEvent, insertTicketEvent } from "./ticket-events.js";
import { loadVisitViews, securityIncidentView, ticketEventView } from "./views.js";

type TicketPatch = Partial<typeof schema.tickets.$inferInsert>;
type Actor = NonNullable<EnqueueOptions["actor"]>;
type TicketChange = PayloadOf<typeof TicketActualizado>["change"];

export type WhatsappAction = "ignored" | "skipped" | "duplicate" | "followup" | "adopted" | "thanks" | "created";

const HOUR_MS = 3_600_000;
const OPEN: TicketStatus[] = [...OPEN_STATUSES];
const STATUS_LABEL: Readonly<Record<TicketStatus, string>> = {
  nuevo: "Nuevo",
  asignado: "Asignado",
  en_proceso: "En proceso",
  esperando_cliente: "Esperando al cliente",
  en_sitio: "En sitio",
  resuelto: "Resuelto",
  cerrado: "Cerrado",
};
const MEDIA_EVENT_FALLBACK = "(sin texto)";

/** Phase 5: the portal account a request may touch (tenant + account from the token, D3). */
export interface PortalScope {
  tenantId: string;
  accountId: string;
}
/** `ticket_events.dedupe_key` of a portal message (`portal:<clientRequestId>`). */
export const portalDedupeKey = (clientRequestId: string): string => `portal:${clientRequestId}`;
const PORTAL_TICKET_NOT_FOUND = "No encontramos este ticket.";
const PORTAL_TICKET_CLOSED = "Este ticket ya está resuelto. Si el problema sigue, abre uno nuevo.";
const M365_APPLIED_SUMMARY = "Cambio aplicado automáticamente en Microsoft 365.";

/** 404 `no_encontrado` of the portal (a foreign id is a 404, never a 403; D3). */
export function portalTicketNotFound(): NotFoundException {
  return new NotFoundException({ message: PORTAL_TICKET_NOT_FOUND, errors: [{ path: "", code: "no_encontrado", message: PORTAL_TICKET_NOT_FOUND }] });
}

/** A ticket to insert (every channel goes through `createTicket`: one numbering, one SLA start, one event). */
export interface NewTicket {
  /** uuid v7 for mesa's own tickets; the id pre-allocated by monitoreo for monitoring tickets (N1). */
  id: string;
  channel: TicketChannel;
  kind: TicketKind;
  priority: TicketPriority;
  status?: "nuevo" | "asignado" | undefined;
  subject: string;
  description?: string | null | undefined;
  accountId?: string | null | undefined;
  contractId?: string | null | undefined;
  leadId?: string | null | undefined;
  siteId?: string | null | undefined;
  requesterName?: string | null | undefined;
  requesterPhone?: string | null | undefined;
  requesterEmail?: string | null | undefined;
  contactId?: string | null | undefined;
  customerWhatsapp?: string | null | undefined;
  conversationId?: string | null | undefined;
  externalRef?: string | null | undefined;
  assigneeId?: string | null | undefined;
  notifyCustomer: boolean;
  classification?: schema.Classification | null | undefined;
  link?: schema.TicketLinkInfo | null | undefined;
  openedAt: Date;
  slaExempt: boolean;
  correlationId: string;
  simulated?: boolean | undefined;
  lastAckAt?: Date | undefined;
  createdBy: string;
}
export interface CreateOptions {
  /** The event that caused the ticket (C3: causation). */
  meta?: EventMeta | undefined;
  actor?: Actor | undefined;
  /** false: no `mesa.ticket.creado` (dev seed, N39). */
  emit?: boolean | undefined;
}
interface Resolution {
  code: ResolutionCode;
  /** `resolved_by`: the staff sub, or "sistema". */
  by: string;
  byName: string;
  note?: string | undefined;
  customerSummary?: string | undefined;
  /** false: the resolution never reaches the customer (monitoring resolutions). */
  notifyCustomer?: boolean | undefined;
  meta?: EventMeta | undefined;
  actor?: Actor | undefined;
  extra?: TicketPatch | undefined;
  authorKind?: "staff" | "sistema" | undefined;
  authorId?: string | null | undefined;
}

const escapeLike = (s: string): string => s.replace(/[\\%_]/g, (c) => `\\${c}`);

/**
 * The single ticket queue (F1–F3, F9–F11; decisions 2–4, N1, N9, N12, N16–N18, N33, N41). Every
 * channel gets its `TK-YYYY-NNNN` here; refs are unique among open tickets through lock 7301 +
 * `tickets_open_ref_uq`; every event about a ticket carries its `correlation_id` (C3).
 */
@Injectable()
export class TicketsService {
  constructor(
    @Inject(SlaService) private readonly sla: SlaService,
    @Inject(ReadModelService) private readonly readModel: ReadModelService,
    @Inject(SettingsService) private readonly settings: SettingsService,
    @Inject(ClientCommandsService) private readonly commands: ClientCommandsService,
    @Inject(OutboxWriter) private readonly outbox: OutboxWriter,
    @Inject(LOGGER) private readonly log: Logger,
  ) {}

  // ── numbering and creation ───────────────────────────────────────────────

  /** TK-YYYY-NNNN with the Panamá year (decision 2); the counter upsert serializes concurrent callers. */
  async nextNumber(tx: MesaTx, now: Date): Promise<string> {
    const year = toPanama(now).year;
    const [row] = await tx
      .insert(schema.counters)
      .values({ kind: "TK", year, value: 1 })
      .onConflictDoUpdate({
        target: [schema.counters.kind, schema.counters.year],
        set: { value: sql`${schema.counters.value} + 1`, updatedAt: now },
      })
      .returning({ value: schema.counters.value });
    return formatTicketNumber(year, row!.value);
  }

  /** Inserts a ticket with its number, SLA start (F3.1) and first timeline rows ⇒ `mesa.ticket.creado`. Null when the id already exists. */
  async createTicket(tx: MesaTx, input: NewTicket, events: readonly NewTicketEvent[], opts: CreateOptions, now: Date): Promise<TicketRow | null> {
    const number = await this.nextNumber(tx, now);
    const ctx = await this.sla.context(tx, { contractId: input.contractId ?? null });
    const state: SlaState = {
      ...initialSlaState(),
      ...(input.simulated ? { simulated: true } : {}),
      ...(input.lastAckAt ? { lastAckAt: input.lastAckAt.toISOString() } : {}),
    };
    const account = input.accountId ? await this.readModel.account(tx, input.accountId) : undefined;
    // Phase 4 (P17): one queue and one numbering, but no SLA while the account is suspended; the internal note is the
    // exemption's reason and the mark the reactivation looks for (§17 M4). Tickets exempt for another reason get no note.
    const suspendedExempt = !input.slaExempt && serviceSuspended(account?.status);
    const sla = this.sla.initialColumns(input.openedAt, ctx, input.slaExempt || suspendedExempt, state);
    const [row] = await tx
      .insert(schema.tickets)
      .values({
        id: input.id,
        number,
        correlationId: input.correlationId,
        accountId: input.accountId ?? null,
        contractId: input.contractId ?? null,
        leadId: input.leadId ?? null,
        siteId: input.siteId ?? null,
        channel: input.channel,
        kind: input.kind,
        priority: input.priority,
        status: input.status ?? "nuevo",
        subject: clip(input.subject.trim() || MEDIA_EVENT_FALLBACK, 200),
        description: input.description ? clip(input.description, 4000) : null,
        requesterName: input.requesterName ? clip(input.requesterName, 120) : null,
        requesterPhone: input.requesterPhone ?? null,
        requesterEmail: input.requesterEmail ?? null,
        contactId: input.contactId ?? null,
        customerWhatsapp: whatsappDigits(input.customerWhatsapp),
        conversationId: input.conversationId ?? null,
        externalRef: input.externalRef ?? null,
        assigneeId: input.assigneeId ?? null,
        notifyCustomer: input.notifyCustomer,
        classification: input.classification ?? null,
        link: input.link ?? null,
        openedAt: input.openedAt,
        ...sla,
        createdBy: input.createdBy,
        updatedBy: input.createdBy,
        createdAt: now,
        updatedAt: now,
      })
      .onConflictDoNothing()
      .returning();
    if (!row) {
      this.log.warn({ ticketId: input.id, externalRef: input.externalRef }, "ticket not inserted: it already exists");
      return null;
    }
    for (const e of events) await insertTicketEvent(tx, row.id, e, now);
    if (suspendedExempt) {
      await insertTicketEvent(tx, row.id, { kind: "nota", body: SUSPENDED_TICKET_NOTE, data: { reason: SUSPENSION_REASON }, dedupeKey: suspensionKeys.exempt(row.id) }, now);
    }
    if (opts.emit !== false) {
      const company = account?.company ?? null;
      await this.outbox.enqueue(tx, TicketCreado, this.createdPayload(row, company), this.envelope(row, opts.meta, opts.actor));
    }
    if (row.slaExempt) return row;
    const ticket = row.nextSlaCheckAt && row.nextSlaCheckAt <= now ? (await this.sla.apply(tx, row, now, { ctx })).ticket : row;
    this.sla.schedule(ticket, ctx);
    return ticket;
  }

  /** F2: `POST /tickets` (ERP; e-mail and phone requests are registered this way). */
  async createManual(tx: MesaTx, body: CreateTicketBody, user: AuthUser | undefined, now = new Date()): Promise<TicketDetail> {
    const account = body.accountId ? await this.readModel.account(tx, body.accountId) : undefined;
    if (body.accountId && !account) throw fail.conflict("account_not_synced");
    const site = body.siteId ? account?.sites.find((s) => s.siteId === body.siteId) : undefined;
    if (body.siteId && !site) throw fail.badRequest("site_not_in_account");
    let assigneeName: string | undefined;
    if (body.assigneeId) {
      const [tech] = await tx
        .select({ name: schema.technicians.name })
        .from(schema.technicians)
        .where(eq(schema.technicians.id, body.assigneeId));
      if (!tech) throw fail.notFound("technician_unknown");
      assigneeName = tech.name;
    }
    const contract = account ? await this.readModel.activeContract(tx, account.accountId, now) : null;
    const auto = classify({ text: `${body.subject}\n${body.description ?? ""}` });
    const hint = securityHint(`${body.subject}\n${body.description ?? ""}`);
    const id = uuidv7();
    const manual = body.kind !== undefined && body.priority !== undefined;
    const phone = body.requester?.phone;
    const customerWhatsapp = whatsappDigits(phone) ?? (body.notifyCustomer ? whatsappDigits(account?.whatsapp) : null);
    const notifyCustomer = body.notifyCustomer && customerWhatsapp !== null;
    const contact = account && phone ? contactByPhone(account.contacts, phone) : undefined;
    const name = staffName(user);
    const author = { authorKind: "staff" as const, authorId: user?.sub ?? null, authorName: name };
    const t = await this.createTicket(
      tx,
      {
        id,
        channel: body.channel,
        kind: body.kind ?? auto.kind,
        priority: body.priority ?? auto.priority,
        status: body.assigneeId ? "asignado" : "nuevo",
        subject: body.subject,
        description: body.description ?? null,
        accountId: account?.accountId ?? null,
        contractId: contract?.contractId ?? null,
        leadId: body.leadId ?? null,
        siteId: site?.siteId ?? null,
        requesterName: body.requester?.name ?? contact?.name ?? null,
        requesterPhone: phone ?? null,
        requesterEmail: body.requester?.email ?? null,
        contactId: contact?.contactId ?? null,
        customerWhatsapp,
        assigneeId: body.assigneeId ?? null,
        notifyCustomer,
        classification: {
          ...(manual ? { rule: "manual", auto: false } : { rule: contract ? auto.rule : `${auto.rule}+sin_contrato`, auto: true }),
          ...(hint ? { suspectedSecurity: hint } : {}),
        },
        openedAt: now,
        slaExempt: false,
        correlationId: uuidv7(),
        // N17: the ticket_abierto that notificaciones sends for "Avisar al cliente" is the acknowledgement, so a customer
        // follow-up within 4 h (e.g. the conversation adopting this ticket, N41) does not acknowledge it a second time.
        ...(notifyCustomer ? { lastAckAt: now } : {}),
        createdBy: user?.sub ?? "system",
      },
      [
        { kind: "sistema", body: `Ticket creado por ${name}${assigneeName ? ` y asignado a ${assigneeName}` : ""}`, ...author },
        ...(body.description ? [{ kind: "nota" as const, body: body.description, ...author }] : []),
        ...(hint ? [this.hintEvent(id, hint)] : []),
      ],
      { actor: actorOf(user) },
      now,
    );
    if (!t) throw fail.conflict("already_done");
    return this.detail(tx, t.id, now);
  }

  // ── WhatsApp (F1.3, N2, N9, N17, N18, N41) ──────────────────────────────

  async fromWhatsapp(
    tx: MesaTx,
    p: PayloadOf<typeof WhatsappRecibido>,
    meta: EventMeta,
    now = new Date(),
  ): Promise<{ action: WhatsappAction; ticketId?: string | undefined }> {
    const accountId = p.matchedAccountId;
    if (!accountId) return { action: "ignored" };
    if (new Date(p.receivedAt) < (await this.settings.whatsappTicketsSince(tx))) {
      this.log.info({ messageId: p.messageId, receivedAt: p.receivedAt }, "pre-cutover message skipped");
      return { action: "skipped" };
    }
    const ref = ticketRefs.conversation(p.conversationId);
    await xactLock(tx, LOCK_TICKET_REF, ref);
    if (await hasTicketEvent(tx, dedupeKeys.whatsapp(p.messageId))) return { action: "duplicate" };

    const [open] = await tx
      .select()
      .from(schema.tickets)
      .where(and(eq(schema.tickets.externalRef, ref), inArray(schema.tickets.status, OPEN)))
      .for("update");
    if (open) {
      await this.followUp(tx, open, p, meta, now, false);
      return { action: "followup", ticketId: open.id };
    }
    const adoptable = await this.adoptable(tx, accountId, p.from);
    if (adoptable) {
      await this.followUp(tx, adoptable, p, meta, now, true);
      return { action: "adopted", ticketId: adoptable.id };
    }
    if (isThanksOnly(p.text)) {
      const [resolved] = await tx
        .select()
        .from(schema.tickets)
        .where(
          and(
            eq(schema.tickets.externalRef, ref),
            eq(schema.tickets.status, "resuelto"),
            gte(schema.tickets.resolvedAt, new Date(now.getTime() - THANKS_WINDOW_HOURS * HOUR_MS)),
          ),
        )
        .orderBy(desc(schema.tickets.resolvedAt))
        .limit(1);
      if (resolved) {
        await insertTicketEvent(
          tx,
          resolved.id,
          {
            kind: "mensaje",
            direction: "in",
            authorKind: "cliente",
            authorName: resolved.requesterName ?? p.profileName ?? null,
            body: this.messageBody(p),
            data: this.messageData(p),
            dedupeKey: dedupeKeys.whatsapp(p.messageId),
            at: notAfter(new Date(p.receivedAt), now),
          },
          now,
        );
        return { action: "thanks", ticketId: resolved.id };
      }
    }
    const created = await this.createFromWhatsapp(tx, accountId, p, meta, now);
    return { action: "created", ticketId: created.id };
  }

  /** N41: the newest open ticket of the account without a conversation whose `customer_whatsapp` matches (a manual ticket). */
  private async adoptable(tx: MesaTx, accountId: string, from: string): Promise<TicketRow | null> {
    const rows = await tx
      .select()
      .from(schema.tickets)
      .where(
        and(
          eq(schema.tickets.accountId, accountId),
          isNull(schema.tickets.conversationId),
          isNull(schema.tickets.externalRef),
          isNotNull(schema.tickets.customerWhatsapp),
          inArray(schema.tickets.status, OPEN),
        ),
      )
      .orderBy(desc(schema.tickets.openedAt))
      .limit(20);
    const match = rows.find((t) => samePhone(t.customerWhatsapp, from));
    if (!match) return null;
    const [locked] = await tx
      .select()
      .from(schema.tickets)
      .where(and(eq(schema.tickets.id, match.id), isNull(schema.tickets.conversationId), inArray(schema.tickets.status, OPEN)))
      .for("update");
    return locked ?? null;
  }

  private messageBody(p: PayloadOf<typeof WhatsappRecibido>): string {
    const text = p.text?.trim();
    return text ? (p.text ?? text) : subjectFrom({ mediaType: p.mediaType });
  }

  private messageData(p: PayloadOf<typeof WhatsappRecibido>): Record<string, unknown> {
    return { messageId: p.messageId, ...(p.mediaType ? { mediaType: p.mediaType } : {}) };
  }

  /** F1.3.8: a new ticket with the auto-classification, the contract's response time and `openedAt = min(receivedAt, now)`. */
  private async createFromWhatsapp(
    tx: MesaTx,
    accountId: string,
    p: PayloadOf<typeof WhatsappRecibido>,
    meta: EventMeta,
    now: Date,
  ): Promise<TicketRow> {
    const account = await this.readModel.account(tx, accountId);
    const openedAt = notAfter(new Date(p.receivedAt), now);
    const contract = await this.readModel.activeContract(tx, accountId, openedAt);
    const c = classify({ text: p.text, mediaType: p.mediaType });
    const hint = securityHint(p.text);
    const id = uuidv7();
    const contact = account ? contactByPhone(account.contacts, p.from) : undefined;
    const requesterName = contact?.name ?? p.profileName ?? account?.company ?? null;
    const t = await this.createTicket(
      tx,
      {
        id,
        channel: "whatsapp",
        kind: c.kind,
        priority: c.priority,
        subject: subjectFrom({ text: p.text, mediaType: p.mediaType }),
        description: p.text ?? null,
        accountId,
        contractId: contract?.contractId ?? null,
        requesterName,
        requesterPhone: p.from,
        contactId: contact?.contactId ?? null,
        customerWhatsapp: p.from,
        conversationId: p.conversationId,
        externalRef: ticketRefs.conversation(p.conversationId),
        notifyCustomer: true,
        classification: { rule: contract ? c.rule : `${c.rule}+sin_contrato`, auto: true, ...(hint ? { suspectedSecurity: hint } : {}) },
        openedAt,
        slaExempt: false,
        correlationId: meta.correlationId,
        lastAckAt: now,
        createdBy: "whatsapp",
      },
      [
        {
          kind: "mensaje",
          direction: "in",
          authorKind: "cliente",
          authorName: requesterName,
          body: this.messageBody(p),
          data: this.messageData(p),
          dedupeKey: dedupeKeys.whatsapp(p.messageId),
          at: openedAt,
        },
        ...(hint ? [this.hintEvent(id, hint)] : []),
      ],
      { meta, actor: { kind: "webhook" } },
      now,
    );
    if (!t) throw new Error(`whatsapp ticket for conversation ${p.conversationId} was not created`);
    return t;
  }

  /** F1.5: a follow-up appends, resumes a paused ticket and decides the throttled acknowledgement (N17). No new number. */
  private async followUp(
    tx: MesaTx,
    t: TicketRow,
    p: PayloadOf<typeof WhatsappRecibido>,
    meta: EventMeta,
    now: Date,
    adopted: boolean,
  ): Promise<void> {
    const cal = await this.sla.calendar(tx);
    const [last] = await tx
      .select({ at: schema.ticketEvents.at })
      .from(schema.ticketEvents)
      .where(and(eq(schema.ticketEvents.ticketId, t.id), eq(schema.ticketEvents.kind, "mensaje")))
      .orderBy(desc(schema.ticketEvents.at))
      .limit(1);
    const ev = await insertTicketEvent(
      tx,
      t.id,
      {
        kind: "mensaje",
        direction: "in",
        authorKind: "cliente",
        authorName: t.requesterName ?? p.profileName ?? null,
        body: this.messageBody(p),
        data: this.messageData(p),
        dedupeKey: dedupeKeys.whatsapp(p.messageId),
        at: notAfter(new Date(p.receivedAt), now),
      },
      now,
    );
    if (!ev) return;
    const lastAckAt = t.slaState.lastAckAt ? new Date(t.slaState.lastAckAt) : null;
    const ackCustomer = shouldAck({ now, lastMessageAt: last?.at ?? null, lastAckAt }, cal);
    let patch: TicketPatch = { updatedAt: now, updatedBy: "cliente" };
    if (adopted) patch = { ...patch, conversationId: p.conversationId, externalRef: ticketRefs.conversation(p.conversationId) };
    // A1 (D28): the first follow-up that matches the security hint marks the ticket for the staff; kind and priority never change.
    const hint = !t.classification?.suspectedSecurity && t.kind !== "incidente_seguridad" ? securityHint(p.text) : null;
    if (hint) {
      patch.classification = { ...(t.classification ?? { rule: "sin_clasificar", auto: false }), suspectedSecurity: hint };
      await insertTicketEvent(tx, t.id, this.hintEvent(t.id, hint), now);
    }
    let ctx: SlaContext | undefined;
    let state = t.slaState;
    if (t.status === "esperando_cliente") {
      ctx = await this.sla.context(tx, t);
      const resume = this.sla.resumePatch(t, now, ctx);
      patch = { ...patch, ...resume, status: t.slaState.pausedFromStatus ?? "en_proceso" };
      state = resume.slaState;
    }
    patch.slaState = ackCustomer ? { ...state, lastAckAt: now.toISOString() } : state;
    const [u] = await tx.update(schema.tickets).set(patch).where(eq(schema.tickets.id, t.id)).returning();
    let row = u ?? t;
    if (ctx) {
      row = (await this.sla.apply(tx, row, now, { ctx })).ticket;
      this.sla.schedule(row, ctx);
    }
    await this.outbox.enqueue(
      tx,
      TicketActualizado,
      this.updatedPayload(row, "mensaje_cliente", now, {
        eventRef: ev.id,
        ackCustomer,
        withinBusinessHours: isOpenAt(now, cal),
        ...(ctx ? { previousStatus: t.status } : {}),
        ...(row.conversationId ? {} : { conversationId: p.conversationId }),
        ...(hint ? { suspectedSecurity: hint } : {}),
      }),
      this.envelope(row, meta),
    );
  }

  // ── staff commands ───────────────────────────────────────────────────────

  /** F1.6 / §4.3: `POST /tickets/:id/events` (staff reply ⇒ WhatsApp; internal note emits nothing). */
  addEvent(tx: MesaTx, id: string, body: TicketEventBody, user: AuthUser | undefined, now = new Date()): Promise<CommandOutcome<TicketEventView>> {
    const claim = body.clientEventId
      ? { clientEventId: body.clientEventId, op: "ticket_event" as const, targetId: id, actorSub: user?.sub, receivedAt: now }
      : null;
    return this.commands.run(tx, claim, 201, async () => ({
      body: body.kind === "mensaje" ? await this.reply(tx, id, body, user, now) : await this.note(tx, id, body, user, now),
    }));
  }

  private async reply(tx: MesaTx, id: string, body: TicketEventBody, user: AuthUser | undefined, now: Date): Promise<TicketEventView> {
    const t = await this.lock(tx, id);
    if (!isOpen(t.status)) throw fail.conflict("ticket_closed");
    const account = t.accountId ? await this.readModel.account(tx, t.accountId) : undefined;
    const destination = whatsappDigits(t.customerWhatsapp) ?? whatsappDigits(t.requesterPhone) ?? whatsappDigits(account?.whatsapp);
    if (!destination) throw fail.conflict("no_customer_channel");
    const ctx = await this.sla.context(tx, t);
    const pre = (await this.sla.apply(tx, t, now, { ctx })).ticket;
    const name = staffName(user);
    const ev = await insertTicketEvent(
      tx,
      id,
      {
        kind: "mensaje",
        direction: "out",
        authorKind: "staff",
        authorId: user?.sub ?? null,
        authorName: name,
        body: body.body,
        data: { to: destination },
        ...(body.clientEventId ? { dedupeKey: dedupeKeys.pwa(body.clientEventId) } : {}),
      },
      now,
    );
    if (!ev) throw fail.conflict("already_done");
    const firstResponse = pre.firstResponseAt === null;
    const [u] = await tx
      .update(schema.tickets)
      .set({
        notifyCustomer: true,
        customerWhatsapp: pre.customerWhatsapp ?? destination,
        ...(firstResponse ? { firstResponseAt: now } : {}),
        updatedAt: now,
        updatedBy: user?.sub ?? "system",
      })
      .where(eq(schema.tickets.id, id))
      .returning();
    if (firstResponse) this.sla.cancelResponse(pre, ctx.policy);
    const applied = await this.sla.apply(tx, u!, now, { ctx });
    await this.outbox.enqueue(
      tx,
      TicketActualizado,
      this.updatedPayload(applied.ticket, "respuesta", now, {
        replyText: body.body,
        replyAuthor: clip(name, 120),
        eventRef: ev.id,
        customerWhatsapp: destination,
      }),
      this.envelope(applied.ticket, undefined, actorOf(user)),
    );
    return ticketEventView(ev);
  }

  private async note(tx: MesaTx, id: string, body: TicketEventBody, user: AuthUser | undefined, now: Date): Promise<TicketEventView> {
    const t = await this.lock(tx, id);
    if (t.status === "cerrado") throw fail.conflict("ticket_closed");
    const ev = await insertTicketEvent(
      tx,
      id,
      {
        kind: "nota",
        authorKind: "staff",
        authorId: user?.sub ?? null,
        authorName: staffName(user),
        body: body.body,
        ...(body.clientEventId ? { dedupeKey: dedupeKeys.pwa(body.clientEventId) } : {}),
      },
      now,
    );
    if (!ev) throw fail.conflict("already_done");
    await tx.update(schema.tickets).set({ updatedAt: now, updatedBy: user?.sub ?? "system" }).where(eq(schema.tickets.id, id));
    return ticketEventView(ev);
  }

  /** `POST /tickets/:id/status` (F3.5/F3.6/F3.7): pause, resume, first response; same status → no-op. */
  setStatus(tx: MesaTx, id: string, body: StatusBody, user: AuthUser | undefined, now = new Date()): Promise<CommandOutcome<TicketDetail>> {
    const claim = body.clientEventId
      ? { clientEventId: body.clientEventId, op: "ticket_status" as const, targetId: id, actorSub: user?.sub, receivedAt: now }
      : null;
    return this.commands.run(tx, claim, 200, async () => ({ body: await this.changeStatus(tx, id, body, user, now) }));
  }

  private async changeStatus(tx: MesaTx, id: string, body: StatusBody, user: AuthUser | undefined, now: Date): Promise<TicketDetail> {
    const t = await this.lock(tx, id);
    if (!isOpen(t.status)) throw fail.conflict("ticket_closed");
    if (t.status === body.status) return this.detail(tx, id, now);
    if (!canTransition(t.status, body.status)) throw fail.conflict("invalid_transition");
    const ctx = await this.sla.context(tx, t);
    const pre = (await this.sla.apply(tx, t, now, { ctx })).ticket;
    const resuming = pre.status === "esperando_cliente";
    const pausing = body.status === "esperando_cliente";
    let patch: TicketPatch = { status: body.status, updatedAt: now, updatedBy: user?.sub ?? "system" };
    if (resuming) patch = { ...patch, ...this.sla.resumePatch(pre, now, ctx) };
    if (pausing) patch = { ...patch, ...this.sla.pausePatch(pre, now) };
    const firstResponse = pre.firstResponseAt === null && countsAsFirstResponse({ by: "staff", action: "estado", to: body.status });
    if (firstResponse) patch.firstResponseAt = now;
    const [u] = await tx.update(schema.tickets).set(patch).where(eq(schema.tickets.id, id)).returning();
    if (pausing || firstResponse) this.sla.cancelResponse(pre, ctx.policy);
    const applied = await this.sla.apply(tx, u!, now, { ctx });
    if (resuming) this.sla.schedule(applied.ticket, ctx);
    const name = staffName(user);
    await insertTicketEvent(
      tx,
      id,
      {
        kind: "estado",
        authorKind: "staff",
        authorId: user?.sub ?? null,
        authorName: name,
        body: `Estado: ${STATUS_LABEL[pre.status]} → ${STATUS_LABEL[body.status]}`,
        data: { from: pre.status, to: body.status },
        ...(body.clientEventId ? { dedupeKey: dedupeKeys.pwa(body.clientEventId) } : {}),
      },
      now,
    );
    if (body.note) {
      await insertTicketEvent(tx, id, { kind: "nota", authorKind: "staff", authorId: user?.sub ?? null, authorName: name, body: body.note }, now);
    }
    await this.outbox.enqueue(
      tx,
      TicketActualizado,
      this.updatedPayload(applied.ticket, "estado", now, { previousStatus: pre.status }),
      this.envelope(applied.ticket, undefined, actorOf(user)),
    );
    return this.detail(tx, id, now);
  }

  /** `POST /tickets/:id/assign`: a nuevo ticket becomes asignado; null on asignado goes back to nuevo. */
  async assign(tx: MesaTx, id: string, assigneeId: string | null, user: AuthUser | undefined, now = new Date()): Promise<TicketDetail> {
    const t = await this.lock(tx, id);
    if (!isOpen(t.status)) throw fail.conflict("ticket_closed");
    let assigneeName: string | null = null;
    if (assigneeId) {
      const [tech] = await tx.select({ name: schema.technicians.name }).from(schema.technicians).where(eq(schema.technicians.id, assigneeId));
      if (!tech) throw fail.notFound("technician_unknown");
      assigneeName = tech.name;
    }
    let status = t.status;
    if (assigneeId && t.status === "nuevo") status = "asignado";
    if (!assigneeId && t.status === "asignado") status = "nuevo";
    if (t.assigneeId === assigneeId && status === t.status) return this.detail(tx, id, now);
    const [u] = await tx
      .update(schema.tickets)
      .set({ assigneeId, status, updatedAt: now, updatedBy: user?.sub ?? "system" })
      .where(eq(schema.tickets.id, id))
      .returning();
    await insertTicketEvent(
      tx,
      id,
      {
        kind: "sistema",
        authorKind: "staff",
        authorId: user?.sub ?? null,
        authorName: staffName(user),
        body: assigneeName ? `Asignado a ${assigneeName}` : "Sin responsable asignado",
        data: { assigneeId, from: t.status, to: status },
      },
      now,
    );
    await this.outbox.enqueue(
      tx,
      TicketActualizado,
      this.updatedPayload(u!, "asignacion", now, {
        ...(assigneeName ? { assigneeName } : {}),
        ...(status !== t.status ? { previousStatus: t.status } : {}),
      }),
      this.envelope(u!, undefined, actorOf(user)),
    );
    return this.detail(tx, id, now);
  }

  /** `PATCH /tickets/:id`: staff override of the classification (rule "manual"), subject, site and (admin/coordinador) account. */
  async patch(tx: MesaTx, id: string, body: PatchTicketBody, user: AuthUser | undefined, now = new Date()): Promise<TicketDetail> {
    if (body.accountId !== undefined && !(user?.roles.includes("admin") || user?.roles.includes("coordinador"))) {
      throw fail.forbidden("forbidden_field");
    }
    if (body.kind === "incidente_seguridad") throw fail.badRequest("use_security_endpoint");
    const t = await this.lock(tx, id);
    if (t.status === "cerrado") throw fail.conflict("ticket_closed");
    if (body.kind !== undefined && body.kind !== t.kind && (await this.openSecurityIncident(tx, id))) throw fail.conflict("security_open");
    const patch: TicketPatch = { updatedAt: now, updatedBy: user?.sub ?? "system" };
    let accountId = t.accountId;
    let account: AccountRow | undefined;
    const accountChanged = body.accountId !== undefined && body.accountId !== t.accountId;
    if (body.accountId !== undefined && accountChanged) {
      account = await this.readModel.account(tx, body.accountId);
      if (!account) throw fail.conflict("account_not_synced");
      accountId = account.accountId;
      const contract = await this.readModel.activeContract(tx, accountId, now);
      patch.accountId = accountId;
      patch.contractId = contract?.contractId ?? null;
      if (t.siteId && !account.sites.some((s) => s.siteId === t.siteId)) patch.siteId = null;
    }
    if (body.siteId !== undefined) {
      if (body.siteId === null) patch.siteId = null;
      else {
        account ??= accountId ? await this.readModel.account(tx, accountId) : undefined;
        if (!account?.sites.some((s) => s.siteId === body.siteId)) throw fail.badRequest("site_not_in_account");
        patch.siteId = body.siteId;
      }
    }
    if (body.subject !== undefined) patch.subject = body.subject;
    const reclassified = (body.kind !== undefined && body.kind !== t.kind) || (body.priority !== undefined && body.priority !== t.priority);
    if (body.kind !== undefined) patch.kind = body.kind;
    if (body.priority !== undefined) patch.priority = body.priority;
    if (reclassified) patch.classification = { rule: "manual", auto: false, overriddenBy: user?.sub ?? "system" };
    const [u] = await tx.update(schema.tickets).set(patch).where(eq(schema.tickets.id, id)).returning();
    if (reclassified || accountChanged) {
      await insertTicketEvent(
        tx,
        id,
        {
          kind: "sistema",
          authorKind: "staff",
          authorId: user?.sub ?? null,
          authorName: staffName(user),
          body: reclassified
            ? `Clasificación corregida: ${KIND_LABEL[u!.kind]} · prioridad ${PRIORITY_LABEL[u!.priority]}`
            : `Cuenta corregida: ${account?.company ?? ""}`,
          data: { kind: u!.kind, priority: u!.priority, accountId: u!.accountId },
        },
        now,
      );
      await this.outbox.enqueue(tx, TicketActualizado, this.updatedPayload(u!, "clasificacion", now), this.envelope(u!, undefined, actorOf(user)));
    }
    return this.detail(tx, id, now);
  }

  /** F1.8 / N33: `note` stays internal, only `customerSummary` reaches the customer. */
  resolve(tx: MesaTx, id: string, body: ResolveBody, user: AuthUser | undefined, now = new Date()): Promise<CommandOutcome<TicketDetail>> {
    const claim = body.clientEventId
      ? { clientEventId: body.clientEventId, op: "ticket_resolve" as const, targetId: id, actorSub: user?.sub, receivedAt: now }
      : null;
    return this.commands.run(tx, claim, 200, async () => {
      const t = await this.lock(tx, id);
      if (t.status === "resuelto") throw fail.conflict("already_done");
      if (t.status === "cerrado") throw fail.conflict("ticket_closed");
      await this.resolveLocked(
        tx,
        t,
        {
          code: body.resolutionCode,
          by: user?.sub ?? "system",
          byName: staffName(user),
          note: body.note,
          customerSummary: body.customerSummary,
          actor: actorOf(user),
          authorKind: "staff",
          authorId: user?.sub ?? null,
        },
        now,
      );
      return { body: await this.detail(tx, id, now) };
    });
  }

  /** F1.9: from resuelto only. */
  async close(tx: MesaTx, id: string, note: string | undefined, user: AuthUser | undefined, now = new Date()): Promise<TicketDetail> {
    const t = await this.lock(tx, id);
    if (t.status !== "resuelto") throw fail.conflict("invalid_transition");
    // A1 (§5.2.5): resolving is allowed (containing is not notifying); closing waits for the security follow-up.
    if (await this.openSecurityIncident(tx, id)) throw fail.conflict("security_open");
    const [u] = await tx
      .update(schema.tickets)
      .set({ status: "cerrado", closedAt: now, nextSlaCheckAt: null, updatedAt: now, updatedBy: user?.sub ?? "system" })
      .where(eq(schema.tickets.id, id))
      .returning();
    const name = staffName(user);
    await insertTicketEvent(
      tx,
      id,
      { kind: "estado", authorKind: "staff", authorId: user?.sub ?? null, authorName: name, body: "Ticket cerrado", data: { from: "resuelto", to: "cerrado" } },
      now,
    );
    if (note) await insertTicketEvent(tx, id, { kind: "nota", authorKind: "staff", authorId: user?.sub ?? null, authorName: name, body: note }, now);
    const row = u!;
    await this.outbox.enqueue(
      tx,
      TicketCerrado,
      {
        ticketId: row.id,
        number: row.number,
        ...(row.accountId ? { accountId: row.accountId } : {}),
        ...(row.conversationId ? { conversationId: row.conversationId } : {}),
        closedAt: now.toISOString(),
        closedBy: clip(user?.sub ?? "system", 120),
        ...(row.resolutionCode ? { resolutionCode: row.resolutionCode } : {}),
        ...(row.resolvedAt ? { resolvedAt: row.resolvedAt.toISOString() } : {}),
        ...(row.firstResponseAt ? { firstResponseAt: row.firstResponseAt.toISOString() } : {}),
      },
      this.envelope(row, undefined, actorOf(user)),
    );
    return this.detail(tx, id, now);
  }

  /** Resolution of a locked ticket (staff or system): due SLA decisions are recorded first, then the clock stops ⇒ `mesa.ticket.resuelto`. */
  private async resolveLocked(tx: MesaTx, t: TicketRow, r: Resolution, now: Date): Promise<TicketRow> {
    const ctx = await this.sla.context(tx, t);
    const pre = (await this.sla.apply(tx, t, now, { ctx })).ticket;
    const resume = pre.pausedSince ? this.sla.resumePatch(pre, now, ctx) : null;
    const patch: TicketPatch = {
      ...(resume ?? {}),
      ...(r.extra ?? {}),
      status: "resuelto",
      resolvedAt: now,
      resolvedBy: r.by,
      resolutionCode: r.code,
      resolutionNote: r.note ?? null,
      customerSummary: r.customerSummary ?? null,
      firstResponseAt: pre.firstResponseAt ?? now,
      nextSlaCheckAt: null,
      updatedAt: now,
      updatedBy: r.by,
    };
    const [u] = await tx.update(schema.tickets).set(patch).where(eq(schema.tickets.id, t.id)).returning();
    const row = (await this.sla.apply(tx, u!, now, { ctx })).ticket;
    this.sla.cancelAll(pre, ctx.policy);
    const author = { authorKind: r.authorKind ?? ("sistema" as const), authorId: r.authorId ?? null, authorName: r.byName };
    await insertTicketEvent(
      tx,
      t.id,
      { kind: "estado", ...author, body: `Resolución: ${RESOLUTION_LABEL[r.code]}`, data: { from: pre.status, to: "resuelto", resolutionCode: r.code } },
      now,
    );
    if (r.note) await insertTicketEvent(tx, t.id, { kind: "nota", ...author, body: r.note }, now);
    const st = row.slaState;
    const breached = { respuesta: Boolean(st.breached?.respuesta), sitio: Boolean(st.breached?.sitio) };
    const lateResponse =
      !row.slaExempt && row.firstResponseDueAt !== null && row.firstResponseAt !== null && row.firstResponseAt > row.firstResponseDueAt;
    const slaOk = !breached.respuesta && !breached.sitio && !lateResponse;
    const decision = slaDecision(this.sla.view(row, ctx.policy), now, ctx.cal);
    const company = row.accountId ? (await this.readModel.account(tx, row.accountId))?.company : undefined;
    const wa = whatsappDigits(row.customerWhatsapp);
    await this.outbox.enqueue(
      tx,
      TicketResuelto,
      {
        ticketId: row.id,
        number: row.number,
        ...(row.accountId ? { accountId: row.accountId } : {}),
        ...(row.contractId ? { contractId: row.contractId } : {}),
        ...(row.leadId ? { leadId: row.leadId } : {}),
        ...(company ? { company } : {}),
        ...(row.conversationId ? { conversationId: row.conversationId } : {}),
        ...(wa ? { customerWhatsapp: wa } : {}),
        ...(row.requesterName ? { requesterName: row.requesterName } : {}),
        channel: row.channel,
        kind: row.kind,
        priority: row.priority,
        openedAt: row.openedAt.toISOString(),
        resolvedAt: now.toISOString(),
        resolvedBy: clip(r.by, 120),
        resolutionCode: r.code,
        ...(r.customerSummary ? { customerSummary: r.customerSummary } : {}),
        ...(row.firstResponseAt ? { firstResponseAt: row.firstResponseAt.toISOString() } : {}),
        ...(row.slaExempt ? {} : { responseBusinessMin: Math.max(0, Math.trunc(decision.elapsedBusinessMin)) }),
        slaExempt: row.slaExempt,
        slaOk,
        breached,
        notifyCustomer: r.notifyCustomer === false ? false : row.notifyCustomer,
      },
      this.envelope(row, r.meta, r.actor),
    );
    return row;
  }

  /** System reopening of a resolved ticket (backup failure again, link flap) ⇒ `actualizado {change "reapertura"}`. */
  private async reopen(tx: MesaTx, t: TicketRow, reason: string, meta: EventMeta | undefined, now: Date, extra: TicketPatch = {}): Promise<TicketRow> {
    const [u] = await tx
      .update(schema.tickets)
      .set({
        ...extra,
        status: "en_proceso",
        resolvedAt: null,
        resolvedBy: null,
        resolutionCode: null,
        resolutionNote: null,
        customerSummary: null,
        closedAt: null,
        updatedAt: now,
        updatedBy: "sistema",
      })
      .where(eq(schema.tickets.id, t.id))
      .returning();
    await insertTicketEvent(tx, t.id, { kind: "estado", body: `Reabierto: ${reason}`, data: { from: t.status, to: "en_proceso" } }, now);
    const ctx = await this.sla.context(tx, u!);
    const applied = await this.sla.apply(tx, u!, now, { ctx });
    this.sla.schedule(applied.ticket, ctx);
    await this.outbox.enqueue(
      tx,
      TicketActualizado,
      this.updatedPayload(applied.ticket, "reapertura", now, { previousStatus: t.status }),
      this.envelope(applied.ticket, meta),
    );
    return applied.ticket;
  }

  // ── monitoring (F9–F11, N1, N2) ──────────────────────────────────────────

  private async beforeMonitoreoCutover(tx: MesaTx, meta: EventMeta, info: Record<string, unknown>): Promise<boolean> {
    if (new Date(meta.occurredAt) >= (await this.settings.monitoreoEventsSince(tx))) return false;
    this.log.info({ ...info, occurredAt: meta.occurredAt }, "pre-cutover monitoring event skipped");
    return true;
  }

  /** F9.5: critical RMM alert → ticket with the pre-allocated id (a redelivery inserts nothing). */
  async fromAlert(
    tx: MesaTx,
    p: PayloadOf<typeof AlertaCritica>,
    meta: EventMeta,
    now = new Date(),
  ): Promise<{ action: "created" | "exists" | "skipped"; ticketId: string }> {
    if (await this.beforeMonitoreoCutover(tx, meta, { alertId: p.alertId, ticketId: p.ticketId })) return { action: "skipped", ticketId: p.ticketId };
    const ref = ticketRefs.rmm(p.alertId);
    await xactLock(tx, LOCK_TICKET_REF, ref);
    const [exists] = await tx.select({ id: schema.tickets.id }).from(schema.tickets).where(eq(schema.tickets.id, p.ticketId));
    if (exists) return { action: "exists", ticketId: p.ticketId };
    const [openRef] = await tx
      .select({ id: schema.tickets.id })
      .from(schema.tickets)
      .where(and(eq(schema.tickets.externalRef, ref), inArray(schema.tickets.status, OPEN)));
    if (openRef) return { action: "exists", ticketId: openRef.id };
    const contract = await this.readModel.activeContract(tx, p.accountId, now);
    const t = await this.createTicket(
      tx,
      {
        id: p.ticketId,
        channel: "rmm",
        kind: "alerta_rmm",
        priority: "alta",
        subject: `Alerta en ${p.hostname}: ${clip(p.message, 120)}`,
        description: p.message,
        accountId: p.accountId,
        contractId: contract?.contractId ?? null,
        externalRef: ref,
        notifyCustomer: false,
        classification: { rule: contract ? "alerta_rmm:critica" : "alerta_rmm:critica+sin_contrato", auto: true },
        openedAt: now,
        slaExempt: false,
        correlationId: meta.correlationId,
        simulated: p.simulated,
        createdBy: "monitoreo",
      },
      [
        {
          kind: "sistema",
          body: `Alerta crítica en ${p.hostname}: ${p.message}`,
          data: { alertId: p.alertId, kind: p.kind, agentId: p.agentId, rmmAgentId: p.rmmAgentId, at: p.at, simulated: p.simulated },
        },
      ],
      { meta, actor: { kind: "system" } },
      now,
    );
    return { action: t ? "created" : "exists", ticketId: p.ticketId };
  }

  /** F9.7: auto-resolve unless a person is working on it (esperando_cliente, en_sitio → event only). */
  async fromAlertResolved(
    tx: MesaTx,
    p: PayloadOf<typeof AlertaResuelta>,
    meta: EventMeta,
    now = new Date(),
  ): Promise<{ action: "resolved" | "noted" | "ignored" | "skipped" }> {
    if (await this.beforeMonitoreoCutover(tx, meta, { alertId: p.alertId, ticketId: p.ticketId })) return { action: "skipped" };
    const [t] = await tx.select().from(schema.tickets).where(eq(schema.tickets.id, p.ticketId)).for("update");
    if (!t) {
      this.log.warn({ alertId: p.alertId, ticketId: p.ticketId }, "resolved alert without a mesa ticket");
      return { action: "ignored" };
    }
    if (t.status === "nuevo" || t.status === "asignado" || t.status === "en_proceso") {
      await this.resolveLocked(
        tx,
        t,
        { code: "alerta_resuelta", by: "sistema", byName: "Monitoreo", note: "La alerta se resolvió en el monitoreo", notifyCustomer: false, meta, actor: { kind: "system" } },
        now,
      );
      return { action: "resolved" };
    }
    if (t.status === "esperando_cliente" || t.status === "en_sitio") {
      await insertTicketEvent(
        tx,
        t.id,
        {
          kind: "sistema",
          body: "La alerta se resolvió en el monitoreo",
          data: { alertId: p.alertId, resolvedAt: p.resolvedAt, resolvedBy: p.resolvedBy },
          dedupeKey: `rmm:${p.alertId}:resuelta`,
        },
        now,
      );
      return { action: "noted" };
    }
    return { action: "ignored" };
  }

  /**
   * F10.3 / decision 17: never auto-resolved; a repeat appends to the open ticket, reopens the episode's resolved ticket
   * (the `ticketId` one, or its newest replacement once that one was closed), or opens a new one when that is cerrado.
   */
  async fromBackupFailure(
    tx: MesaTx,
    p: PayloadOf<typeof RespaldoFallido>,
    meta: EventMeta,
    now = new Date(),
  ): Promise<{ action: "created" | "appended" | "reopened" | "duplicate" | "skipped"; ticketId: string }> {
    if (await this.beforeMonitoreoCutover(tx, meta, { agentId: p.agentId, ticketId: p.ticketId })) return { action: "skipped", ticketId: p.ticketId };
    const ref = ticketRefs.backup(p.agentId);
    await xactLock(tx, LOCK_TICKET_REF, ref);
    const dedupe = dedupeKeys.backup(p.agentId, p.checkId);
    if (await hasTicketEvent(tx, dedupe)) return { action: "duplicate", ticketId: p.ticketId };
    const lastOk = p.lastOkAt ? fmtDateTime(new Date(p.lastOkAt)) : "sin registro";
    const data = {
      checkId: p.checkId,
      agentId: p.agentId,
      rmmAgentId: p.rmmAgentId,
      hostname: p.hostname,
      lastOkAt: p.lastOkAt,
      lastCheckAt: p.lastCheckAt,
      consecutiveFailures: p.consecutiveFailures,
      maxAgeHours: p.maxAgeHours,
      ...(p.detail ? { detail: p.detail } : {}),
    };
    const repeat: NewTicketEvent = { kind: "sistema", body: `El respaldo sigue fallando (último correcto: ${lastOk})`, data, dedupeKey: dedupe };
    const [open] = await tx
      .select()
      .from(schema.tickets)
      .where(and(eq(schema.tickets.externalRef, ref), inArray(schema.tickets.status, OPEN)))
      .for("update");
    if (open) {
      await insertTicketEvent(tx, open.id, repeat, now);
      await tx.update(schema.tickets).set({ updatedAt: now, updatedBy: "monitoreo" }).where(eq(schema.tickets.id, open.id));
      return { action: "appended", ticketId: open.id };
    }
    const [previous] = await tx.select().from(schema.tickets).where(eq(schema.tickets.id, p.ticketId)).for("update");
    // monitoreo keeps the first ticketId for the whole episode: once staff closed that ticket, its newest replacement
    // (same ref, opened after it) is the ticket a repeat reopens from resuelto (decision 17).
    const latest = previous?.status === "cerrado" ? ((await this.backupReplacement(tx, ref, previous)) ?? previous) : previous;
    if (latest?.status === "resuelto") {
      await this.reopen(tx, latest, "el respaldo volvió a fallar", meta, now);
      await insertTicketEvent(tx, latest.id, repeat, now);
      return { action: "reopened", ticketId: latest.id };
    }
    const id = previous ? uuidv7() : p.ticketId; // every ticket of the episode cerrado → a new ticket with a fresh uuid
    const contract = await this.readModel.activeContract(tx, p.accountId, now);
    const t = await this.createTicket(
      tx,
      {
        id,
        channel: "rmm",
        kind: "alerta_rmm",
        priority: "alta",
        subject: `Respaldo fallido en ${p.hostname}`,
        description: p.detail ?? `El respaldo de ${p.hostname} falló o lleva más de ${p.maxAgeHours} horas sin completarse.`,
        accountId: p.accountId,
        contractId: contract?.contractId ?? null,
        externalRef: ref,
        notifyCustomer: false,
        classification: { rule: contract ? "alerta_rmm:respaldo" : "alerta_rmm:respaldo+sin_contrato", auto: true },
        openedAt: now,
        slaExempt: false,
        correlationId: meta.correlationId,
        createdBy: "monitoreo",
      },
      [{ kind: "sistema", body: `Respaldo fallido en ${p.hostname} (último correcto: ${lastOk})`, data, dedupeKey: dedupe }],
      { meta, actor: { kind: "system" } },
      now,
    );
    return { action: t ? "created" : "duplicate", ticketId: id };
  }

  /**
   * F10.3: the newest ticket that replaced a closed backup ticket in the same episode (lock 7301 on the ref held by
   * the caller). The ref is per agent, so only tickets opened after the closed one count: an earlier episode's
   * resolved ticket is never reopened (a new episode arrives with a new `ticketId`).
   */
  private async backupReplacement(tx: MesaTx, ref: string, closed: TicketRow): Promise<TicketRow | undefined> {
    const [replacement] = await tx
      .select()
      .from(schema.tickets)
      .where(and(eq(schema.tickets.externalRef, ref), ne(schema.tickets.id, closed.id), gt(schema.tickets.openedAt, closed.openedAt)))
      .orderBy(desc(schema.tickets.openedAt), desc(schema.tickets.createdAt), desc(schema.tickets.id))
      .limit(1)
      .for("update");
    return replacement;
  }

  /**
   * The ticket of a link incident (lock 7301 on its ref held by the caller): the open ticket with the
   * incident's ref, else the newest ticket with that ref, else the id pre-allocated by monitoreo.
   * The incident keeps its first `ticketId` in every event, while a flap after staff closed that
   * ticket lives in a newer one (same ref, fresh id).
   */
  private async linkIncidentTicket(tx: MesaTx, ref: string, ticketId: string): Promise<TicketRow | undefined> {
    const [open] = await tx
      .select()
      .from(schema.tickets)
      .where(and(eq(schema.tickets.externalRef, ref), inArray(schema.tickets.status, OPEN)))
      .for("update");
    if (open) return open;
    const [latest] = await tx
      .select()
      .from(schema.tickets)
      .where(eq(schema.tickets.externalRef, ref))
      .orderBy(desc(schema.tickets.openedAt), desc(schema.tickets.createdAt))
      .limit(1)
      .for("update");
    if (latest) return latest;
    const [byId] = await tx.select().from(schema.tickets).where(eq(schema.tickets.id, ticketId)).for("update");
    return byId;
  }

  /**
   * F11.4: link down → enlace/critica ticket with the pre-allocated id; a flap reopens the resolved
   * ticket; open → event only. A flap after staff closed the ticket (cerrado is final) opens a new
   * ticket with a fresh id and the same ref, as F10.3 does for backups, so an active outage is never
   * missing from the queue (no new customer notice or carrier claim: notificaciones ignores `reopened`).
   */
  async fromLinkDown(
    tx: MesaTx,
    p: PayloadOf<typeof EnlaceCaido>,
    meta: EventMeta,
    now = new Date(),
  ): Promise<{ action: "created" | "reopened" | "noted" | "skipped"; ticketId: string }> {
    if (await this.beforeMonitoreoCutover(tx, meta, { incidentId: p.incidentId, ticketId: p.ticketId })) return { action: "skipped", ticketId: p.ticketId };
    const ref = ticketRefs.link(p.incidentId);
    await xactLock(tx, LOCK_TICKET_REF, ref);
    const t = await this.linkIncidentTicket(tx, ref, p.ticketId);
    const link: schema.TicketLinkInfo = { monitorId: p.monitorId, incidentId: p.incidentId, target: p.target, siteName: p.siteName, downAt: p.downAt };
    const data = {
      incidentId: p.incidentId,
      monitorId: p.monitorId,
      target: p.target,
      downAt: p.downAt,
      detectedAt: p.detectedAt,
      consecutiveFailures: p.consecutiveFailures,
      reopened: p.reopened,
    };
    const downKey = `link:${p.incidentId}:down:${p.detectedAt}`;
    if (!t || t.status === "cerrado") {
      const id = t ? uuidv7() : p.ticketId; // cerrado → a new ticket with a fresh uuid
      const contract = await this.readModel.activeContract(tx, p.accountId, now);
      const created = await this.createTicket(
        tx,
        {
          id,
          channel: "monitor",
          kind: "enlace",
          priority: "critica",
          subject: `Internet caído en ${p.siteName}`,
          description: `El monitoreo detectó la caída del enlace hacia ${p.target} desde el ${fmtWhen(new Date(p.downAt))} (${p.consecutiveFailures} sondeos fallidos seguidos).`,
          accountId: p.accountId,
          contractId: contract?.contractId ?? null,
          siteId: p.siteId,
          externalRef: ref,
          notifyCustomer: false,
          link,
          classification: { rule: contract ? "enlace:caido" : "enlace:caido+sin_contrato", auto: true },
          openedAt: now,
          slaExempt: false,
          correlationId: meta.correlationId,
          createdBy: "monitoreo",
        },
        [
          {
            kind: "sistema",
            body: t ? `El enlace volvió a caer en ${p.siteName} (${p.target}); el ticket ${t.number} ya estaba cerrado` : `Enlace caído en ${p.siteName} (${p.target})`,
            data: { ...data, ...(t ? { previousTicketId: t.id } : {}) },
          },
        ],
        { meta, actor: { kind: "system" } },
        now,
      );
      if (t) {
        await insertTicketEvent(
          tx,
          t.id,
          {
            kind: "sistema",
            body: `El enlace volvió a caer después del cierre del ticket; se abrió el ticket ${created?.number ?? "nuevo"}`,
            data: { ...data, nextTicketId: id },
            dedupeKey: downKey,
          },
          now,
        );
      }
      return { action: created ? "created" : "noted", ticketId: id };
    }
    if (t.status === "resuelto") {
      await this.reopen(tx, t, "el enlace volvió a caer", meta, now, { link });
      return { action: "reopened", ticketId: t.id };
    }
    await insertTicketEvent(tx, t.id, { kind: "sistema", body: "El enlace sigue caído", data, dedupeKey: downKey }, now);
    return { action: "noted", ticketId: t.id };
  }

  /** F11.7: recovery resolves the incident's open ticket (`recuperado`, found by ref after a flap); resolved/closed → event only. */
  async fromLinkRecovered(
    tx: MesaTx,
    p: PayloadOf<typeof EnlaceRecuperado>,
    meta: EventMeta,
    now = new Date(),
  ): Promise<{ action: "resolved" | "noted" | "ignored" | "skipped" }> {
    if (await this.beforeMonitoreoCutover(tx, meta, { incidentId: p.incidentId, ticketId: p.ticketId })) return { action: "skipped" };
    const ref = ticketRefs.link(p.incidentId);
    await xactLock(tx, LOCK_TICKET_REF, ref);
    const t = await this.linkIncidentTicket(tx, ref, p.ticketId);
    if (!t) {
      this.log.warn({ incidentId: p.incidentId, ticketId: p.ticketId }, "link recovery without a mesa ticket");
      return { action: "ignored" };
    }
    const base: schema.TicketLinkInfo = t.link ?? { monitorId: p.monitorId, incidentId: p.incidentId, target: p.target, downAt: p.downAt };
    const link: schema.TicketLinkInfo = { ...base, siteName: base.siteName ?? p.siteName, upAt: p.upAt, downtimeMin: p.downtimeMin };
    if (isOpen(t.status)) {
      await this.resolveLocked(
        tx,
        t,
        {
          code: "recuperado",
          by: "sistema",
          byName: "Monitoreo",
          note: `Enlace recuperado tras ${p.downtimeMin} min`,
          notifyCustomer: false,
          meta,
          actor: { kind: "system" },
          extra: { link },
        },
        now,
      );
      return { action: "resolved" };
    }
    await insertTicketEvent(
      tx,
      t.id,
      {
        kind: "sistema",
        body: `El enlace volvió a funcionar (${p.downtimeMin} min caído)`,
        data: { incidentId: p.incidentId, upAt: p.upAt, downtimeMin: p.downtimeMin },
        dedupeKey: `link:${p.incidentId}:up:${p.upAt}`,
      },
      now,
    );
    if (t.status === "resuelto") await tx.update(schema.tickets).set({ link }).where(eq(schema.tickets.id, t.id));
    return { action: "noted" };
  }

  // ── visits (F4.2.7, F5.2.5, F5.3–F5.5) ───────────────────────────────────

  /** F4.2.7: on-site due set once (N10), customer deferral, `sitio` job, timeline rows. The caller holds the ticket lock. */
  async applyVisitScheduled(
    tx: MesaTx,
    t: TicketRow,
    v: { visitId: string; scheduledAt: Date; billableExtra: boolean; customerRequested: boolean; user: AuthUser | undefined },
    now: Date,
  ): Promise<TicketRow> {
    const ctx = await this.sla.context(tx, t);
    let state: SlaState = { ...t.slaState };
    const patch: TicketPatch = { updatedAt: now, updatedBy: v.user?.sub ?? "system" };
    if (!t.slaExempt) {
      if (t.onsiteDueAt === null) patch.onsiteDueAt = onsiteDueAt(now, ctx.cal);
      if (v.customerRequested && panamaDay(v.scheduledAt) > nextOnsiteDay(now, ctx.cal)) state = { ...state, onsiteDeferredByCustomer: true };
    }
    patch.slaState = state;
    const [u] = await tx.update(schema.tickets).set(patch).where(eq(schema.tickets.id, t.id)).returning();
    const applied = await this.sla.apply(tx, u!, now, { ctx });
    this.sla.schedule(applied.ticket, ctx);
    await insertTicketEvent(
      tx,
      t.id,
      {
        kind: "visita",
        authorKind: v.user ? "staff" : "sistema",
        authorId: v.user?.sub ?? null,
        authorName: staffName(v.user),
        body: `Visita agendada para el ${fmtWhen(v.scheduledAt)}`,
        data: { visitId: v.visitId, billableExtra: v.billableExtra, scheduledAt: v.scheduledAt.toISOString() },
      },
      now,
    );
    if (v.billableExtra) {
      await insertTicketEvent(tx, t.id, { kind: "visita", body: "Visita extra: la cotizamos al cliente", data: { visitId: v.visitId } }, now);
    }
    return applied.ticket;
  }

  /**
   * F5.2.5: the ticket goes to en_sitio, a pause ends, the check-in is the first response (N7) and
   * stops the on-site clock (a late check-in records the `sitio` breach). Decisions due before the
   * (corrected) arrival are recorded as of that instant, so an offline replay is judged fairly.
   */
  async onVisitCheckin(
    tx: MesaTx,
    ticketId: string,
    v: { visitId: string; kind: VisitKind; checkinAt: Date; technicianName: string; clientEventId: string; alertedBefore: boolean },
    now: Date,
  ): Promise<TicketRow | null> {
    const [t] = await tx.select().from(schema.tickets).where(eq(schema.tickets.id, ticketId)).for("update");
    if (!t) return null;
    const event: NewTicketEvent = {
      kind: "visita",
      authorKind: "staff",
      authorName: v.technicianName,
      body: `Llegada marcada por ${v.technicianName}`,
      data: { visitId: v.visitId, at: v.checkinAt.toISOString() },
      dedupeKey: dedupeKeys.pwa(v.clientEventId),
      at: v.checkinAt,
    };
    if (!isOpen(t.status)) {
      if (t.status !== "cerrado") await insertTicketEvent(tx, t.id, event, now);
      return t;
    }
    const at = notAfter(v.checkinAt, now);
    const ctx = await this.sla.context(tx, t);
    const pre = (await this.sla.apply(tx, t, at, { ctx })).ticket;
    const resuming = pre.status === "esperando_cliente";
    let patch: TicketPatch = { updatedAt: now, updatedBy: "tecnico" };
    if (resuming) patch = { ...patch, ...this.sla.resumePatch(pre, now, ctx) };
    const to: TicketStatus = canTransition(pre.status, "en_sitio") ? "en_sitio" : pre.status;
    patch.status = to;
    const firstResponse = pre.firstResponseAt === null && countsAsFirstResponse({ by: "staff", action: "checkin" });
    if (firstResponse) patch.firstResponseAt = at;
    const state: SlaState = { ...(patch.slaState ?? pre.slaState) };
    if (v.kind === "soporte" && !state.onsiteStoppedAt) state.onsiteStoppedAt = at.toISOString();
    patch.slaState = state;
    const [u] = await tx.update(schema.tickets).set(patch).where(eq(schema.tickets.id, t.id)).returning();
    if (firstResponse || resuming) this.sla.cancelResponse(pre, ctx.policy);
    const applied = await this.sla.apply(tx, u!, now, { ctx });
    if (resuming) this.sla.schedule(applied.ticket, ctx);
    await insertTicketEvent(tx, t.id, event, now);
    if (v.alertedBefore) {
      await insertTicketEvent(tx, t.id, { kind: "visita", body: "Llegada recibida después de la alerta", data: { visitId: v.visitId } }, now);
    }
    if (to !== pre.status) {
      await this.outbox.enqueue(
        tx,
        TicketActualizado,
        this.updatedPayload(applied.ticket, "estado", now, { previousStatus: pre.status }),
        this.envelope(applied.ticket),
      );
    }
    return applied.ticket;
  }

  /** F5.3: the ticket goes back from en_sitio to en_proceso; the summary goes to the timeline. */
  async onVisitCheckout(
    tx: MesaTx,
    ticketId: string,
    v: { visitId: string; summary?: string | undefined; clientEventId: string; at: Date; technicianName: string },
    now: Date,
  ): Promise<TicketRow | null> {
    const [t] = await tx.select().from(schema.tickets).where(eq(schema.tickets.id, ticketId)).for("update");
    if (!t) return null;
    if (t.status !== "cerrado") {
      await insertTicketEvent(
        tx,
        t.id,
        {
          kind: "visita",
          authorKind: "staff",
          authorName: v.technicianName,
          body: `Salida: ${v.summary ?? "sin resumen"}`,
          data: { visitId: v.visitId, at: v.at.toISOString() },
          dedupeKey: dedupeKeys.pwa(v.clientEventId),
          at: v.at,
        },
        now,
      );
    }
    if (t.status !== "en_sitio") return t;
    const [u] = await tx
      .update(schema.tickets)
      .set({ status: "en_proceso", updatedAt: now, updatedBy: "tecnico" })
      .where(eq(schema.tickets.id, t.id))
      .returning();
    await this.outbox.enqueue(tx, TicketActualizado, this.updatedPayload(u!, "estado", now, { previousStatus: "en_sitio" }), this.envelope(u!));
    return u!;
  }

  /** F5.4: no-show defers the on-site SLA by the customer (no `sitio` breach). */
  async onVisitNoShow(
    tx: MesaTx,
    ticketId: string,
    v: { visitId: string; note?: string | undefined; clientEventId: string; technicianName: string },
    now: Date,
  ): Promise<TicketRow | null> {
    const [t] = await tx.select().from(schema.tickets).where(eq(schema.tickets.id, ticketId)).for("update");
    if (!t) return null;
    if (t.status !== "cerrado") {
      await insertTicketEvent(
        tx,
        t.id,
        {
          kind: "visita",
          authorKind: "staff",
          authorName: v.technicianName,
          body: `Cliente ausente${v.note ? `: ${v.note}` : ""}`,
          data: { visitId: v.visitId },
          dedupeKey: dedupeKeys.pwa(v.clientEventId),
        },
        now,
      );
    }
    if (!isOpen(t.status)) return t;
    const [u] = await tx
      .update(schema.tickets)
      .set({ slaState: { ...t.slaState, onsiteDeferredByCustomer: true }, updatedAt: now, updatedBy: "tecnico" })
      .where(eq(schema.tickets.id, t.id))
      .returning();
    return (await this.sla.apply(tx, u!, now)).ticket;
  }

  /** F5.5: a visit note of a ticketed visit; null when the ticket is closed (the caller keeps it on the visit). */
  async addVisitNote(
    tx: MesaTx,
    ticketId: string,
    n: { visitId: string; body: string; clientEventId: string; authorId: string | null; authorName: string },
    now: Date,
  ): Promise<TicketRow | null> {
    const [t] = await tx.select().from(schema.tickets).where(eq(schema.tickets.id, ticketId)).for("update");
    if (!t || t.status === "cerrado") return null;
    await insertTicketEvent(
      tx,
      t.id,
      {
        kind: "nota",
        authorKind: "staff",
        authorId: n.authorId,
        authorName: n.authorName,
        body: n.body,
        data: { visitId: n.visitId },
        dedupeKey: dedupeKeys.pwa(n.clientEventId),
      },
      now,
    );
    await tx.update(schema.tickets).set({ updatedAt: now }).where(eq(schema.tickets.id, t.id));
    return t;
  }

  addSystemEvent(tx: MesaTx, ticketId: string, e: NewTicketEvent, now: Date) {
    return insertTicketEvent(tx, ticketId, e, now);
  }

  /**
   * A1 (D10): the customer declined an extra visit, or did not accept it in time: its on-site due counts as
   * deferred by the customer (no `sitio` breach) and the SLA check is re-planned. The caller holds the visit lock.
   */
  async deferOnsiteByCustomer(tx: MesaTx, ticketId: string, now: Date): Promise<TicketRow | null> {
    const [t] = await tx.select().from(schema.tickets).where(eq(schema.tickets.id, ticketId)).for("update");
    if (!t || !isOpen(t.status) || t.slaState.onsiteDeferredByCustomer === true) return t ?? null;
    const [u] = await tx
      .update(schema.tickets)
      .set({ slaState: { ...t.slaState, onsiteDeferredByCustomer: true }, updatedAt: now, updatedBy: "sistema" })
      .where(eq(schema.tickets.id, t.id))
      .returning();
    const ctx = await this.sla.context(tx, u!);
    const applied = await this.sla.apply(tx, u!, now, { ctx });
    this.sla.schedule(applied.ticket, ctx);
    return applied.ticket;
  }

  /** A1: is the ticket's security follow-up still open? */
  async openSecurityIncident(tx: MesaTx, ticketId: string): Promise<boolean> {
    const [r] = await tx
      .select({ status: schema.securityIncidents.status })
      .from(schema.securityIncidents)
      .where(eq(schema.securityIncidents.ticketId, ticketId));
    return r?.status === "abierto";
  }

  /** A1 (D28): the internal timeline row of a security hint (once per ticket). */
  private hintEvent(ticketId: string, hint: string): NewTicketEvent {
    return {
      kind: "sistema",
      body: `Posible incidente de seguridad: «${hint}»`,
      data: { suspectedSecurity: hint },
      dedupeKey: dedupeKeys.security(ticketId, "hint"),
    };
  }

  // ── Phase 5: customer portal and Microsoft 365 (F2, D6, D12; CONTRACT §5.2) ─

  /**
   * F2: `POST /portal/tickets` — channel `portal`, the requester from the token, the account's WhatsApp, the
   * auto-classification and security hint of `createManual`, first row = the customer's message. The caller holds
   * the `portal_ticket` ledger claim (`targetId = accountId`).
   */
  async createFromPortal(
    tx: MesaTx,
    scope: PortalScope,
    body: PortalTicketBody,
    user: AuthUser | undefined,
    now = new Date(),
  ): Promise<TicketRow> {
    const account = await this.readModel.account(tx, scope.accountId);
    if (!account) throw fail.conflict("account_not_synced");
    const site = body.siteId ? account.sites.find((s) => s.siteId === body.siteId) : undefined;
    if (body.siteId && !site) throw fail.badRequest("site_not_in_account");
    const contract = await this.readModel.activeContract(tx, account.accountId, now);
    const text = `${body.subject}\n${body.description ?? ""}`;
    const auto = classify({ text });
    const hint = securityHint(text);
    const id = uuidv7();
    const customerWhatsapp = whatsappDigits(account.whatsapp);
    const notifyCustomer = customerWhatsapp !== null;
    const requesterName = user?.name ?? user?.email ?? account.company;
    const t = await this.createTicket(
      tx,
      {
        id,
        channel: "portal",
        kind: auto.kind,
        priority: auto.priority,
        subject: body.subject,
        description: body.description ?? null,
        accountId: account.accountId,
        contractId: contract?.contractId ?? null,
        siteId: site?.siteId ?? null,
        requesterName,
        requesterEmail: user?.email ?? null,
        customerWhatsapp,
        notifyCustomer,
        classification: { rule: contract ? auto.rule : `${auto.rule}+sin_contrato`, auto: true, ...(hint ? { suspectedSecurity: hint } : {}) },
        openedAt: now,
        slaExempt: false,
        correlationId: uuidv7(),
        // N17: the ticket_abierto that notificaciones sends is the acknowledgement.
        ...(notifyCustomer ? { lastAckAt: now } : {}),
        createdBy: user?.sub ?? "portal",
      },
      [
        {
          kind: "mensaje",
          direction: "in",
          authorKind: "cliente",
          authorId: user?.sub ?? null,
          authorName: requesterName,
          body: body.description ? body.description : body.subject,
          data: { channel: "portal" },
          dedupeKey: portalDedupeKey(body.clientRequestId),
        },
        ...(hint ? [this.hintEvent(id, hint)] : []),
      ],
      { actor: actorOf(user) },
      now,
    );
    if (!t) throw fail.conflict("already_done");
    return t;
  }

  /**
   * F2: `POST /portal/tickets/:id/messages` — a customer message (`in`/`cliente`): 404 when the ticket is not the
   * account's, 409 `ticket_closed` once resolved/closed; resumes a paused ticket like a WhatsApp follow-up and emits
   * `actualizado {change "mensaje_cliente", ackCustomer false}`. The caller holds the `portal_message` claim.
   */
  async customerMessageFromPortal(
    tx: MesaTx,
    scope: PortalScope,
    ticketId: string,
    body: PortalMessageBody,
    user: AuthUser | undefined,
    now = new Date(),
  ): Promise<TicketEventRow> {
    const [t] = await tx
      .select()
      .from(schema.tickets)
      .where(and(eq(schema.tickets.id, ticketId), eq(schema.tickets.accountId, scope.accountId), eq(schema.tickets.tenantId, scope.tenantId)))
      .for("update");
    if (!t) throw portalTicketNotFound();
    if (!isOpen(t.status)) throw fail.conflict("ticket_closed", PORTAL_TICKET_CLOSED);
    const cal = await this.sla.calendar(tx);
    const ev = await insertTicketEvent(
      tx,
      t.id,
      {
        kind: "mensaje",
        direction: "in",
        authorKind: "cliente",
        authorId: user?.sub ?? null,
        authorName: user?.name ?? user?.email ?? t.requesterName ?? null,
        body: body.body,
        data: { channel: "portal" },
        dedupeKey: portalDedupeKey(body.clientRequestId),
      },
      now,
    );
    if (!ev) throw fail.conflict("already_done");
    let patch: TicketPatch = { updatedAt: now, updatedBy: "cliente" };
    // A1 (D28): the first message that matches the security hint marks the ticket for the staff.
    const hint = !t.classification?.suspectedSecurity && t.kind !== "incidente_seguridad" ? securityHint(body.body) : null;
    if (hint) {
      patch.classification = { ...(t.classification ?? { rule: "sin_clasificar", auto: false }), suspectedSecurity: hint };
      await insertTicketEvent(tx, t.id, this.hintEvent(t.id, hint), now);
    }
    let ctx: SlaContext | undefined;
    if (t.status === "esperando_cliente") {
      ctx = await this.sla.context(tx, t);
      patch = { ...patch, ...this.sla.resumePatch(t, now, ctx), status: t.slaState.pausedFromStatus ?? "en_proceso" };
    }
    const [u] = await tx.update(schema.tickets).set(patch).where(eq(schema.tickets.id, t.id)).returning();
    let row = u ?? t;
    if (ctx) {
      row = (await this.sla.apply(tx, row, now, { ctx })).ticket;
      this.sla.schedule(row, ctx);
    }
    await this.outbox.enqueue(
      tx,
      TicketActualizado,
      this.updatedPayload(row, "mensaje_cliente", now, {
        eventRef: ev.id,
        ackCustomer: false,
        withinBusinessHours: isOpenAt(now, cal),
        ...(ctx ? { previousStatus: t.status } : {}),
        ...(hint ? { suspectedSecurity: hint } : {}),
      }),
      this.envelope(row, undefined, actorOf(user)),
    );
    return ev;
  }

  /**
   * D12 / §5.2: `clientes.microsoft.usuario_cambiado` → one ticket with the id pre-allocated by clientes (a redelivery
   * inserts nothing). `aplicado` → created and resolved at `p.at` with `aplicado_automatico` (SLA-exempt, the customer
   * is not notified: they saw the result on screen); `fallido` → an open `media` ticket for the staff.
   */
  async fromM365Change(
    tx: MesaTx,
    p: PayloadOf<typeof MicrosoftUsuarioCambiado>,
    meta: EventMeta,
    now = new Date(),
  ): Promise<{ action: "created" | "resolved" | "exists"; ticketId: string }> {
    const [exists] = await tx.select({ id: schema.tickets.id }).from(schema.tickets).where(eq(schema.tickets.id, p.ticketId));
    if (exists) return { action: "exists", ticketId: p.ticketId };
    const at = notAfter(new Date(p.at), now);
    const account = await this.readModel.account(tx, p.accountId);
    const contract = await this.readModel.activeContract(tx, p.accountId, at);
    const applied = p.status === "aplicado";
    const what = p.action === "alta" ? "alta" : "baja";
    const customerWhatsapp = applied ? null : whatsappDigits(account?.whatsapp);
    const by = p.requestedBy.name ?? (p.requestedBy.kind === "staff" ? "Equipo Vijor" : (account?.company ?? null));
    const t = await this.createTicket(
      tx,
      {
        id: p.ticketId,
        channel: p.requestedBy.app === "portal" ? "portal" : "manual",
        kind: "solicitud",
        priority: applied ? "baja" : "media",
        subject: `Microsoft 365: ${what} de ${p.userPrincipalName}`,
        description: `${what === "alta" ? "Alta" : "Baja"} de ${p.displayName} (${p.userPrincipalName}) en Microsoft 365${by ? `, solicitada por ${by}` : ""}.`,
        accountId: p.accountId,
        contractId: contract?.contractId ?? null,
        requesterName: by,
        customerWhatsapp,
        notifyCustomer: customerWhatsapp !== null,
        classification: { rule: applied ? "m365:aplicado" : "m365:fallido", auto: true },
        openedAt: at,
        slaExempt: applied,
        correlationId: meta.correlationId,
        createdBy: "clientes",
      },
      [
        {
          kind: "sistema",
          body: `Solicitud de Microsoft 365 (${what}) de ${p.userPrincipalName}${p.simulated ? " (simulada)" : ""}`,
          data: { changeId: p.changeId, action: p.action, status: p.status, app: p.requestedBy.app, simulated: p.simulated },
          at,
        },
        ...(applied
          ? []
          : [
              {
                kind: "nota" as const,
                body: `Microsoft 365 rechazó el cambio (código ${p.errorCode ?? "desconocido"}). Revisa el usuario en el centro de administración.`,
                data: { changeId: p.changeId, ...(p.errorCode ? { errorCode: p.errorCode } : {}) },
                at,
              },
            ]),
      ],
      { meta, actor: { kind: "system" } },
      at,
    );
    if (!t) return { action: "exists", ticketId: p.ticketId };
    if (!applied) return { action: "created", ticketId: t.id };
    await this.resolveLocked(
      tx,
      t,
      {
        code: "aplicado_automatico",
        by: "sistema",
        byName: "Microsoft 365",
        customerSummary: M365_APPLIED_SUMMARY,
        notifyCustomer: false,
        meta,
        actor: { kind: "system" },
      },
      at,
    );
    return { action: "resolved", ticketId: t.id };
  }

  // ── reads ────────────────────────────────────────────────────────────────

  async lock(tx: MesaTx, id: string): Promise<TicketRow> {
    const [t] = await tx.select().from(schema.tickets).where(eq(schema.tickets.id, id)).for("update");
    if (!t) throw fail.notFound("not_found", "No encontramos ese ticket");
    return t;
  }

  async listItems(tx: MesaTx, rows: readonly TicketRow[], now: Date): Promise<TicketListItem[]> {
    if (rows.length === 0) return [];
    const cal = await this.sla.calendar(tx);
    const policyOf = await this.sla.policyResolver(tx, rows);
    const accounts = await this.readModel.accounts(
      tx,
      rows.map((r) => r.accountId),
    );
    const techIds = [...new Set(rows.map((r) => r.assigneeId).filter((id): id is string => id !== null))];
    const techs =
      techIds.length > 0
        ? await tx
            .select({ id: schema.technicians.id, name: schema.technicians.name })
            .from(schema.technicians)
            .where(inArray(schema.technicians.id, techIds))
        : [];
    const techById = new Map(techs.map((t) => [t.id, t]));
    const securityIds = rows.filter((r) => r.kind === "incidente_seguridad").map((r) => r.id);
    const records =
      securityIds.length > 0
        ? await tx.select().from(schema.securityIncidents).where(inArray(schema.securityIncidents.ticketId, securityIds))
        : [];
    const recordById = new Map(records.map((r) => [r.ticketId, r]));
    return rows.map((t) => {
      const tech = t.assigneeId ? techById.get(t.assigneeId) : undefined;
      const record = recordById.get(t.id);
      const security = record ? securityDisplay({ knownAt: record.knownAt, status: record.status }, now) : undefined;
      return {
        id: t.id,
        number: t.number,
        subject: t.subject,
        channel: t.channel,
        kind: t.kind,
        priority: t.priority,
        status: t.status,
        accountId: t.accountId,
        company: t.accountId ? (accounts.get(t.accountId)?.company ?? null) : null,
        accountStatus: t.accountId ? (accounts.get(t.accountId)?.status ?? null) : null,
        leadId: t.leadId,
        assignee: tech ? { id: tech.id, name: tech.name } : null,
        externalRef: t.externalRef,
        openedAt: t.openedAt.toISOString(),
        updatedAt: t.updatedAt.toISOString(),
        resolvedAt: iso(t.resolvedAt),
        sla: this.sla.summary(t, policyOf(t), cal, now),
        ...(record && security ? { security: { display: security.state, deadlineAt: record.deadlineAt.toISOString(), hoursLeft: security.hoursLeft } } : {}),
      };
    });
  }

  async detail(tx: MesaTx, id: string, now = new Date()): Promise<TicketDetail> {
    const [t] = await tx.select().from(schema.tickets).where(eq(schema.tickets.id, id));
    if (!t) throw fail.notFound("not_found", "No encontramos ese ticket");
    const [item] = await this.listItems(tx, [t], now);
    const account = t.accountId ? await this.readModel.account(tx, t.accountId) : undefined;
    const events = await tx
      .select()
      .from(schema.ticketEvents)
      .where(eq(schema.ticketEvents.ticketId, t.id))
      .orderBy(asc(schema.ticketEvents.at), asc(schema.ticketEvents.createdAt));
    const visitRows = await tx.select().from(schema.visits).where(eq(schema.visits.ticketId, t.id)).orderBy(asc(schema.visits.scheduledAt));
    const [record] = await tx.select().from(schema.securityIncidents).where(eq(schema.securityIncidents.ticketId, t.id));
    return {
      ...item!,
      description: t.description,
      contractId: t.contractId,
      siteId: t.siteId,
      requester: { name: t.requesterName, phone: t.requesterPhone, email: t.requesterEmail, contactId: t.contactId },
      customerWhatsapp: t.customerWhatsapp,
      conversationId: t.conversationId,
      notifyCustomer: t.notifyCustomer,
      classification: t.classification ?? null,
      security: record ? securityIncidentView(record, now) : null,
      resolutionCode: t.resolutionCode,
      resolutionNote: t.resolutionNote,
      customerSummary: t.customerSummary,
      closedAt: iso(t.closedAt),
      link: t.link ?? null,
      account: account
        ? {
            company: account.company,
            whatsapp: account.whatsapp,
            sites: account.sites.map((s) => ({ siteId: s.siteId, name: s.name, address: s.address, onsiteCoverage: s.onsiteCoverage })),
          }
        : null,
      events: events.map(ticketEventView),
      visits: await loadVisitViews(tx, visitRows),
    };
  }

  /** `GET /tickets`: every open ticket matching the filters plus the newest closed ones, in queue order (§4.3). */
  async list(tx: MesaTx, q: TicketListQuery, now = new Date()): Promise<TicketListItem[]> {
    const conds: SQL[] = [];
    if (q.status) {
      const statuses = q.status.split(",").filter((s): s is TicketStatus => (TICKET_STATUSES as readonly string[]).includes(s));
      conds.push(inArray(schema.tickets.status, statuses));
    }
    if (q.priority) conds.push(eq(schema.tickets.priority, q.priority));
    if (q.channel) conds.push(eq(schema.tickets.channel, q.channel));
    if (q.kind) conds.push(eq(schema.tickets.kind, q.kind));
    if (q.assigneeId === "none") conds.push(isNull(schema.tickets.assigneeId));
    else if (q.assigneeId) conds.push(eq(schema.tickets.assigneeId, q.assigneeId));
    if (q.accountId) conds.push(eq(schema.tickets.accountId, q.accountId));
    if (q.externalRef) conds.push(eq(schema.tickets.externalRef, q.externalRef));
    if (q.q) {
      // The ERP's text filter ("Número, asunto o cliente"): ticket number, subject or the account's company.
      const like = `%${escapeLike(q.q)}%`;
      const companies = tx.select({ accountId: schema.accountRm.accountId }).from(schema.accountRm).where(ilike(schema.accountRm.company, like));
      conds.push(or(ilike(schema.tickets.subject, like), ilike(schema.tickets.number, like), inArray(schema.tickets.accountId, companies))!);
    }
    const rows: TicketRow[] = [];
    if (q.open !== false) {
      rows.push(
        ...(await tx
          .select()
          .from(schema.tickets)
          .where(and(...conds, inArray(schema.tickets.status, OPEN)))
          .orderBy(asc(schema.tickets.openedAt))
          .limit(1000)),
      );
    }
    if (q.open !== true) {
      rows.push(
        ...(await tx
          .select()
          .from(schema.tickets)
          .where(and(...conds, notInArray(schema.tickets.status, OPEN)))
          .orderBy(desc(schema.tickets.openedAt))
          .limit(q.limit)),
      );
    }
    const items = await this.listItems(tx, rows, now);
    return this.sortQueue(items).slice(0, q.limit);
  }

  private sortQueue(items: TicketListItem[]): TicketListItem[] {
    return [...items].sort((a, b) =>
      compareQueue(
        { open: isOpen(a.status), slaState: a.sla.state, priority: a.priority, openedAt: new Date(a.openedAt) },
        { open: isOpen(b.status), slaState: b.sla.state, priority: b.priority, openedAt: new Date(b.openedAt) },
      ),
    );
  }

  /** `GET /stats/helpdesk` (§4.1 definitions). */
  async stats(tx: MesaTx, now = new Date()): Promise<HelpdeskStats> {
    const open = await tx.select().from(schema.tickets).where(inArray(schema.tickets.status, OPEN));
    const cal = await this.sla.calendar(tx);
    const policyOf = await this.sla.policyResolver(tx, open);
    const atRisk = open.filter((t) => slaDisplay(this.sla.view(t, policyOf(t)), now, cal).state === "en_riesgo").length;
    const period = quotaPeriod(now);
    const start = periodStart(period).toISOString();
    const end = periodEnd(period).toISOString();
    const st = schema.tickets.slaState;
    const [breached] = await tx
      .select({ n: count() })
      .from(schema.tickets)
      .where(
        sql`((${st}->'breached'->>'respuesta') >= ${start} and (${st}->'breached'->>'respuesta') < ${end}) or ((${st}->'breached'->>'sitio') >= ${start} and (${st}->'breached'->>'sitio') < ${end})`,
      );
    const p = toPanama(now);
    const dayStart = fromPanama(p.year, p.month, p.day);
    const dayEnd = addDays(dayStart, 1);
    const today = and(
      inArray(schema.visits.kind, ["soporte", "preventiva"]),
      gte(schema.visits.scheduledAt, dayStart),
      lt(schema.visits.scheduledAt, dayEnd),
      notInArray(schema.visits.status, ["cancelada"]),
    );
    const [visitsToday] = await tx.select({ n: count() }).from(schema.visits).where(today);
    const [missing] = await tx
      .select({ n: count() })
      .from(schema.visits)
      .where(and(today, isNotNull(schema.visits.sinCheckinAlertedAt), isNull(schema.visits.checkinAt)));
    return {
      open: open.length,
      unassigned: open.filter((t) => t.assigneeId === null).length,
      atRisk,
      breachedThisMonth: Number(breached?.n ?? 0),
      visitsToday: Number(visitsToday?.n ?? 0),
      missingCheckins: Number(missing?.n ?? 0),
      generatedAt: now.toISOString(),
    };
  }

  /** `GET /me/tickets`: open tickets assigned to the technician or linked to their visits of the window. */
  async meTickets(tx: MesaTx, technicianId: string, visitTicketIds: readonly string[], now = new Date()): Promise<TicketListItem[]> {
    const mine = [eq(schema.tickets.assigneeId, technicianId), ...(visitTicketIds.length > 0 ? [inArray(schema.tickets.id, [...visitTicketIds])] : [])];
    const rows = await tx
      .select()
      .from(schema.tickets)
      .where(and(inArray(schema.tickets.status, OPEN), or(...mine)))
      .limit(500);
    return this.sortQueue(await this.listItems(tx, rows, now));
  }

  async policies(tx: MesaTx): Promise<SlaPolicyView[]> {
    const rows = await tx.select().from(schema.slaPolicies).orderBy(asc(schema.slaPolicies.code));
    return rows.map((r) => ({
      code: r.code,
      responseMinutes: r.responseMinutes,
      onsiteNextBusinessDay: r.onsiteNextBusinessDay,
      escalateAtMinutes1: r.escalateAtMinutes1,
      escalateAtMinutes2: r.escalateAtMinutes2,
    }));
  }

  // ── event payloads (C2: optional fields by spread) ───────────────────────

  envelope(t: { correlationId: string }, meta?: EventMeta, actor?: Actor): EnqueueOptions {
    return { correlationId: t.correlationId, ...(meta ? { causationId: meta.causationId } : {}), ...(actor ? { actor } : {}) };
  }

  private requesterOf(t: TicketRow): NonNullable<PayloadOf<typeof TicketCreado>["requester"]> | null {
    const phone = t.requesterPhone?.trim();
    const r = {
      ...(t.requesterName ? { name: clip(t.requesterName, 120) } : {}),
      ...(phone && phone.length >= 6 && phone.length <= 30 ? { phone } : {}),
      ...(t.requesterEmail ? { email: t.requesterEmail } : {}),
      ...(t.contactId ? { contactId: t.contactId } : {}),
    };
    return Object.keys(r).length > 0 ? r : null;
  }

  private createdPayload(t: TicketRow, company: string | null): PayloadOf<typeof TicketCreado> {
    const requester = this.requesterOf(t);
    const wa = whatsappDigits(t.customerWhatsapp);
    return {
      ticketId: t.id,
      number: t.number,
      ...(t.accountId ? { accountId: t.accountId } : {}),
      ...(t.contractId ? { contractId: t.contractId } : {}),
      ...(t.leadId ? { leadId: t.leadId } : {}),
      ...(t.siteId ? { siteId: t.siteId } : {}),
      ...(company ? { company } : {}),
      channel: t.channel,
      kind: t.kind,
      priority: t.priority,
      status: t.status,
      subject: t.subject,
      ...(t.description ? { description: t.description } : {}),
      ...(requester ? { requester } : {}),
      ...(t.conversationId ? { conversationId: t.conversationId } : {}),
      ...(wa ? { customerWhatsapp: wa } : {}),
      ...(t.externalRef ? { externalRef: t.externalRef } : {}),
      ...(t.assigneeId ? { assigneeId: t.assigneeId } : {}),
      openedAt: t.openedAt.toISOString(),
      slaExempt: t.slaExempt,
      ...(t.slaPolicyCode ? { slaPolicyCode: t.slaPolicyCode } : {}),
      ...(t.slaClockStartsAt ? { slaClockStartsAt: t.slaClockStartsAt.toISOString() } : {}),
      ...(t.firstResponseDueAt ? { slaResponseDueAt: t.firstResponseDueAt.toISOString() } : {}),
      ...(t.onsiteDueAt ? { slaOnsiteDueAt: t.onsiteDueAt.toISOString() } : {}),
      ...(t.classification
        ? {
            classification: {
              rule: clip(t.classification.rule, 200),
              auto: t.classification.auto,
              // A1 (§5.6): the hint is only an alert while the ticket is not yet a confirmed security incident.
              ...(t.classification.suspectedSecurity && t.kind !== "incidente_seguridad" ? { suspectedSecurity: t.classification.suspectedSecurity.slice(0, 60) } : {}),
            },
          }
        : {}),
      notifyCustomer: t.notifyCustomer,
    };
  }

  updatedPayload(
    t: TicketRow,
    change: TicketChange,
    now: Date,
    extra: Partial<PayloadOf<typeof TicketActualizado>> = {},
  ): PayloadOf<typeof TicketActualizado> {
    const wa = whatsappDigits(t.customerWhatsapp);
    return {
      ticketId: t.id,
      number: t.number,
      ...(t.accountId ? { accountId: t.accountId } : {}),
      ...(t.conversationId ? { conversationId: t.conversationId } : {}),
      ...(wa ? { customerWhatsapp: wa } : {}),
      notifyCustomer: t.notifyCustomer,
      change,
      status: t.status,
      kind: t.kind,
      priority: t.priority,
      ...(t.assigneeId ? { assigneeId: t.assigneeId } : {}),
      slaPaused: t.pausedSince !== null,
      ...(t.firstResponseDueAt && !t.slaExempt ? { slaResponseDueAt: t.firstResponseDueAt.toISOString() } : {}),
      ...(t.firstResponseAt ? { firstResponseAt: t.firstResponseAt.toISOString() } : {}),
      at: now.toISOString(),
      ...extra,
    };
  }
}
