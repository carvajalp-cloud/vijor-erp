import { BadRequestException, Inject, Injectable, NotFoundException } from "@nestjs/common";
import { type CorreoRecibido, type CuentaCreada, type EventOf, LeadActualizado, LeadCreado, type WhatsappRecibido } from "@vijor/events";
import { type AuthUser, DB, type Database, LOGGER, type Logger, OutboxWriter } from "@vijor/service-kit";
import { and, desc, eq, inArray, isNull, or, sql } from "drizzle-orm";
import { v7 as uuidv7 } from "uuid";

import { isValidEmail, normalizePhone } from "../domain/lead.js";
import { NO_RESPONSE_REASON, SPAM_REASON } from "../domain/prospecting.js";
import * as schema from "../infrastructure/db/index.js";

import type { VentasTx } from "./catalog-rm.service.js";
import type { ManualLeadBody, UpdateLeadBody } from "./inputs.js";
import { ProspectingService } from "./prospecting.service.js";

type Db = Database<typeof schema>;
const OPEN_STAGES = ["nuevo", "visita", "cotizado", "contrato"] as const;

/** The pipeline: stage moves, owners, notes, manual/WhatsApp leads, and the link to the customer account. */
@Injectable()
export class PipelineService {
  constructor(
    @Inject(DB) private readonly db: Db,
    @Inject(OutboxWriter) private readonly outbox: OutboxWriter,
    @Inject(LOGGER) private readonly log: Logger,
    @Inject(ProspectingService) private readonly prospecting: ProspectingService,
  ) {}

  async createManual(body: ManualLeadBody, actor: AuthUser | undefined): Promise<{ id: string }> {
    const phone = normalizePhone(body.phone);
    const email = isValidEmail(body.email) ? body.email : undefined;
    if (!phone && !email && !body.linkedinUrl) throw new BadRequestException({ message: "validation failed", errors: [{ path: "phone", message: "indica un teléfono, un correo válido o el LinkedIn" }] });
    const prospect = prospectColumns(body);
    const isProspect = Object.keys(prospect).length > 0;
    const id = uuidv7();
    const by = actor?.sub ?? "system";
    const channel = body.source === "manual" ? "erp" : body.source;
    await this.db.transaction(async (tx) => {
      await tx.insert(schema.leads).values({
        id,
        source: body.source,
        channel,
        company: body.company ?? null,
        contactName: body.name,
        phone: phone ?? null,
        email: email ?? null,
        need: body.need,
        message: body.message ?? null,
        details: body.users ? { users: body.users } : {},
        // Phase 8: a prospect typed by staff (any card field) did not ask to be contacted
        consent: !isProspect,
        ownerId: actor?.sub ?? null,
        ownerName: actor?.name ?? actor?.email ?? null,
        ...prospect,
        funnelStep: "por_contactar",
        createdBy: by,
        updatedBy: by,
      });
      await this.prospecting.touchTeam(tx, actor);
      await tx.insert(schema.leadEvents).values({ id: uuidv7(), leadId: id, kind: "creado", data: { channel, by } });
      await this.outbox.enqueue(
        tx,
        LeadCreado,
        {
          leadId: id,
          source: body.source,
          channel,
          contact: { name: body.name, ...(phone ? { phone } : {}), ...(email ? { email } : {}) },
          ...(body.company ? { company: body.company } : {}),
          need: body.need,
          ...(body.message ? { message: body.message } : {}),
          consent: !isProspect,
        },
        { actor: actor ? { kind: "user", id: actor.sub } : { kind: "system" } },
      );
    });
    return { id };
  }

