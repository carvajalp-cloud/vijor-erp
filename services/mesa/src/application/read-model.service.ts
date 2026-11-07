import { Inject, Injectable } from "@nestjs/common";
import type {
  ContratoActivado,
  ContratoCancelado,
  ContratoPorVencer,
  ContratoRenovado,
  CuentaActualizada,
  CuentaCreada,
  PayloadOf,
} from "@vijor/events";
import { LOGGER, type Logger } from "@vijor/service-kit";
import { and, asc, eq, inArray, lte, ne, sql } from "drizzle-orm";

import { type ContractKind, activeOfKind, isReactivation, pickContract } from "../domain/contract.js";
import * as schema from "../infrastructure/db/index.js";

import type { MesaTx } from "./agenda.service.js";
import { SlaService } from "./sla.service.js";
import type { EventMeta } from "./support.js";

export type AccountRow = typeof schema.accountRm.$inferSelect;
export type ContractRow = typeof schema.contractRm.$inferSelect;

type ContactIn = { contactId: string; name: string; role?: string | undefined; phone?: string | undefined; email?: string | undefined };

/** Field by field: `temporaryPassword`, `keycloakUserId` and `portalAccess` are never stored (F13.2). */
function contactRm(c: ContactIn): schema.AccountContactRm {
  return {
    contactId: c.contactId,
    name: c.name,
    ...(c.role ? { role: c.role } : {}),
    ...(c.phone ? { phone: c.phone } : {}),
    ...(c.email ? { email: c.email } : {}),
  };
}

function siteRm(s: { siteId: string; name: string; address: string; onsiteCoverage: boolean }): schema.AccountSiteRm {
  return { siteId: s.siteId, name: s.name, address: s.address, onsiteCoverage: s.onsiteCoverage };
}

/**
 * ACCOUNT_RM and CONTRACT_RM of mesa, fed by clientes events only (F13.2, ADR-0004). Every upsert
 * is guarded by `last_event_at ≤ envelope.occurredAt` (`setWhere`), so the 30-day replay of the
 * `mesa-on-clientes` durable never overwrites newer state; a cancelled contract is never revived
 * by an activation. Credentials are never stored.
 */
@Injectable()
export class ReadModelService {
  constructor(
    @Inject(LOGGER) private readonly log: Logger,
    @Inject(SlaService) private readonly sla: SlaService,
  ) {}

  /** `clientes.cuenta.creada` → identity, contacts, sites, status activo. */
  async applyAccountCreated(tx: MesaTx, p: PayloadOf<typeof CuentaCreada>, meta: EventMeta): Promise<{ applied: boolean }> {
    const applied = await this.upsertAccount(
      tx,
      p.accountId,
      {
        company: p.company,
        ruc: p.ruc,
        whatsapp: p.whatsapp,
        billingEmail: p.billingEmail,
        contacts: p.contacts.map(contactRm),
        sites: p.sites.map(siteRm),
        status: "activo",
      },
      new Date(meta.occurredAt),
    );
    return { applied };
  }

  /** `clientes.cuenta.actualizada` → identity incl. status + every contract snapshot (republish, status change, new contract). */
  async applyAccountUpdated(
    tx: MesaTx,
    p: PayloadOf<typeof CuentaActualizada>,
    meta: EventMeta,
  ): Promise<{ applied: boolean; contracts: number; reactivated?: number | undefined }> {
    const at = new Date(meta.occurredAt);
    const previous = (await this.account(tx, p.accountId))?.status;
    const applied = await this.upsertAccount(
      tx,
      p.accountId,
      {
        company: p.company,
        ruc: p.ruc,
        whatsapp: p.whatsapp,
        billingEmail: p.billingEmail,
        contacts: p.contacts.map(contactRm),
        sites: p.sites.map(siteRm),
        status: p.status,
      },
      at,
    );
    let contracts = 0;
    for (const c of p.contracts) {
      const values = {
        accountId: p.accountId,
        kind: c.kind,
        number: c.number,
        planCode: c.planCode,
        planName: c.planName,
        users: c.users,
        visitsIncluded: c.visitsIncluded,
        slaPolicy: { responseMin: c.slaPolicy.responseMin, onsiteNextBusinessDay: c.slaPolicy.onsiteNextBusinessDay },
        sites: c.sites,
        startAt: new Date(c.startAt),
        endAt: new Date(c.endAt),
        status: c.status,
        effectiveEndAt: c.effectiveEndAt ? new Date(c.effectiveEndAt) : null,
        lastEventAt: at,
        updatedAt: new Date(),
      };
      const rows = await tx
        .insert(schema.contractRm)
        .values({ contractId: c.contractId, ...values })
        .onConflictDoUpdate({ target: schema.contractRm.contractId, set: values, setWhere: lte(schema.contractRm.lastEventAt, at) })
        .returning({ contractId: schema.contractRm.contractId });
      if (rows.length > 0) contracts++;
    }
    // Phase 4 (§17 M4): reactivation — the tickets opened during the suspension get their clock from this instant, same transaction.
    if (applied && isReactivation(previous, p.status)) {
      const reactivated = await this.sla.restartAfterSuspension(tx, p.accountId, at, new Date());
      return { applied, contracts, reactivated };
    }
    return { applied, contracts };
  }

