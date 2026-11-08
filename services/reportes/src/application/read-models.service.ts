import { Inject, Injectable } from "@nestjs/common";
import type {
  AlertaCritica,
  AlertaResuelta,
  ConteoEquiposMensual,
  ContratoActivado,
  ContratoCancelado,
  ContratoRenovado,
  CuentaActualizada,
  CuentaCreada,
  CuentaReactivada,
  CuentaSuspendida,
  EnlaceCaido,
  EnlaceRecuperado,
  EquipoInventariado,
  FacturaEmitida,
  FacturaPagada,
  FacturaVencida,
  MicrosoftUsuarioCambiado,
  NotaCreditoEmitida,
  PagoRegistrado,
  PayloadOf,
  RespaldoEstado,
  RespaldoFallido,
  SlaIncumplido,
  TicketActualizado,
  TicketCerrado,
  TicketCreado,
  TicketResuelto,
  VisitaCheckin,
  VisitaCheckout,
} from "@vijor/events";
import { ENV } from "@vijor/service-kit";
import { and, eq, isNull, sql } from "drizzle-orm";

import { panamaDay } from "../domain/time.js";
import * as schema from "../infrastructure/db/index.js";

import { type EventMeta, type RepEnv, type RepTx, isZeroAmount } from "./support.js";

type AccountStatus = "activo" | "suspendido" | "cancelado";
type ContractStatus = "activo" | "por_vencer" | "renovado" | "cancelado";

/**
 * Read models of reportes (CONTRACT §3.7, §7.1). Fed only by events, always applied (no cutover: they are read models),
 * idempotent (the kit inbox + business keys) and guarded by `last_event_at` (= `meta.occurredAt`) where a later state
 * must win. Balances are taken as stored by facturacion (`balanceAfter`, `invoiceBalanceAfter`, pagada = 0.00), never
 * derived. Every row is written with `tenant_id = env.TENANT_ID`; contacts of `cuenta.creada` (and their temporary
 * passwords) are never read.
 */
@Injectable()
export class ReadModelsService {
  constructor(@Inject(ENV) private readonly env: RepEnv) {}

  private get tenant(): string {
    return this.env.TENANT_ID;
  }

  // ── clientes ───────────────────────────────────────────────────────────────
  async onAccountCreated(tx: RepTx, p: PayloadOf<typeof CuentaCreada>, meta: EventMeta): Promise<void> {
    await this.upsertAccount(tx, { accountId: p.accountId, company: p.company, ruc: p.ruc, dv: p.dv, whatsapp: p.whatsapp, billingEmail: p.billingEmail, status: "activo" }, meta);
  }

  /** Snapshot (republish, status, new contract): the account and every contract it lists (§16.2 republish eligibility). */
  async onAccountUpdated(tx: RepTx, p: PayloadOf<typeof CuentaActualizada>, meta: EventMeta): Promise<void> {
    await this.upsertAccount(tx, { accountId: p.accountId, company: p.company, ruc: p.ruc, dv: p.dv, whatsapp: p.whatsapp, billingEmail: p.billingEmail, status: p.status }, meta);
    for (const c of p.contracts) {
      await this.upsertContract(
        tx,
        {
          contractId: c.contractId,
          accountId: p.accountId,
          number: c.number,
          kind: c.kind,
          planName: c.planName,
          users: c.users,
          visitsIncluded: c.visitsIncluded,
          startAt: new Date(c.startAt),
          endAt: new Date(c.endAt),
          effectiveEndAt: c.effectiveEndAt ? new Date(c.effectiveEndAt) : null,
          status: c.status,
        },
        meta,
      );
    }
  }

  async onContractActivated(tx: RepTx, p: PayloadOf<typeof ContratoActivado>, meta: EventMeta): Promise<void> {
    await this.upsertContract(
      tx,
      {
        contractId: p.contractId,
        accountId: p.accountId,
        number: p.number ?? null,
        kind: p.kind,
        planName: p.planName ?? null,
        users: p.users,
        visitsIncluded: p.visitsIncluded,
        startAt: new Date(p.startAt),
        endAt: new Date(p.endAt),
        effectiveEndAt: null,
        status: "activo",
      },
      meta,
    );
  }

