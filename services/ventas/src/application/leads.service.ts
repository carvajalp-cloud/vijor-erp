import { randomBytes } from "node:crypto";

import { BadRequestException, Inject, Injectable, NotFoundException } from "@nestjs/common";
import { type AgendaCupos, type Attribution, type EventOf, LeadCreado, type VisitaConfirmada, type VisitaRechazada, VisitaCancelada, VisitaSolicitada } from "@vijor/events";
import { DB, type Database, LOGGER, type Logger, OutboxWriter, type Tx } from "@vijor/service-kit";
import { and, asc, desc, eq, gt } from "drizzle-orm";
import { v7 as uuidv7 } from "uuid";

import { type FormKind, channelFor, cleanAttribution, defaultNeed, isValidEmail, normalizePhone, randomToken } from "../domain/lead.js";
import * as schema from "../infrastructure/db/index.js";

import type { CreateLeadBody, VisitRequestBody } from "./inputs.js";

const invalidContact = (path: string, message: string) => new BadRequestException({ message: "validation failed", errors: [{ path, message }] });

type Db = Database<typeof schema>;
export type VentasTx = Tx<typeof schema>;

export interface RequestContext {
  ip?: string | undefined;
  userAgent?: string | undefined;
}

const PANAMA_TZ = "America/Panama";
const MIN_NOTICE_MS = 20 * 60 * 60 * 1000;

@Injectable()
export class LeadsService {
  constructor(
    @Inject(DB) private readonly db: Db,
    @Inject(OutboxWriter) private readonly outbox: OutboxWriter,
    @Inject(LOGGER) private readonly log: Logger,
  ) {}

  /** A site form became a lead: stored, timeline started, `ventas.lead.creado` queued — one transaction. */
  async createLead(body: CreateLeadBody, ctx: RequestContext): Promise<{ id: string }> {
    const phone = normalizePhone(body.phone);
    const email = isValidEmail(body.email) ? body.email : undefined;
    if (!phone && !email) throw invalidContact("phone", "indica un teléfono o un correo válido");
    return this.db.transaction((tx) => this.insertLead(tx, body.kind, body, { phone, email }, ctx));
  }

  /**
   * Phase 13: a lead relayed by the public site's Worker (signature checked by the controller). Idempotent by the
   * Worker's delivery id through `webhook_inbox` (source `site_leads`) in the same transaction as the lead: a retry
   * after a timeout stores nothing new.
   */
  async createSiteLead(body: CreateLeadBody, ctx: RequestContext, deliveryId: string): Promise<{ id: string; duplicate: false } | { duplicate: true }> {
    const phone = normalizePhone(body.phone);
    const email = isValidEmail(body.email) ? body.email : undefined;
    if (!phone && !email) throw invalidContact("phone", "indica un teléfono o un correo válido");
    return this.db.transaction(async (tx) => {
      const claimed = await tx
        .insert(schema.webhookInbox)
        .values({ source: "site_leads", externalId: deliveryId, payload: { kind: body.kind } })
        .onConflictDoNothing()
        .returning({ id: schema.webhookInbox.externalId });
      if (claimed.length === 0) return { duplicate: true as const };
      const out = await this.insertLead(tx, body.kind, body, { phone, email }, ctx);
      await tx
        .update(schema.webhookInbox)
        .set({ processedAt: new Date() })
        .where(and(eq(schema.webhookInbox.source, "site_leads"), eq(schema.webhookInbox.externalId, deliveryId)));
      return { id: out.id, duplicate: false as const };
    });
  }
  /** Phase O3: a site lead created inside another module transaction (the self-diagnosis without a link). */
  insertLeadTx(tx: VentasTx, kind: FormKind, body: CreateLeadBody, contact: { phone: string | undefined; email: string | undefined }, ctx: RequestContext, channel?: string) {
    return this.insertLead(tx, kind, body, contact, ctx, channel);
  }

