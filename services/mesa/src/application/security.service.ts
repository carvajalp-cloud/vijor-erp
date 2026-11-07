import { Inject, Injectable } from "@nestjs/common";
import { IncidenteSeguridadAviso, type PayloadOf, TicketActualizado } from "@vijor/events";
import { type AuthUser, LOGGER, type Logger, OutboxWriter } from "@vijor/service-kit";
import { eq } from "drizzle-orm";

import {
  type ClockStage,
  type SecurityStage,
  type SecurityState,
  confirmPlan,
  dueStages,
  hoursLeft,
  nextCheckAt,
  validateKnownAt,
} from "../domain/security.js";
import { clip, fmtWhen, whatsappDigits } from "../domain/text.js";
import { dedupeKeys, isOpen } from "../domain/ticket.js";
import type { CloseSecurityBody, ConfirmSecurityBody, UpdateSecurityBody } from "../http/dto.js";
import type { SecurityEvaluation, TicketDetail } from "../http/views.js";
import * as schema from "../infrastructure/db/index.js";

import type { MesaTx } from "./agenda.service.js";
import { ReadModelService } from "./read-model.service.js";
import type { TicketRow } from "./sla.service.js";
import { actorOf, fail, staffName } from "./support.js";
import { insertTicketEvent } from "./ticket-events.js";
import { TicketsService } from "./tickets.service.js";
import { type SecurityIncidentRow, securityIncidentView } from "./views.js";

type AvisoPayload = PayloadOf<typeof IncidenteSeguridadAviso>;

/** Timeline text of each clock stage (staff-facing, Spanish of Panamá). */
function stageBody(stage: ClockStage, left: number): string {
  switch (stage) {
    case "recordatorio_24h":
    case "recordatorio_48h":
      return `Recordatorio al cliente: quedan ${left} horas del plazo de 72 horas para informar a la ANTAI`;
    case "alerta_66h":
      return `Alerta interna: quedan ${left} horas del plazo de 72 horas del cliente para informar a la ANTAI`;
    case "vencido":
      return "Venció el plazo de 72 horas del cliente para informar a la ANTAI";
  }
}

/**
 * The security incident of a ticket (A1, D27–D29, §5.2.5): confirmation by a person (never by the
 * hint), the 72-calendar-hour clock driven by the 60-s sweep, the register fields and the closing.
 * Every path locks the ticket, then the record (`FOR UPDATE`); a stage is emitted exactly once
 * (row lock + `state.sent` + the `sec:<ticketId>:<stage>` dedupe key). Never an SLA breach, never a credit.
 */
@Injectable()
export class SecurityService {
  constructor(
    @Inject(TicketsService) private readonly tickets: TicketsService,
    @Inject(ReadModelService) private readonly readModel: ReadModelService,
    @Inject(OutboxWriter) private readonly outbox: OutboxWriter,
    @Inject(LOGGER) private readonly log: Logger,
  ) {}