  async onContractRenewed(tx: RepTx, p: PayloadOf<typeof ContratoRenovado>, meta: EventMeta): Promise<void> {
    const at = new Date(meta.occurredAt);
    await tx
      .update(schema.contractRm)
      .set({ endAt: new Date(p.newEndAt), status: "renovado", lastEventAt: at, updatedAt: new Date() })
      .where(and(this.contractKey(p.contractId), sql`${schema.contractRm.lastEventAt} <= ${at}`));
  }

  async onContractCancelled(tx: RepTx, p: PayloadOf<typeof ContratoCancelado>, meta: EventMeta): Promise<void> {
    const at = new Date(meta.occurredAt);
    await tx
      .update(schema.contractRm)
      .set({ status: "cancelado", effectiveEndAt: new Date(p.effectiveAt), lastEventAt: at, updatedAt: new Date() })
      .where(and(this.contractKey(p.contractId), sql`${schema.contractRm.lastEventAt} <= ${at}`));
  }

  async onM365Changed(tx: RepTx, p: PayloadOf<typeof MicrosoftUsuarioCambiado>): Promise<void> {
    await tx
      .insert(schema.m365ChangeRm)
      .values({
        changeId: p.changeId,
        accountId: p.accountId,
        action: p.action,
        status: p.status,
        userPrincipalName: p.userPrincipalName,
        licensedUsers: p.licensedUsers,
        at: new Date(p.at),
        tenantId: this.tenant,
      })
      .onConflictDoNothing();
  }

  // ── mesa ───────────────────────────────────────────────────────────────────
  async onTicketCreated(tx: RepTx, p: PayloadOf<typeof TicketCreado>, meta: EventMeta): Promise<void> {
    if (!p.accountId) return; // leads' tickets are not part of a customer's report
    const at = new Date(meta.occurredAt);
    const row = {
      ticketId: p.ticketId,
      accountId: p.accountId,
      number: p.number,
      channel: p.channel,
      kind: p.kind,
      priority: p.priority,
      subject: p.subject,
      status: p.status,
      openedAt: new Date(p.openedAt),
      slaExempt: p.slaExempt,
      lastEventAt: at,
      tenantId: this.tenant,
    };
    await tx
      .insert(schema.ticketRm)
      .values(row)
      .onConflictDoUpdate({
        target: schema.ticketRm.ticketId,
        set: { number: p.number, channel: p.channel, kind: p.kind, priority: p.priority, subject: p.subject, status: p.status, openedAt: row.openedAt, slaExempt: p.slaExempt, lastEventAt: at, updatedAt: new Date() },
        setWhere: sql`${schema.ticketRm.lastEventAt} <= ${at}`,
      });
  }

  /** Status (and first response) only (§3.7). */
  async onTicketUpdated(tx: RepTx, p: PayloadOf<typeof TicketActualizado>, meta: EventMeta): Promise<void> {
    const at = new Date(meta.occurredAt);
    await tx
      .update(schema.ticketRm)
      .set({
        status: p.status,
        kind: p.kind,
        priority: p.priority,
        ...(p.firstResponseAt ? { firstResponseAt: new Date(p.firstResponseAt) } : {}),
        // a reopened ticket is not resolved any more
        ...(p.change === "reapertura" ? { resolvedAt: null, closedAt: null } : {}),
        lastEventAt: at,
        updatedAt: new Date(),
      })
      .where(and(this.ticketKey(p.ticketId), sql`${schema.ticketRm.lastEventAt} <= ${at}`));
  }