  private async insertLead(
    tx: VentasTx,
    kind: FormKind,
    body: CreateLeadBody | VisitRequestBody,
    contact: { phone: string | undefined; email: string | undefined },
    ctx: RequestContext,
    channelOverride?: string,
  ): Promise<{ id: string }> {
    const id = uuidv7();
    const channel = channelOverride ?? channelFor(kind);
    const need = body.need ?? defaultNeed(kind);
    // Phase 6 (D29): flat last touch + clickIdKind/at + firstTouch, sanitized; stored as is (jsonb) and carried by lead.creado.
    const attribution: Attribution | undefined = cleanAttribution(body.attribution);
    const details: Record<string, unknown> = { ip: ctx.ip ?? null, userAgent: ctx.userAgent?.slice(0, 300) ?? null };
    if ("users" in body && body.users !== undefined) details["users"] = body.users;
    if ("zone" in body && body.zone) details["zone"] = body.zone;
    if ("planCode" in body && body.planCode) details["planCode"] = body.planCode;
    if ("productSlug" in body && body.productSlug) details["productSlug"] = body.productSlug;
    if ("servers" in body && body.servers) details["servers"] = body.servers;
    await tx.insert(schema.leads).values({
      id,
      source: "web",
      channel,
      company: body.company ?? null,
      contactName: body.name,
      phone: contact.phone ?? null,
      email: contact.email ?? null,
      need,
      message: body.message ?? null,
      attribution: attribution ?? null,
      details,
      consent: true,
      createdBy: "web",
      updatedBy: "web",
    });
    await tx.insert(schema.leadEvents).values({ id: uuidv7(), leadId: id, kind: "creado", data: { channel } });
    await this.outbox.enqueue(tx, LeadCreado, {
      leadId: id,
      source: "web",
      channel,
      contact: { name: body.name, ...(contact.phone ? { phone: contact.phone } : {}), ...(contact.email ? { email: contact.email } : {}) },
      ...(body.company ? { company: body.company } : {}),
      need,
      ...(body.message ? { message: body.message } : {}),
      ...(attribution ? { attribution } : {}),
      consent: true,
    });
    return { id };
  }

  /** Free slots as last published by mesa, trimmed to what is still bookable (notice) at `now`. */
  async availability(now = new Date()) {
    const rows = await this.db
      .select()
      .from(schema.slotRm)
      .where(gt(schema.slotRm.startAt, new Date(now.getTime() + MIN_NOTICE_MS)))
      .orderBy(asc(schema.slotRm.startAt));
    return {
      timezone: PANAMA_TZ,
      durationMin: rows[0]?.durationMin ?? 120,
      generatedAt: rows[0]?.snapshotAt.toISOString() ?? null,
      slots: rows.map((r) => ({ startAt: r.startAt.toISOString() })),
    };
  }

  /**
   * The free 2-hour visit: lead + visit request + `ventas.visita.solicitada`.
   * The slot must be one we currently offer; mesa has the final word (saga).
   */
  async requestVisit(body: VisitRequestBody, ctx: RequestContext) {
    const phone = normalizePhone(body.phone);
    if (!phone) throw invalidContact("phone", "indica un teléfono válido");
    const email = isValidEmail(body.email) ? body.email : undefined;
    const offered = await this.db.query.slotRm.findFirst({ where: eq(schema.slotRm.startAt, body.startAt) });
    if (!offered || body.startAt.getTime() < Date.now() + MIN_NOTICE_MS) {
      return { ok: false as const, reason: "slot_not_available" as const, availability: await this.availability() };
    }
    return this.db.transaction(async (tx) => {
      const lead = await this.insertLead(tx, "visita", body, { phone, email }, ctx);
      const id = uuidv7();
      const token = randomToken(randomBytes(24));
      await tx.insert(schema.visitRequests).values({
        id,
        leadId: lead.id,
        wantedAt: body.startAt,
        address: body.address,
        status: "solicitada",
        token,
        createdBy: "web",
        updatedBy: "web",
      });
      await tx.insert(schema.leadEvents).values({ id: uuidv7(), leadId: lead.id, kind: "visita_solicitada", data: { visitRequestId: id, wantedAt: body.startAt.toISOString() } });
      await this.outbox.enqueue(tx, VisitaSolicitada, {
        visitRequestId: id,
        leadId: lead.id,
        wantedAt: body.startAt.toISOString(),
        address: body.address,
        kind: "preventa",
        durationMin: 120,
      });
      return { ok: true as const, visitRequestId: id, leadId: lead.id, token, status: "solicitada" as const };
    });
  }

  async getVisitRequest(id: string, token: string) {
    const vr = await this.db.query.visitRequests.findFirst({
      where: and(eq(schema.visitRequests.id, id), eq(schema.visitRequests.token, token)),
      with: { lead: { columns: { contactName: true, phone: true } } },
    });
    if (!vr) throw new NotFoundException("visit request not found");
    return {
      id: vr.id,
      status: vr.status,
      startAt: vr.wantedAt?.toISOString() ?? null,
      durationMin: 120,
      address: vr.address,
      technicianName: vr.technicianName,
      nextAvailableAt: vr.nextAvailableAt?.toISOString() ?? null,
      contactName: vr.lead.contactName,
      timezone: PANAMA_TZ,
    };
  }

  async cancelVisitRequest(id: string, token: string, reason: string | undefined) {
    return this.db.transaction(async (tx) => {
      const vr = await tx.query.visitRequests.findFirst({ where: and(eq(schema.visitRequests.id, id), eq(schema.visitRequests.token, token)) });
      if (!vr) throw new NotFoundException("visit request not found");
      if (vr.status === "cancelada") return { status: "cancelada" as const };
      await tx
        .update(schema.visitRequests)
        .set({ status: "cancelada", updatedAt: new Date(), updatedBy: "web" })
        .where(eq(schema.visitRequests.id, id));
      await tx.insert(schema.leadEvents).values({ id: uuidv7(), leadId: vr.leadId, kind: "visita_cancelada", data: { visitRequestId: id, reason: reason ?? null } });
      await this.outbox.enqueue(tx, VisitaCancelada, {
        visitRequestId: id,
        ...(vr.visitId ? { visitId: vr.visitId } : {}),
        ...(reason ? { reason } : {}),
      });
      return { status: "cancelada" as const };
    });
  }