  /** `POST /tickets/:id/security`: kind incidente_seguridad, priority crítica, the record and the immediate notice. */
  async confirm(tx: MesaTx, ticketId: string, body: ConfirmSecurityBody, user: AuthUser | undefined, now = new Date()): Promise<TicketDetail> {
    const t = await this.tickets.lock(tx, ticketId);
    if (!isOpen(t.status)) throw fail.conflict("ticket_closed");
    if (!t.accountId) throw fail.conflict("sin_cuenta", "El ticket no tiene cliente: asígnale una cuenta antes de confirmar el incidente de seguridad");
    if (await this.record(tx, ticketId, false)) throw fail.conflict("security_exists");
    const knownAt = body.knownAt ?? now;
    if (!validateKnownAt(knownAt, now, t.openedAt).ok) throw fail.badRequest("known_at_invalid");
    const plan = confirmPlan(knownAt, now);
    const name = staffName(user);
    const confirmedBy = clip(name, 120);

    const [u] = await tx
      .update(schema.tickets)
      .set({ kind: "incidente_seguridad", priority: "critica", updatedAt: now, updatedBy: user?.sub ?? "system" })
      .where(eq(schema.tickets.id, t.id))
      .returning();
    const ticket = u!;
    await insertTicketEvent(
      tx,
      t.id,
      {
        kind: "sistema",
        authorKind: "staff",
        authorId: user?.sub ?? null,
        authorName: name,
        body: `Incidente de seguridad confirmado por ${name}. Plazo del cliente para informar a la ANTAI: ${fmtWhen(plan.deadlineAt)}`,
        data: { knownAt: knownAt.toISOString(), deadlineAt: plan.deadlineAt.toISOString(), detectedBy: body.detectedBy, skipped: plan.skipped },
        dedupeKey: dedupeKeys.security(t.id, "confirmado"),
      },
      now,
    );
    const sent: Record<string, string> = { confirmado: now.toISOString() };
    for (const s of plan.dueNow) sent[s] = now.toISOString();
    const [record] = await tx
      .insert(schema.securityIncidents)
      .values({
        ticketId: t.id,
        accountId: t.accountId,
        knownAt,
        deadlineAt: plan.deadlineAt,
        status: "abierto",
        detectedBy: body.detectedBy,
        personalData: body.personalData,
        summary: body.summary ?? null,
        measures: body.measures ?? null,
        dataCategories: body.dataCategories ?? [],
        affectedEstimate: body.affectedEstimate ?? null,
        confirmedBy,
        confirmedAt: now,
        state: { sent, skipped: [...plan.skipped] },
        nextCheckAt: plan.nextCheckAt,
        createdBy: user?.sub ?? "system",
        updatedBy: user?.sub ?? "system",
        createdAt: now,
        updatedAt: now,
      })
      .returning();
    const envelope = this.tickets.envelope(ticket, undefined, actorOf(user));
    await this.outbox.enqueue(tx, TicketActualizado, this.tickets.updatedPayload(ticket, "clasificacion", now), envelope);
    await this.emit(tx, ticket, record!, "confirmado", now, false, envelope);
    for (const stage of plan.dueNow) {
      await insertTicketEvent(
        tx,
        t.id,
        { kind: "sistema", body: stageBody(stage as ClockStage, 0), data: { stage }, dedupeKey: dedupeKeys.security(t.id, stage) },
        now,
      );
      await this.emit(tx, ticket, record!, stage, now, false, envelope);
    }
    this.log.info({ ticketId: t.id, knownAt, skipped: plan.skipped, dueNow: plan.dueNow }, "security incident confirmed");
    return this.tickets.detail(tx, t.id, now);
  }

  /** `PATCH /tickets/:id/security`: register and customer-facing fields; no event (the next notice carries them). */
  async update(tx: MesaTx, ticketId: string, body: UpdateSecurityBody, user: AuthUser | undefined, now = new Date()): Promise<TicketDetail> {
    await this.tickets.lock(tx, ticketId);
    const r = await this.record(tx, ticketId, true);
    if (!r) throw fail.notFound("security_unknown");
    if (r.status === "cerrado") throw fail.conflict("security_closed");
    await tx
      .update(schema.securityIncidents)
      .set({
        ...(body.summary !== undefined ? { summary: body.summary } : {}),
        ...(body.measures !== undefined ? { measures: body.measures } : {}),
        ...(body.personalData !== undefined ? { personalData: body.personalData } : {}),
        ...(body.dataCategories !== undefined ? { dataCategories: body.dataCategories } : {}),
        ...(body.affectedEstimate !== undefined ? { affectedEstimate: body.affectedEstimate } : {}),
        updatedAt: now,
        updatedBy: user?.sub ?? "system",
      })
      .where(eq(schema.securityIncidents.ticketId, ticketId));
    await insertTicketEvent(
      tx,
      ticketId,
      { kind: "nota", authorKind: "staff", authorId: user?.sub ?? null, authorName: staffName(user), body: "Detalle del incidente actualizado" },
      now,
    );
    return this.tickets.detail(tx, ticketId, now);
  }

  /** `POST /tickets/:id/security/close`: the follow-up ends (the customer informed ANTAI, or no personal data); no further notice. */
  async close(tx: MesaTx, ticketId: string, body: CloseSecurityBody, user: AuthUser | undefined, now = new Date()): Promise<TicketDetail> {
    await this.tickets.lock(tx, ticketId);
    const r = await this.record(tx, ticketId, true);
    if (!r) throw fail.notFound("security_unknown");
    if (r.status === "cerrado") throw fail.conflict("security_closed");
    const reported = body.customerReportedAt ?? (body.reason === "notificado_por_cliente" ? now : null);
    if (reported && reported.getTime() > now.getTime()) throw fail.badRequest("known_at_invalid");
    await tx
      .update(schema.securityIncidents)
      .set({
        status: "cerrado",
        closedReason: body.reason,
        closeNote: body.note,
        customerReportedAt: reported,
        closedAt: now,
        closedBy: clip(staffName(user), 120),
        nextCheckAt: null,
        updatedAt: now,
        updatedBy: user?.sub ?? "system",
      })
      .where(eq(schema.securityIncidents.ticketId, ticketId));
    const reason = body.reason === "notificado_por_cliente" ? "El cliente informó a la ANTAI" : "No aplica: no hubo datos personales afectados";
    await insertTicketEvent(
      tx,
      ticketId,
      {
        kind: "sistema",
        authorKind: "staff",
        authorId: user?.sub ?? null,
        authorName: staffName(user),
        body: `Seguimiento del incidente cerrado: ${reason}. ${body.note}`,
        data: { reason: body.reason, customerReportedAt: reported?.toISOString() ?? null },
        dedupeKey: dedupeKeys.security(ticketId, "cerrado"),
      },
      now,
    );
    return this.tickets.detail(tx, ticketId, now);
  }