  async onTicketResolved(tx: RepTx, p: PayloadOf<typeof TicketResuelto>, meta: EventMeta): Promise<void> {
    const at = new Date(meta.occurredAt);
    await tx
      .update(schema.ticketRm)
      .set({
        status: "resuelto",
        resolvedAt: new Date(p.resolvedAt),
        slaExempt: p.slaExempt,
        responseBusinessMin: p.responseBusinessMin ?? null,
        ...(p.firstResponseAt ? { firstResponseAt: new Date(p.firstResponseAt) } : {}),
        lastEventAt: at,
        updatedAt: new Date(),
      })
      .where(and(this.ticketKey(p.ticketId), sql`${schema.ticketRm.lastEventAt} <= ${at}`));
  }

  async onTicketClosed(tx: RepTx, p: PayloadOf<typeof TicketCerrado>, meta: EventMeta): Promise<void> {
    const at = new Date(meta.occurredAt);
    await tx
      .update(schema.ticketRm)
      .set({
        status: "cerrado",
        closedAt: new Date(p.closedAt),
        ...(p.resolvedAt ? { resolvedAt: sql`coalesce(${schema.ticketRm.resolvedAt}, ${new Date(p.resolvedAt)})` } : {}),
        lastEventAt: at,
        updatedAt: new Date(),
      })
      .where(and(this.ticketKey(p.ticketId), sql`${schema.ticketRm.lastEventAt} <= ${at}`));
  }

  /** Simulated breaches (mesa dev) never count (D24); the first breach of each kind is kept. */
  async onSlaBreached(tx: RepTx, p: PayloadOf<typeof SlaIncumplido>): Promise<void> {
    if (p.simulated) return;
    const when = new Date(p.breachedAt);
    if (p.kind === "respuesta") {
      await tx.update(schema.ticketRm).set({ breachedRespuestaAt: when, updatedAt: new Date() }).where(and(this.ticketKey(p.ticketId), isNull(schema.ticketRm.breachedRespuestaAt)));
    } else {
      await tx.update(schema.ticketRm).set({ breachedSitioAt: when, updatedAt: new Date() }).where(and(this.ticketKey(p.ticketId), isNull(schema.ticketRm.breachedSitioAt)));
    }
  }

  /** §19 M9: only with `accountId`; the same `visit_rm` row is completed by the checkout. */
  async onVisitCheckin(tx: RepTx, p: PayloadOf<typeof VisitaCheckin>): Promise<void> {
    if (!p.accountId) return;
    const checkinAt = new Date(p.at);
    const onsiteDueAt = p.onsiteDueAt ? new Date(p.onsiteDueAt) : null;
    const onsiteOk = p.onsiteOk ?? null;
    await tx
      .insert(schema.visitRm)
      .values({ visitId: p.visitId, accountId: p.accountId, ticketId: p.ticketId ?? null, kind: p.kind, checkinAt, onsiteDueAt, onsiteOk, tenantId: this.tenant })
      .onConflictDoUpdate({ target: schema.visitRm.visitId, set: { checkinAt, onsiteDueAt, onsiteOk, updatedAt: new Date() } });
  }

  async onVisitCheckout(tx: RepTx, p: PayloadOf<typeof VisitaCheckout>): Promise<void> {
    if (!p.accountId) return;
    const checkoutAt = new Date(p.at);
    const checkinAt = new Date(p.checkinAt);
    await tx
      .insert(schema.visitRm)
      .values({
        visitId: p.visitId,
        accountId: p.accountId,
        ticketId: p.ticketId ?? null,
        kind: p.kind,
        checkinAt,
        checkoutAt,
        durationMin: p.durationMin,
        billableExtra: p.billableExtra,
        tenantId: this.tenant,
      })
      .onConflictDoUpdate({
        target: schema.visitRm.visitId,
        set: {
          checkoutAt,
          checkinAt: sql`coalesce(${schema.visitRm.checkinAt}, ${checkinAt})`,
          durationMin: p.durationMin,
          billableExtra: p.billableExtra,
          updatedAt: new Date(),
        },
      });
  }

