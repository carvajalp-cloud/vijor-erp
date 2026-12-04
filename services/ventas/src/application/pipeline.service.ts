import { BadRequestException, Inject, Injectable, NotFoundException } from "@nestjs/common";
import { type CorreoRecibido, type CuentaCreada, type EventOf, LeadActualizado, LeadCreado, type WhatsappRecibido } from "@vijor/events";
import { type AuthUser, DB, type Database, LOGGER, type Logger, OutboxWriter } from "@vijor/service-kit";
import { and, desc, eq, inArray, or, sql } from "drizzle-orm";
import { v7 as uuidv7 } from "uuid";

import { isValidEmail, normalizePhone } from "../domain/lead.js";
import * as schema from "../infrastructure/db/index.js";

import type { VentasTx } from "./catalog-rm.service.js";
import type { ManualLeadBody, UpdateLeadBody } from "./inputs.js";

type Db = Database<typeof schema>;
const OPEN_STAGES = ["nuevo", "visita", "cotizado", "contrato"] as const;

/** The pipeline: stage moves, owners, notes, manual/WhatsApp leads, and the link to the customer account. */
@Injectable()
export class PipelineService {
  constructor(
    @Inject(DB) private readonly db: Db,
    @Inject(OutboxWriter) private readonly outbox: OutboxWriter,
    @Inject(LOGGER) private readonly log: Logger,
  ) {}

  async createManual(body: ManualLeadBody, actor: AuthUser | undefined): Promise<{ id: string }> {
    const phone = normalizePhone(body.phone);
    const email = isValidEmail(body.email) ? body.email : undefined;
    if (!phone && !email) throw new BadRequestException({ message: "validation failed", errors: [{ path: "phone", message: "indica un teléfono o un correo válido" }] });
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
        consent: true,
        ownerId: actor?.sub ?? null,
        createdBy: by,
        updatedBy: by,
      });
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
          consent: true,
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
      if (body.ownerId !== undefined) patch.ownerId = body.ownerId;
      if (body.stage !== undefined) patch.stage = body.stage;
      if (body.lostReason !== undefined) patch.lostReason = body.lostReason;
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
    if (!lead || lead.stage === stage || lead.stage === "ganado" || lead.stage === "perdido") return;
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