  async update(id: string, body: UpdateLeadBody, actor: AuthUser | undefined) {
    return this.db.transaction(async (tx) => {
      const lead = await tx.query.leads.findFirst({ where: eq(schema.leads.id, id) });
      if (!lead) throw new NotFoundException(`lead ${id} not found`);
      const by = actor?.sub ?? "system";
      const patch: Partial<typeof schema.leads.$inferInsert> = { updatedAt: new Date(), updatedBy: by };
      if (body.company !== undefined) patch.company = body.company;
      if (body.contactName !== undefined) patch.contactName = body.contactName;
      if (body.phone !== undefined) patch.phone = normalizePhone(body.phone) ?? lead.phone;
      if (body.email !== undefined) patch.email = isValidEmail(body.email) ? body.email : lead.email;
      if (body.assignToMe && actor) {
        patch.ownerId = actor.sub;
        patch.ownerName = actor.name ?? actor.email ?? null;
        await this.prospecting.touchTeam(tx, actor);
      } else if (body.ownerId !== undefined) {
        patch.ownerId = body.ownerId;
        if (body.ownerId === null) patch.ownerName = null;
        else if (body.ownerName !== undefined) patch.ownerName = body.ownerName;
        else {
          const member = await tx.query.salesTeam.findFirst({ where: eq(schema.salesTeam.ownerId, body.ownerId), columns: { name: true } });
          patch.ownerName = member?.name ?? null;
        }
      }
      if (body.stage !== undefined) patch.stage = body.stage;
      if (body.lostReasonCode !== undefined) patch.lostReason = body.lostReason ? `${body.lostReasonCode}: ${body.lostReason}` : body.lostReasonCode;
      else if (body.lostReason !== undefined) patch.lostReason = body.lostReason;
      if (body.funnelStep !== undefined) patch.funnelStep = body.funnelStep;
      Object.assign(patch, prospectColumns(body, true));
      const [updated] = await tx.update(schema.leads).set(patch).where(eq(schema.leads.id, id)).returning();
      const moved = body.stage !== undefined && body.stage !== lead.stage;
      const reassigned = body.ownerId !== undefined && body.ownerId !== lead.ownerId;
      if (moved || reassigned) {
        await tx.insert(schema.leadEvents).values({ id: uuidv7(), leadId: id, kind: moved ? "etapa" : "asignado", data: { from: lead.stage, to: updated!.stage, ownerId: updated!.ownerId, by } });
        await this.outbox.enqueue(
          tx,
          LeadActualizado,
          { leadId: id, stage: updated!.stage, ...(updated!.ownerId ? { ownerId: updated!.ownerId } : {}), ...(updated!.lostReason ? { lostReason: updated!.lostReason } : {}) },
          { actor: actor ? { kind: "user", id: actor.sub } : { kind: "system" } },
        );
      }
      if (moved && updated!.stage === "ganado") await this.prospecting.scheduleWonFollowUp(tx, id, new Date());
      // spam leaves the pipeline: its pending tasks go away so they do not show up in anyone's day
      if (moved && updated!.stage === "spam") {
        await tx.delete(schema.leadActivities).where(and(eq(schema.leadActivities.leadId, id), isNull(schema.leadActivities.doneAt)));
        await tx.update(schema.leads).set({ nextActionAt: null }).where(eq(schema.leads.id, id));
      }
      if (moved && updated!.stage === "perdido" && (updated!.lostReason ?? "").startsWith(NO_RESPONSE_REASON)) await this.prospecting.scheduleLostRetry(tx, id, new Date());
      if (body.funnelStep !== undefined && body.funnelStep !== lead.funnelStep && !moved) {
        await tx.insert(schema.leadEvents).values({ id: uuidv7(), leadId: id, kind: "embudo", data: { from: lead.funnelStep, to: body.funnelStep, by } });
      }
      return updated!;
    });
  }

  async addNote(id: string, text: string, actor: AuthUser | undefined) {
    const lead = await this.db.query.leads.findFirst({ where: eq(schema.leads.id, id), columns: { id: true } });
    if (!lead) throw new NotFoundException(`lead ${id} not found`);
    const [row] = await this.db.insert(schema.leadEvents).values({ id: uuidv7(), leadId: id, kind: "nota", data: { text, by: actor?.sub ?? "system", name: actor?.name ?? null } }).returning();
    return row!;
  }

