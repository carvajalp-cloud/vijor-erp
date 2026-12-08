import { Inject, Injectable } from "@nestjs/common";
import type { EventOf, FacturaEmitida, FacturaPagada, PriceTerms } from "@vijor/events";
import { type BaseEnv, ENV, LOGGER, type Logger } from "@vijor/service-kit";
import { and, eq, gte, inArray, isNotNull } from "drizzle-orm";
import { v7 as uuidv7 } from "uuid";

import { commissionOf, commissionStatusAfter } from "../domain/commission.js";
import * as schema from "../infrastructure/db/index.js";

import type { VentasTx } from "./catalog-rm.service.js";

type Env = BaseEnv & { SERVICES_ADMIN_OWNER_ID?: string | undefined; SERVICES_ADMIN_OWNER_NAME?: string | undefined };

export interface SignedServicesContract {
  id: string;
  number: string;
  leadId: string;
  quoteId: string;
  priceTerms: PriceTerms;
}

/** Cost of the subcontracted installer, printed in the installation task (owner, 2026-12-08). */
export const INSTALLER_TASK_COST = "50.00";

/**
 * A4 (Phase 9, ADR-0018): what happens in ventas when a services contract is signed — the admin's tasks (the gateway is
 * bought when sold, there is no stock; the installation is booked with the subcontracted installer) and the
 * salesperson's commission, held until the account has 3 paid invoices. Idempotent (task `auto_key`, one commission
 * per contract).
 */
@Injectable()
export class ServiceContractHooks {
  constructor(
    @Inject(ENV) private readonly env: Env,
    @Inject(LOGGER) private readonly log: Logger,
  ) {}

  async onSigned(tx: VentasTx, c: SignedServicesContract, now: Date): Promise<void> {
    const s = c.priceTerms.services;
    if (!s) return;
    const proposal = await tx.query.serviceProposals.findFirst({ where: eq(schema.serviceProposals.quoteId, c.quoteId) });
    const lead = await tx.query.leads.findFirst({ where: eq(schema.leads.id, c.leadId), columns: { ownerId: true, ownerName: true } });
    const owner = this.env.SERVICES_ADMIN_OWNER_ID
      ? { id: this.env.SERVICES_ADMIN_OWNER_ID, name: this.env.SERVICES_ADMIN_OWNER_NAME ?? "Administración" }
      : { id: proposal?.approvedBy ?? lead?.ownerId ?? "system", name: proposal?.approvedByName ?? lead?.ownerName ?? "Administración" };
    const tasks: { key: string; subject: string }[] = [];
    for (let site = 1; site <= s.sites; site++) {
      tasks.push({ key: `compra_gateway:${c.id}:${site}`, subject: `Comprar gateway a Intcomex — ${c.number}, sede ${site}` });
      tasks.push({ key: `instalacion:${c.id}:${site}`, subject: `Agendar instalación con el instalador (US$${INSTALLER_TASK_COST}) — ${c.number}, sede ${site}` });
    }
    for (const t of tasks) {
      await tx
        .insert(schema.leadActivities)
        .values({ id: uuidv7(), leadId: c.leadId, kind: "tarea", subject: t.subject, dueAt: now, ownerId: owner.id, ownerName: owner.name, autoKey: t.key, createdBy: "system", updatedBy: "system" })
        .onConflictDoNothing();
    }

    if (!proposal) {
      this.log.warn({ contractId: c.id }, "services contract without its proposal; no commission");
      return;
    }
    const seller = await tx.query.salesTeam.findFirst({ where: eq(schema.salesTeam.ownerId, proposal.ownerId) });
    const eligible = seller?.commissionEligible ?? true;
    const r = proposal.result;
    const amount = commissionOf({ eligible, mrcTaxable: s.mrc.taxable, internetCost: r.margin.internetCost, nrcTaxable: s.nrc.taxable, nrcCost: r.margin.nrcCost });
    await tx
      .insert(schema.commissions)
      .values({
        id: uuidv7(),
        contractId: c.id,
        serviceProposalId: proposal.id,
        leadId: c.leadId,
        ownerId: proposal.ownerId,
        ownerName: proposal.ownerName,
        eligible,
        mrcPart: amount.mrcPart,
        nrcPart: amount.nrcPart,
        total: amount.total,
        status: "por_pagar",
        signedAt: now,
        createdBy: "system",
        updatedBy: "system",
      })
      .onConflictDoNothing();
    await tx.insert(schema.leadEvents).values({ id: uuidv7(), leadId: c.leadId, kind: "servicios_firmados", data: { contractId: c.id, tasks: tasks.length, commission: amount.total } });
  }

  async applyInvoiceIssued(tx: VentasTx, p: EventOf<typeof FacturaEmitida>["payload"]): Promise<void> {
    const values = { accountId: p.accountId, number: p.number, issuedAt: new Date(p.issuedAt), updatedAt: new Date() };
    await tx.insert(schema.invoiceRm).values({ invoiceId: p.invoiceId, ...values }).onConflictDoUpdate({ target: schema.invoiceRm.invoiceId, set: values });
    await this.recompute(tx, p.accountId);
  }

  async applyInvoicePaid(tx: VentasTx, p: EventOf<typeof FacturaPagada>["payload"]): Promise<void> {
    const paidAt = new Date(p.paidAt);
    await tx
      .insert(schema.invoiceRm)
      .values({ invoiceId: p.invoiceId, accountId: p.accountId, number: p.number, paidAt, updatedAt: new Date() })
      .onConflictDoUpdate({ target: schema.invoiceRm.invoiceId, set: { paidAt, updatedAt: new Date() } });
    await this.recompute(tx, p.accountId);
  }

  /** Counts the account's paid invoices issued after each held commission's signature; releases at 3. */
  async recompute(tx: VentasTx, accountId: string): Promise<void> {
    const leads = await tx.select({ id: schema.leads.id }).from(schema.leads).where(eq(schema.leads.accountId, accountId));
    if (leads.length === 0) return;
    const held = await tx
      .select()
      .from(schema.commissions)
      .where(and(eq(schema.commissions.status, "por_pagar"), inArray(schema.commissions.leadId, leads.map((l) => l.id))));
    for (const c of held) {
      const paid = await tx
        .select({ id: schema.invoiceRm.invoiceId })
        .from(schema.invoiceRm)
        .where(and(eq(schema.invoiceRm.accountId, accountId), isNotNull(schema.invoiceRm.paidAt), gte(schema.invoiceRm.issuedAt, c.signedAt)));
      const status = commissionStatusAfter(c.status, paid.length);
      const now = new Date();
      await tx
        .update(schema.commissions)
        .set({ paidInvoices: paid.length, status, ...(status === "liberada" ? { releasedAt: now } : {}), updatedAt: now, updatedBy: "system" })
        .where(eq(schema.commissions.id, c.id));
    }
  }
}
