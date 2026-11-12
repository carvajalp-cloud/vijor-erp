import { Inject, Injectable } from "@nestjs/common";
import { IntegracionTicketActualizado, IntegracionTicketSolicitado } from "@vijor/events";
import { OutboxWriter } from "@vijor/service-kit";
import { and, eq } from "drizzle-orm";
import { v7 as uuidv7 } from "uuid";

import { REPEATED_RESOLUTION_NOTE, claimNote, resolutionNote, ticketRequestDecision, ticketUpdateDecision } from "../domain/tickets.js";
import { type NetopsData, normalizeKind } from "../domain/webhook.js";
import * as schema from "../infrastructure/db/index.js";

import { CustomerSyncService } from "./customer-sync.service.js";
import { type ApplyOutcome, type DeliveryContext, type IntegracionesTx, clip } from "./support.js";

const NOTE_MAX = 2000;
const actor = { kind: "webhook" as const, id: "netops" };

/**
 * NetOps tickets → mesa (CONTRACT §3.2, §6.3, D5): `ticket.requested` pre-allocates the mesa ticket id and publishes
 * `integraciones.ticket.solicitado` once per NetOps id; updates, resolutions and carrier claims publish
 * `integraciones.ticket.actualizado`. A carrier claim never produces anything else (critique m12).
 */
@Injectable()
export class TicketsBridge {
  constructor(
    @Inject(OutboxWriter) private readonly outbox: OutboxWriter,
    @Inject(CustomerSyncService) private readonly accounts: CustomerSyncService,
  ) {}

  async requested(tx: IntegracionesTx, d: NetopsData<"ticket.requested">, ctx: DeliveryContext): Promise<ApplyOutcome> {
    const rm = await this.accounts.account(tx, d.customerExternalId);
    const site = d.siteExternalId ? rm?.sites.find((s) => s.siteId === d.siteExternalId) : undefined;
    const decision = ticketRequestDecision({ account: rm ? { status: rm.status } : null, siteId: d.siteExternalId, siteKnown: site !== undefined });
    if (decision === "pendiente") return { status: "pendiente", outcome: "cliente_desconocido" };
    if (decision === "descartar_cuenta_no_activa") return { status: "descartado", outcome: "cuenta_no_activa" };
    if (decision === "descartar_sede_ajena") return { status: "descartado", outcome: "sede_ajena" };
    const kind = normalizeKind(d.kind) ?? "other";
    const ticketId = uuidv7();
    const inserted = await tx
      .insert(schema.netopsTickets)
      .values({
        externalId: d.id,
        ticketId,
        accountId: d.customerExternalId,
        siteId: d.siteExternalId ?? null,
        kind,
        severity: d.severity,
        title: d.title,
        startedAt: new Date(d.startedAt),
        simulated: ctx.simulated,
        createdBy: "netops",
        updatedBy: "netops",
      })
      .onConflictDoNothing()
      .returning({ ticketId: schema.netopsTickets.ticketId });
    if (inserted.length === 0) return { status: "procesado", outcome: "ticket_repetido" };
    await this.outbox.enqueue(
      tx,
      IntegracionTicketSolicitado,
      {
        ticketId,
        externalId: d.id,
        source: "netops",
        accountId: d.customerExternalId,
        ...(site ? { siteId: site.siteId, siteName: site.name } : {}),
        kind,
        kindRaw: d.kind.slice(0, 60),
        severity: d.severity,
        title: d.title,
        ...(d.detail !== undefined && d.detail !== "" ? { detail: d.detail } : {}),
        startedAt: d.startedAt,
        receivedAt: ctx.now.toISOString(),
        links: d.links ?? [],
        simulated: ctx.simulated,
      },
      { actor },
    );
    return { status: "procesado", outcome: "ticket_creado" };
  }

  private async known(tx: IntegracionesTx, externalId: string) {
    const [t] = await tx.select().from(schema.netopsTickets).where(eq(schema.netopsTickets.externalId, externalId)).for("update");
    return t;
  }

  async updated(tx: IntegracionesTx, d: NetopsData<"ticket.updated">, ctx: DeliveryContext): Promise<ApplyOutcome> {
    const t = await this.known(tx, d.id);
    const decision = ticketUpdateDecision({ known: t ? { status: t.status } : null, type: "ticket.updated", status: d.status });
    if (decision === "pendiente" || !t) return { status: "pendiente", outcome: "ticket_desconocido" };
    const at = new Date(d.at);
    if (decision === "resuelto") {
      const done = await tx
        .update(schema.netopsTickets)
        .set({ status: "resuelto", resolvedAt: at, lastUpdateAt: at, updatedAt: ctx.now, updatedBy: "netops" })
        .where(and(eq(schema.netopsTickets.externalId, d.id), eq(schema.netopsTickets.status, "abierto")))
        .returning({ id: schema.netopsTickets.externalId });
      if (done.length > 0) {
        await this.publishUpdate(tx, t, { action: "resuelto", at: d.at, note: d.note }, ctx);
        return { status: "procesado", outcome: "ticket_resuelto" };
      }
    }
    await tx.update(schema.netopsTickets).set({ lastUpdateAt: at, updatedAt: ctx.now }).where(eq(schema.netopsTickets.externalId, d.id));
    await this.publishUpdate(tx, t, { action: "nota", at: d.at, note: d.note }, ctx);
    return { status: "procesado", outcome: "nota" };
  }