  listLeads(stage: string | undefined, limit: number) {
    return this.db.query.leads.findMany({
      where: stage ? eq(schema.leads.stage, stage as (typeof schema.leads.$inferSelect)["stage"]) : undefined,
      orderBy: [desc(schema.leads.createdAt)],
      limit,
      with: { visitRequests: { columns: { id: true, status: true, wantedAt: true, technicianName: true } } },
    });
  }

  async getLead(id: string) {
    const lead = await this.db.query.leads.findFirst({
      where: eq(schema.leads.id, id),
      with: {
        events: { orderBy: [asc(schema.leadEvents.at)] },
        visitRequests: true,
        // the ERP lead page lists them; keep the payload small (no lines, no PDF keys, no tokens)
        quotes: { columns: { id: true, number: true, status: true, monthlyTotal: true, validUntil: true, createdAt: true }, orderBy: [desc(schema.quotes.createdAt)] },
        contracts: { columns: { id: true, number: true, status: true, signedAt: true, createdAt: true }, orderBy: [desc(schema.contracts.createdAt)] },
        // Phase 8
        activities: { orderBy: [desc(schema.leadActivities.createdAt)], limit: 200 },
        proposals: { columns: { id: true, number: true, title: true, status: true, total: true, marginPercent: true, createdAt: true }, orderBy: [desc(schema.projectProposals.createdAt)] },
        // A4 (Phase 9): the 2027 services proposals of the lead card
        serviceProposals: { columns: { id: true, number: true, status: true, mrcTotal: true, nrcTotal: true, needsApproval: true, createdAt: true }, orderBy: [desc(schema.serviceProposals.createdAt)] },
      },
    });
    if (!lead) throw new NotFoundException(`lead ${id} not found`);
    return lead;
  }

  // ── consumers (mesa.*) — each runs inside the event bus transaction ──────────

  async applyVisitConfirmed(tx: VentasTx, p: EventOf<typeof VisitaConfirmada>["payload"]) {
    if (!p.visitRequestId) return;
    const [vr] = await tx
      .update(schema.visitRequests)
      .set({ status: "confirmada", visitId: p.visitId, confirmedAt: new Date(), technicianName: p.technicianName, wantedAt: new Date(p.at), updatedAt: new Date(), updatedBy: "mesa" })
      .where(eq(schema.visitRequests.id, p.visitRequestId))
      .returning({ leadId: schema.visitRequests.leadId });
    if (!vr) {
      this.log.warn({ visitRequestId: p.visitRequestId }, "confirmation for an unknown visit request");
      return;
    }
    await tx.update(schema.leads).set({ stage: "visita", updatedAt: new Date(), updatedBy: "mesa" }).where(eq(schema.leads.id, vr.leadId));
    await tx.insert(schema.leadEvents).values({ id: uuidv7(), leadId: vr.leadId, kind: "visita_confirmada", data: { visitId: p.visitId, at: p.at, technicianName: p.technicianName } });
  }

  async applyVisitRejected(tx: VentasTx, p: EventOf<typeof VisitaRechazada>["payload"]) {
    const [vr] = await tx
      .update(schema.visitRequests)
      .set({ status: "rechazada", rejectReason: p.reason, nextAvailableAt: p.nextAvailableAt ? new Date(p.nextAvailableAt) : null, updatedAt: new Date(), updatedBy: "mesa" })
      .where(eq(schema.visitRequests.id, p.visitRequestId))
      .returning({ leadId: schema.visitRequests.leadId });
    if (vr) await tx.insert(schema.leadEvents).values({ id: uuidv7(), leadId: vr.leadId, kind: "visita_rechazada", data: { reason: p.reason, nextAvailableAt: p.nextAvailableAt ?? null } });
  }

  /** SLOT_RM is replaced whole: the snapshot is the truth as of `generatedAt`. */
  async applySlotsSnapshot(tx: VentasTx, p: EventOf<typeof AgendaCupos>["payload"]) {
    const snapshotAt = new Date(p.generatedAt);
    const current = await tx.select({ snapshotAt: schema.slotRm.snapshotAt }).from(schema.slotRm).limit(1);
    if (current[0] && current[0].snapshotAt > snapshotAt) return; // an older snapshot arrived late
    await tx.delete(schema.slotRm);
    if (p.slots.length > 0) {
      await tx.insert(schema.slotRm).values(p.slots.map((s) => ({ startAt: new Date(s.startAt), durationMin: s.durationMin, technicianId: s.technicianId, snapshotAt })));
    }
  }
}