  /**
   * The clock stages due at `now` (sweep and dev endpoint), exactly once each. Null when the ticket
   * has no record. `simulated` (dev evaluation) marks the notices and the record.
   */
  async evaluate(tx: MesaTx, ticketId: string, now: Date, opts: { simulated?: boolean | undefined } = {}): Promise<SecurityEvaluation | null> {
    const [t] = await tx.select().from(schema.tickets).where(eq(schema.tickets.id, ticketId)).for("update");
    const r = t ? await this.record(tx, ticketId, true) : undefined;
    if (!t || !r) return null;
    const due = dueStages({ knownAt: r.knownAt, status: r.status, state: r.state }, now);
    const simulated = opts.simulated === true || r.state.simulated === true;
    const state: SecurityState = { ...r.state, sent: { ...r.state.sent } };
    const emitted: SecurityStage[] = [];
    const envelope = this.tickets.envelope(t);
    for (const stage of due) {
      state.sent[stage] = now.toISOString();
      const ev = await insertTicketEvent(
        tx,
        t.id,
        {
          kind: "sistema",
          body: stageBody(stage, hoursLeft(r.deadlineAt, now)),
          data: { stage, simulated },
          dedupeKey: dedupeKeys.security(t.id, stage),
        },
        now,
      );
      if (!ev) continue; // already recorded by an earlier run
      emitted.push(stage);
      await this.emit(tx, t, r, stage, now, simulated, envelope);
    }
    if (opts.simulated === true && emitted.length > 0) state.simulated = true;
    const next = nextCheckAt({ knownAt: r.knownAt, status: r.status, state });
    const [u] = await tx
      .update(schema.securityIncidents)
      .set({ state, nextCheckAt: next, ...(due.length > 0 ? { updatedAt: now } : {}) })
      .where(eq(schema.securityIncidents.ticketId, ticketId))
      .returning();
    return { ticketId, at: now.toISOString(), emitted, nextCheckAt: next ? next.toISOString() : null, security: securityIncidentView(u ?? r, now) };
  }

  private async record(tx: MesaTx, ticketId: string, lock: boolean): Promise<SecurityIncidentRow | undefined> {
    const q = tx.select().from(schema.securityIncidents).where(eq(schema.securityIncidents.ticketId, ticketId));
    const [r] = lock ? await q.for("update") : await q;
    return r;
  }

  /** ⇒ `mesa.incidente_seguridad.aviso.v1` with the ticket's correlation (C3). */
  private async emit(
    tx: MesaTx,
    t: TicketRow,
    r: SecurityIncidentRow,
    stage: SecurityStage,
    now: Date,
    simulated: boolean,
    envelope: ReturnType<TicketsService["envelope"]>,
  ): Promise<void> {
    const account = await this.readModel.account(tx, r.accountId);
    const wa = whatsappDigits(t.customerWhatsapp) ?? whatsappDigits(account?.whatsapp);
    const contactName = t.requesterName ?? account?.contacts[0]?.name;
    const payload: AvisoPayload = {
      ticketId: t.id,
      number: t.number,
      accountId: r.accountId,
      ...(account?.company ? { company: account.company } : {}),
      stage,
      knownAt: r.knownAt.toISOString(),
      deadlineAt: r.deadlineAt.toISOString(),
      hoursLeft: hoursLeft(r.deadlineAt, now),
      personalData: r.personalData,
      ...(r.summary ? { summary: clip(r.summary, 2000) } : {}),
      ...(r.measures ? { measures: clip(r.measures, 2000) } : {}),
      ...(contactName ? { contactName: clip(contactName, 120) } : {}),
      ...(wa ? { customerWhatsapp: wa } : {}),
      confirmedBy: clip(r.confirmedBy, 120),
      simulated,
    };
    await this.outbox.enqueue(tx, IncidenteSeguridadAviso, payload, envelope);
  }
}