  async resolved(tx: IntegracionesTx, d: NetopsData<"incident.resolved">, ctx: DeliveryContext): Promise<ApplyOutcome> {
    const t = await this.known(tx, d.id);
    const decision = ticketUpdateDecision({ known: t ? { status: t.status } : null, type: "incident.resolved" });
    if (decision === "pendiente" || !t) return { status: "pendiente", outcome: "ticket_desconocido" };
    const at = new Date(d.resolvedAt);
    if (decision === "nota") {
      await this.publishUpdate(tx, t, { action: "nota", at: d.resolvedAt, note: REPEATED_RESOLUTION_NOTE }, ctx);
      return { status: "procesado", outcome: "resolucion_repetida" };
    }
    await tx
      .update(schema.netopsTickets)
      .set({ status: "resuelto", resolvedAt: at, lastUpdateAt: at, updatedAt: ctx.now, updatedBy: "netops" })
      .where(eq(schema.netopsTickets.externalId, d.id));
    await this.publishUpdate(
      tx,
      t,
      {
        action: "resuelto",
        at: d.resolvedAt,
        note: resolutionNote({ durationMin: d.durationMin, cause: d.cause, link: t.kind === "link_down" }),
        resolution: {
          resolvedAt: d.resolvedAt,
          durationMin: d.durationMin,
          ...(d.cause !== undefined && d.cause.trim() !== "" ? { cause: d.cause } : {}),
          ...(d.rfoUrl !== undefined ? { rfoUrl: d.rfoUrl } : {}),
        },
      },
      ctx,
    );
    return { status: "procesado", outcome: "ticket_resuelto" };
  }

  /**
   * `carrier.claim.updated`: stored once per (account, site, claim number, credit flag); when it names a NetOps
   * ticket this integration knows, a note goes to that ticket. Nothing for facturacion: the credit is the carrier's
   * to the customer and Vijor never invoices the carrier's service.
   */
  async claim(tx: IntegracionesTx, d: NetopsData<"carrier.claim.updated">, ctx: DeliveryContext): Promise<ApplyOutcome> {
    const rm = await this.accounts.account(tx, d.customerExternalId);
    if (!rm) return { status: "pendiente", outcome: "cliente_desconocido" };
    const t = d.ticketId ? await this.known(tx, d.ticketId) : undefined;
    if (d.ticketId && !t) return { status: "pendiente", outcome: "ticket_desconocido" };
    const inserted = await tx
      .insert(schema.carrierClaims)
      .values({
        id: uuidv7(),
        accountId: d.customerExternalId,
        siteId: d.siteExternalId,
        claimNumber: d.claimNumber,
        creditRequested: d.creditRequested,
        netopsTicketId: d.ticketId ?? null,
        noted: t !== undefined,
        receivedAt: ctx.now,
        createdBy: "netops",
        updatedBy: "netops",
      })
      .onConflictDoNothing()
      .returning({ id: schema.carrierClaims.id });
    if (inserted.length === 0) return { status: "procesado", outcome: "reclamo_repetido" };
    if (!t) return { status: "procesado", outcome: "reclamo_sin_ticket" };
    await this.publishUpdate(
      tx,
      t,
      {
        action: "reclamo_operador",
        at: ctx.now.toISOString(),
        note: claimNote({ claimNumber: d.claimNumber, creditRequested: d.creditRequested }),
        claim: { claimNumber: d.claimNumber, creditRequested: d.creditRequested, siteId: d.siteExternalId },
      },
      ctx,
    );
    return { status: "procesado", outcome: "reclamo_anotado" };
  }

  private async publishUpdate(
    tx: IntegracionesTx,
    t: { ticketId: string; externalId: string },
    u: {
      action: "nota" | "resuelto" | "reclamo_operador";
      at: string;
      note: string;
      resolution?: { resolvedAt: string; durationMin: number; cause?: string; rfoUrl?: string };
      claim?: { claimNumber: string; creditRequested: boolean; siteId?: string };
    },
    ctx: DeliveryContext,
  ): Promise<void> {
    await this.outbox.enqueue(
      tx,
      IntegracionTicketActualizado,
      {
        ticketId: t.ticketId,
        externalId: t.externalId,
        action: u.action,
        at: u.at,
        note: clip(u.note, NOTE_MAX),
        ...(u.resolution ? { resolution: u.resolution } : {}),
        ...(u.claim ? { claim: u.claim } : {}),
        simulated: ctx.simulated,
      },
      { actor },
    );
  }
}