  /** Stage moves driven by the system (quote sent, contract sent/signed). Runs in the caller's transaction. */
  async moveStage(tx: VentasTx, leadId: string, stage: (typeof schema.LEAD_STAGES)[number], data: Record<string, unknown>) {
    const lead = await tx.query.leads.findFirst({ where: eq(schema.leads.id, leadId), columns: { stage: true, ownerId: true } });
    if (!lead || lead.stage === stage || lead.stage === "ganado" || lead.stage === "perdido" || lead.stage === "spam") return;
    await tx.update(schema.leads).set({ stage, updatedAt: new Date(), updatedBy: "system" }).where(eq(schema.leads.id, leadId));
    await tx.insert(schema.leadEvents).values({ id: uuidv7(), leadId, kind: "etapa", data: { from: lead.stage, to: stage, ...data } });
    await this.outbox.enqueue(tx, LeadActualizado, { leadId, stage, ...(lead.ownerId ? { ownerId: lead.ownerId } : {}) });
  }

  /** `clientes.cuenta.creada`: the lead became a customer. */
  async applyAccountCreated(tx: VentasTx, p: EventOf<typeof CuentaCreada>["payload"]) {
    if (!p.leadId) return;
    const lead = await tx.query.leads.findFirst({ where: eq(schema.leads.id, p.leadId), columns: { stage: true } });
    if (!lead) return;
    await tx.update(schema.leads).set({ stage: "ganado", accountId: p.accountId, updatedAt: new Date(), updatedBy: "clientes" }).where(eq(schema.leads.id, p.leadId));
    await tx.insert(schema.leadEvents).values({ id: uuidv7(), leadId: p.leadId, kind: "ganado", data: { accountId: p.accountId, company: p.company } });
    await this.outbox.enqueue(tx, LeadActualizado, { leadId: p.leadId, stage: "ganado" });
    // Phase 8 (manual G9): the 30-day follow-up call; idempotent by its auto key
    await this.prospecting.scheduleWonFollowUp(tx, p.leadId, new Date());
  }

  /** `notificaciones.whatsapp.recibido`: a known open lead gets the message on its timeline; an unknown number becomes a lead. */
  async applyWhatsappInbound(tx: VentasTx, p: EventOf<typeof WhatsappRecibido>["payload"], meta?: { correlationId: string; causationId?: string }) {
    if (p.matchedAccountId) return; // a customer: mesa handles it (Phase 3)
    const phone = normalizePhone(p.from) ?? p.from;
    const existing = p.matchedLeadId
      ? await tx.query.leads.findFirst({ where: eq(schema.leads.id, p.matchedLeadId) })
      : await tx.query.leads.findFirst({ where: and(eq(schema.leads.phone, phone), inArray(schema.leads.stage, [...OPEN_STAGES])), orderBy: [desc(schema.leads.createdAt)] });
    if (existing) {
      await tx.insert(schema.leadEvents).values({ id: uuidv7(), leadId: existing.id, kind: "whatsapp_recibido", data: { messageId: p.messageId, text: p.text ?? null, mediaType: p.mediaType ?? null, at: p.receivedAt } });
      return;
    }
    const id = uuidv7();
    await tx.insert(schema.leads).values({
      id,
      source: "whatsapp",
      channel: "whatsapp",
      contactName: p.profileName ?? phone,
      phone,
      need: "otros",
      message: p.text ?? null,
      details: { conversationId: p.conversationId },
      consent: true,
      createdBy: "notificaciones",
      updatedBy: "notificaciones",
    });
    await tx.insert(schema.leadEvents).values({ id: uuidv7(), leadId: id, kind: "creado", data: { channel: "whatsapp", messageId: p.messageId } });
    await tx.insert(schema.leadEvents).values({ id: uuidv7(), leadId: id, kind: "whatsapp_recibido", data: { messageId: p.messageId, text: p.text ?? null, at: p.receivedAt } });
    // Phase 6 (D16/M2): the contact initiated it and no person created it — actor system, so mercadeo treats the lead
    // as initiated by the contact (seguimiento). The causing message's correlation travels on when the consumer passes it.
    await this.outbox.enqueue(
      tx,
      LeadCreado,
      { leadId: id, source: "whatsapp", channel: "whatsapp", contact: { name: p.profileName ?? phone, phone }, need: "otros", ...(p.text ? { message: p.text } : {}), consent: true },
      { actor: { kind: "system" }, ...(meta ? { correlationId: meta.correlationId, ...(meta.causationId ? { causationId: meta.causationId } : {}) } : {}) },
    );
    this.log.info({ leadId: id, from: phone }, "lead created from WhatsApp");
  }