  async onEquipment(tx: RepTx, p: PayloadOf<typeof EquipoInventariado>, meta: EventMeta): Promise<void> {
    const at = new Date(meta.occurredAt);
    for (const e of p.equipment) {
      await tx
        .insert(schema.equipmentRm)
        .values({ equipmentId: e.equipmentId, accountId: p.accountId, type: e.type, hostname: e.hostname, status: e.status, source: e.source, lastEventAt: at, tenantId: this.tenant })
        .onConflictDoUpdate({
          target: schema.equipmentRm.equipmentId,
          set: { accountId: p.accountId, type: e.type, hostname: e.hostname, status: e.status, source: e.source, lastEventAt: at, updatedAt: new Date() },
          setWhere: sql`${schema.equipmentRm.lastEventAt} <= ${at}`,
        });
    }
  }

  // ── monitoreo ──────────────────────────────────────────────────────────────
  async onAlert(tx: RepTx, p: PayloadOf<typeof AlertaCritica>): Promise<void> {
    await tx
      .insert(schema.alertRm)
      .values({ alertId: p.alertId, accountId: p.accountId, hostname: p.hostname, kind: p.kind, at: new Date(p.at), simulated: p.simulated, tenantId: this.tenant })
      .onConflictDoNothing();
  }

  async onAlertResolved(tx: RepTx, p: PayloadOf<typeof AlertaResuelta>): Promise<void> {
    await tx
      .update(schema.alertRm)
      .set({ resolvedAt: new Date(p.resolvedAt), resolvedBy: p.resolvedBy, updatedAt: new Date() })
      .where(and(eq(schema.alertRm.alertId, p.alertId), eq(schema.alertRm.tenantId, this.tenant)));
  }

  /** Daily status: one row per (account, Panamá day, agent); a day with any failure stays failed. */
  async onBackupStatus(tx: RepTx, p: PayloadOf<typeof RespaldoEstado>): Promise<void> {
    const day = panamaDay(new Date(p.generatedAt));
    for (const d of p.devices) {
      const lastOkAt = d.lastOkAt ? new Date(d.lastOkAt) : null;
      await tx
        .insert(schema.backupDayRm)
        .values({ accountId: p.accountId, day, agentId: d.agentId, hostname: d.hostname, ok: d.ok, lastOkAt, tenantId: this.tenant })
        .onConflictDoUpdate({
          target: [schema.backupDayRm.accountId, schema.backupDayRm.day, schema.backupDayRm.agentId],
          set: { hostname: d.hostname, ok: sql`${schema.backupDayRm.ok} and ${d.ok}`, lastOkAt: sql`coalesce(${lastOkAt}, ${schema.backupDayRm.lastOkAt})`, updatedAt: new Date() },
        });
    }
  }

  async onBackupFailed(tx: RepTx, p: PayloadOf<typeof RespaldoFallido>): Promise<void> {
    const day = panamaDay(new Date(p.lastCheckAt));
    const lastOkAt = p.lastOkAt ? new Date(p.lastOkAt) : null;
    await tx
      .insert(schema.backupDayRm)
      .values({ accountId: p.accountId, day, agentId: p.agentId, hostname: p.hostname, ok: false, lastOkAt, tenantId: this.tenant })
      .onConflictDoUpdate({
        target: [schema.backupDayRm.accountId, schema.backupDayRm.day, schema.backupDayRm.agentId],
        set: { ok: false, updatedAt: new Date() },
      });
  }

  /** `reopened: true` clears `up_at` / `downtime_min` of the same incident and keeps the first `down_at` (§19 minor 5). */
  async onLinkDown(tx: RepTx, p: PayloadOf<typeof EnlaceCaido>): Promise<void> {
    const base = tx.insert(schema.linkIncidentRm).values({ incidentId: p.incidentId, accountId: p.accountId, siteName: p.siteName, downAt: new Date(p.downAt), tenantId: this.tenant });
    if (p.reopened) {
      await base.onConflictDoUpdate({ target: schema.linkIncidentRm.incidentId, set: { upAt: null, downtimeMin: null, updatedAt: new Date() } });
    } else {
      await base.onConflictDoNothing();
    }
  }