  /** `clientes.contrato.activado` → the contract (status activo); never revives a cancelled row. */
  async applyContractActivated(tx: MesaTx, p: PayloadOf<typeof ContratoActivado>, meta: EventMeta): Promise<{ applied: boolean }> {
    const at = new Date(meta.occurredAt);
    const set = {
      accountId: p.accountId,
      kind: p.kind,
      planCode: p.planCode,
      users: p.users,
      visitsIncluded: p.visitsIncluded,
      slaPolicy: { responseMin: p.slaPolicy.responseMin, onsiteNextBusinessDay: p.slaPolicy.onsiteNextBusinessDay },
      startAt: new Date(p.startAt),
      endAt: new Date(p.endAt),
      status: "activo" as const,
      lastEventAt: at,
      updatedAt: new Date(),
      ...(p.number ? { number: p.number } : {}),
      ...(p.planName ? { planName: p.planName } : {}),
      ...(p.sites ? { sites: p.sites } : {}),
    };
    const rows = await tx
      .insert(schema.contractRm)
      .values({ contractId: p.contractId, ...set, sites: p.sites ?? [] })
      .onConflictDoUpdate({
        target: schema.contractRm.contractId,
        set,
        setWhere: sql`${schema.contractRm.lastEventAt} <= ${at} and ${schema.contractRm.status} <> 'cancelado'`,
      })
      .returning({ contractId: schema.contractRm.contractId });
    return { applied: rows.length > 0 };
  }

  /** `clientes.contrato.por_vencer` → status por_vencer. */
  applyContractExpiring(tx: MesaTx, p: PayloadOf<typeof ContratoPorVencer>, meta: EventMeta): Promise<{ applied: boolean }> {
    return this.updateContract(tx, p.contractId, { status: "por_vencer", endAt: new Date(p.endAt) }, new Date(meta.occurredAt), true);
  }

  /** `clientes.contrato.renovado` → status renovado, `end_at = newEndAt`. */
  applyContractRenewed(tx: MesaTx, p: PayloadOf<typeof ContratoRenovado>, meta: EventMeta): Promise<{ applied: boolean }> {
    return this.updateContract(tx, p.contractId, { status: "renovado", endAt: new Date(p.newEndAt) }, new Date(meta.occurredAt), true);
  }

  /** `clientes.contrato.cancelado` → status cancelado, `effective_end_at = effectiveAt` (active until then, trap #46). */
  applyContractCancelled(tx: MesaTx, p: PayloadOf<typeof ContratoCancelado>, meta: EventMeta): Promise<{ applied: boolean }> {
    return this.updateContract(
      tx,
      p.contractId,
      { status: "cancelado", effectiveEndAt: new Date(p.effectiveAt) },
      new Date(meta.occurredAt),
      false,
    );
  }

  async account(tx: MesaTx, accountId: string): Promise<AccountRow | undefined> {
    const [a] = await tx.select().from(schema.accountRm).where(eq(schema.accountRm.accountId, accountId));
    return a;
  }

  async accounts(tx: MesaTx, accountIds: readonly (string | null)[]): Promise<Map<string, AccountRow>> {
    const ids = [...new Set(accountIds.filter((id): id is string => id !== null))];
    const out = new Map<string, AccountRow>();
    if (ids.length === 0) return out;
    const rows = await tx.select().from(schema.accountRm).where(inArray(schema.accountRm.accountId, ids));
    for (const r of rows) out.set(r.accountId, r);
    return out;
  }

  async contracts(tx: MesaTx, accountId: string): Promise<ContractRow[]> {
    return tx.select().from(schema.contractRm).where(eq(schema.contractRm.accountId, accountId)).orderBy(asc(schema.contractRm.startAt));
  }

  async contract(tx: MesaTx, contractId: string): Promise<ContractRow | undefined> {
    const [c] = await tx.select().from(schema.contractRm).where(eq(schema.contractRm.contractId, contractId));
    return c;
  }

  /** Active soporte (newest start) else active internet at `at`, or null (§0 "active contract"). */
  async activeContract(tx: MesaTx, accountId: string, at: Date): Promise<ContractRow | null> {
    return pickContract(await this.contracts(tx, accountId), at);
  }

  async activeOfKind(tx: MesaTx, accountId: string, kind: ContractKind, at: Date): Promise<ContractRow | null> {
    return activeOfKind(await this.contracts(tx, accountId), kind, at);
  }

  private async upsertAccount(
    tx: MesaTx,
    accountId: string,
    v: {
      company: string;
      ruc: string;
      whatsapp: string;
      billingEmail: string;
      contacts: schema.AccountContactRm[];
      sites: schema.AccountSiteRm[];
      status: AccountRow["status"];
    },
    at: Date,
  ): Promise<boolean> {
    const set = { ...v, lastEventAt: at, updatedAt: new Date() };
    const rows = await tx
      .insert(schema.accountRm)
      .values({ accountId, ...set })
      .onConflictDoUpdate({ target: schema.accountRm.accountId, set, setWhere: lte(schema.accountRm.lastEventAt, at) })
      .returning({ accountId: schema.accountRm.accountId });
    return rows.length > 0;
  }

  private async updateContract(
    tx: MesaTx,
    contractId: string,
    set: { status: ContractRow["status"]; endAt?: Date; effectiveEndAt?: Date },
    at: Date,
    keepCancelled: boolean,
  ): Promise<{ applied: boolean }> {
    const guard = lte(schema.contractRm.lastEventAt, at);
    const rows = await tx
      .update(schema.contractRm)
      .set({ ...set, lastEventAt: at, updatedAt: new Date() })
      .where(
        and(eq(schema.contractRm.contractId, contractId), keepCancelled ? and(guard, ne(schema.contractRm.status, "cancelado")) : guard),
      )
      .returning({ contractId: schema.contractRm.contractId });
    if (rows.length === 0) {
      const known = await tx.select({ id: schema.contractRm.contractId }).from(schema.contractRm).where(eq(schema.contractRm.contractId, contractId));
      if (known.length === 0) this.log.warn({ contractId, status: set.status }, "contract event for a contract mesa does not know yet: skipped");
    }
    return { applied: rows.length > 0 };
  }
}