  /**
   * `notificaciones.correo.recibido` (info@): a known open lead gets the e-mail on its timeline; an unknown sender
   * becomes a lead (source email, channel correo). A customer's e-mail stays in notificaciones (account messages).
   */
  async applyEmailInbound(tx: VentasTx, p: EventOf<typeof CorreoRecibido>["payload"]) {
    if (p.matchedAccountId) return;
    const email = p.from.toLowerCase();
    const spam = await tx.query.leads.findFirst({
      where: and(sql`lower(${schema.leads.email}) = ${email}`, or(eq(schema.leads.stage, "spam"), and(eq(schema.leads.stage, "perdido"), sql`(${schema.leads.lostReason} = ${SPAM_REASON} or ${schema.leads.lostReason} like ${`${SPAM_REASON}:%`})`))),
      columns: { id: true },
    });
    if (spam) {
      this.log.info({ spamLeadId: spam.id }, "e-mail from a sender marked as spam ignored");
      return;
    }
    const existing = p.matchedLeadId
      ? await tx.query.leads.findFirst({ where: eq(schema.leads.id, p.matchedLeadId) })
      : await tx.query.leads.findFirst({ where: and(sql`lower(${schema.leads.email}) = ${email}`, inArray(schema.leads.stage, [...OPEN_STAGES])), orderBy: [desc(schema.leads.createdAt)] });
    const data = { messageId: p.messageId, subject: p.subject ?? null, text: p.text ?? null, at: p.receivedAt };
    if (existing) {
      await tx.insert(schema.leadEvents).values({ id: uuidv7(), leadId: existing.id, kind: "correo_recibido", data });
      return;
    }
    const id = uuidv7();
    const name = p.fromName ?? email;
    const message = [p.subject, p.text].filter(Boolean).join("\n\n").slice(0, 2000);
    await tx.insert(schema.leads).values({
      id,
      source: "email",
      channel: "correo",
      contactName: name,
      email,
      need: "otros",
      message: message || null,
      details: { messageId: p.messageId },
      consent: true,
      createdBy: "notificaciones",
      updatedBy: "notificaciones",
    });
    await tx.insert(schema.leadEvents).values({ id: uuidv7(), leadId: id, kind: "creado", data: { channel: "correo", messageId: p.messageId } });
    await tx.insert(schema.leadEvents).values({ id: uuidv7(), leadId: id, kind: "correo_recibido", data });
    await this.outbox.enqueue(
      tx,
      LeadCreado,
      { leadId: id, source: "email", channel: "correo", contact: { name, email }, need: "otros", ...(message ? { message } : {}), consent: true },
      { actor: { kind: "system" } },
    );
    this.log.info({ leadId: id }, "lead created from e-mail");
  }

  /** Lookups notificaciones and others may need through the API (ERP). */
  findByPhoneOrEmail(phone?: string, email?: string) {
    const conds = [];
    if (phone) conds.push(eq(schema.leads.phone, phone));
    if (email) conds.push(eq(schema.leads.email, email));
    if (conds.length === 0) return Promise.resolve([]);
    return this.db.select().from(schema.leads).where(or(...conds)).orderBy(desc(schema.leads.createdAt)).limit(10);
  }
}

const PROSPECT_KEYS = ["contactRole", "ruc", "sector", "employees", "sites", "province", "linkedinUrl", "website", "signal", "signalAt", "prospectSource", "priority", "estimatedValue"] as const;
type ProspectKey = (typeof PROSPECT_KEYS)[number];

/** The Phase-8 card fields present in a body (null clears a field on update). */
function prospectColumns(body: Partial<Record<ProspectKey, unknown>>, allowNull = false): Partial<typeof schema.leads.$inferInsert> {
  const out: Record<string, unknown> = {};
  for (const k of PROSPECT_KEYS) {
    const v = body[k];
    if (v === undefined || (v === null && !allowNull)) continue;
    out[k] = v;
  }
  return out;
}