  async onLinkUp(tx: RepTx, p: PayloadOf<typeof EnlaceRecuperado>): Promise<void> {
    const upAt = new Date(p.upAt);
    await tx
      .insert(schema.linkIncidentRm)
      .values({ incidentId: p.incidentId, accountId: p.accountId, siteName: p.siteName, downAt: new Date(p.downAt), upAt, downtimeMin: p.downtimeMin, tenantId: this.tenant })
      .onConflictDoUpdate({ target: schema.linkIncidentRm.incidentId, set: { upAt, downtimeMin: p.downtimeMin, updatedAt: new Date() } });
  }

  async onDeviceCount(tx: RepTx, p: PayloadOf<typeof ConteoEquiposMensual>): Promise<void> {
    const computedAt = new Date(p.computedAt);
    await tx
      .insert(schema.deviceCountRm)
      .values({ accountId: p.accountId, period: p.period, count: p.count, computedAt, tenantId: this.tenant })
      .onConflictDoUpdate({
        target: [schema.deviceCountRm.accountId, schema.deviceCountRm.period],
        set: { count: p.count, computedAt, updatedAt: new Date() },
        setWhere: sql`${schema.deviceCountRm.computedAt} <= ${computedAt}`,
      });
  }

  // ── facturacion ────────────────────────────────────────────────────────────
  async onInvoiceIssued(tx: RepTx, p: PayloadOf<typeof FacturaEmitida>, meta: EventMeta): Promise<void> {
    await tx
      .insert(schema.invoiceRm)
      .values({
        invoiceId: p.invoiceId,
        accountId: p.accountId,
        number: p.number,
        kind: p.kind,
        period: p.period ?? null,
        issuedAt: new Date(p.issuedAt),
        dueDate: p.dueDate,
        currency: p.total.currency,
        total: p.total.amount,
        balance: p.balance.amount,
        status: isZeroAmount(p.balance.amount) ? "pagada" : "emitida",
        pacSimulated: p.pacSimulated,
        lastEventAt: new Date(meta.occurredAt),
        tenantId: this.tenant,
      })
      .onConflictDoNothing();
  }

  async onInvoicePaid(tx: RepTx, p: PayloadOf<typeof FacturaPagada>, meta: EventMeta): Promise<void> {
    await this.setInvoice(tx, p.invoiceId, { balance: "0.00", status: "pagada" }, meta);
  }

  async onInvoiceOverdue(tx: RepTx, p: PayloadOf<typeof FacturaVencida>, meta: EventMeta): Promise<void> {
    await this.setInvoice(tx, p.invoiceId, { balance: p.balance.amount, status: isZeroAmount(p.balance.amount) ? "pagada" : "vencida" }, meta);
  }

  /** §19 B2: every payment kind (partial, `retencion`, …) → `balance = balanceAfter`; an older event never overwrites a newer balance. */
  async onPayment(tx: RepTx, p: PayloadOf<typeof PagoRegistrado>, meta: EventMeta): Promise<void> {
    await this.setInvoice(tx, p.invoiceId, { balance: p.balanceAfter.amount, ...(isZeroAmount(p.balanceAfter.amount) ? { status: "pagada" as const } : {}) }, meta);
  }

  /** The credit-note row; the invoice balance only when facturacion sent `invoiceBalanceAfter` (never derived). */
  async onCreditNote(tx: RepTx, p: PayloadOf<typeof NotaCreditoEmitida>, meta: EventMeta): Promise<void> {
    await tx
      .insert(schema.creditNoteRm)
      .values({ creditNoteId: p.creditNoteId, accountId: p.accountId, invoiceId: p.invoiceId, number: p.number, issuedAt: new Date(p.issuedAt), total: p.total.amount, currency: p.total.currency, tenantId: this.tenant })
      .onConflictDoNothing();
    if (p.invoiceBalanceAfter) {
      const amount = p.invoiceBalanceAfter.amount;
      await this.setInvoice(tx, p.invoiceId, { balance: amount, ...(isZeroAmount(amount) ? { status: "acreditada" as const } : {}) }, meta);
    }
  }

  async onAccountSuspended(tx: RepTx, p: PayloadOf<typeof CuentaSuspendida>, meta: EventMeta): Promise<void> {
    await this.setAccountStatus(tx, p.accountId, "suspendido", meta);
  }

  async onAccountReactivated(tx: RepTx, p: PayloadOf<typeof CuentaReactivada>, meta: EventMeta): Promise<void> {
    await this.setAccountStatus(tx, p.accountId, "activo", meta);
  }

  // ── helpers ────────────────────────────────────────────────────────────────
  private contractKey(contractId: string) {
    return and(eq(schema.contractRm.contractId, contractId), eq(schema.contractRm.tenantId, this.tenant));
  }

  private ticketKey(ticketId: string) {
    return and(eq(schema.ticketRm.ticketId, ticketId), eq(schema.ticketRm.tenantId, this.tenant));
  }

  private async setInvoice(tx: RepTx, invoiceId: string, set: { balance: string; status?: "emitida" | "pagada" | "vencida" | "acreditada" }, meta: EventMeta): Promise<void> {
    const at = new Date(meta.occurredAt);
    await tx
      .update(schema.invoiceRm)
      .set({ ...set, lastEventAt: at, updatedAt: new Date() })
      .where(and(eq(schema.invoiceRm.invoiceId, invoiceId), eq(schema.invoiceRm.tenantId, this.tenant), sql`${schema.invoiceRm.lastEventAt} <= ${at}`));
  }

  private async setAccountStatus(tx: RepTx, accountId: string, status: AccountStatus, meta: EventMeta): Promise<void> {
    const at = new Date(meta.occurredAt);
    await tx
      .update(schema.accountRm)
      .set({ status, lastEventAt: at, updatedAt: new Date() })
      .where(and(eq(schema.accountRm.accountId, accountId), eq(schema.accountRm.tenantId, this.tenant), sql`${schema.accountRm.lastEventAt} <= ${at}`));
  }

  private async upsertAccount(
    tx: RepTx,
    p: { accountId: string; company: string; ruc: string; dv: string; whatsapp: string; billingEmail: string; status: AccountStatus },
    meta: EventMeta,
  ): Promise<void> {
    const at = new Date(meta.occurredAt);
    await tx
      .insert(schema.accountRm)
      .values({ ...p, lastEventAt: at, tenantId: this.tenant })
      .onConflictDoUpdate({
        target: schema.accountRm.accountId,
        set: { company: p.company, ruc: p.ruc, dv: p.dv, whatsapp: p.whatsapp, billingEmail: p.billingEmail, status: p.status, lastEventAt: at, updatedAt: new Date() },
        setWhere: sql`${schema.accountRm.lastEventAt} <= ${at}`,
      });
  }

  private async upsertContract(
    tx: RepTx,
    c: {
      contractId: string;
      accountId: string;
      number: string | null;
      kind: "soporte" | "internet";
      planName: string | null;
      users: number;
      visitsIncluded: number;
      startAt: Date;
      endAt: Date;
      effectiveEndAt: Date | null;
      status: ContractStatus;
    },
    meta: EventMeta,
  ): Promise<void> {
    const at = new Date(meta.occurredAt);
    const { contractId: _id, ...rest } = c;
    await tx
      .insert(schema.contractRm)
      .values({ ...c, lastEventAt: at, tenantId: this.tenant })
      .onConflictDoUpdate({
        target: schema.contractRm.contractId,
        set: { ...rest, lastEventAt: at, updatedAt: new Date() },
        setWhere: sql`${schema.contractRm.lastEventAt} <= ${at}`,
      });
  }
}
