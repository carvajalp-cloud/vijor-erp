import { ConflictException, Inject, Injectable } from "@nestjs/common";
import type {
  ContratoActivado,
  ContratoCancelado,
  CuentaActualizada,
  CuentaCreada,
  PayloadOf,
} from "@vijor/events";
import { DB, type AuthUser } from "@vijor/service-kit";
import { and, asc, count, eq, inArray, isNull, lte, ne } from "drizzle-orm";

import {
  type ContractFacts,
  internetServiceEnded,
  internetSites,
  unmonitoredSites,
} from "../domain/sites.js";
import type { MonitoreoAccountView } from "../http/views.js";
import * as schema from "../infrastructure/db/index.js";

import { type EventMeta, type MonitoreoDb, type MonitoreoTx, isUniqueViolation, problem } from "./support.js";

export type AccountRmRow = typeof schema.accountRm.$inferSelect;
export type ContractRmRow = typeof schema.contractRm.$inferSelect;
type Reader = MonitoreoDb | MonitoreoTx;

interface AccountValues {
  company: string;
  whatsapp: string;
  sites: schema.MonitoreoSiteRm[];
  status: AccountRmRow["status"];
}

interface ContractValues {
  accountId: string;
  kind: ContractRmRow["kind"];
  status: ContractRmRow["status"];
  /** undefined = keep the stored sites (Phase-2 `contrato.activado` and `contrato.cancelado` carry none). */
  sites?: string[] | undefined;
  /** undefined = keep the stored effective end. */
  effectiveEndAt?: Date | null | undefined;
}

const siteRm = (s: {
  siteId: string;
  name: string;
  address: string;
  onsiteCoverage: boolean;
}): schema.MonitoreoSiteRm => ({
  siteId: s.siteId,
  name: s.name,
  address: s.address,
  onsiteCoverage: s.onsiteCoverage,
});

function toCounts(rows: { accountId: string | null; n: number }[]): Map<string, number> {
  const out = new Map<string, number>();
  for (const r of rows) if (r.accountId !== null) out.set(r.accountId, Number(r.n));
  return out;
}

export const contractFacts = (c: ContractRmRow): ContractFacts => ({
  kind: c.kind,
  status: c.status,
  sites: c.sites,
  effectiveEndAt: c.effectiveEndAt,
});

/**
 * ACCOUNT_RM and CONTRACT_RM, fed by clientes events only (F13.3, ADR-0004), plus the RMM client mapping that
 * monitoreo owns. Upserts are guarded by `last_event_at ≤ envelope.occurredAt` (`setWhere`), so the 30-day replay
 * of the `monitoreo-on-clientes` durable never overwrites newer state; `temporaryPassword`, contacts and every other
 * credential are never stored.
 */
@Injectable()
export class ReadModelService {
  constructor(@Inject(DB) private readonly db: MonitoreoDb) {}

  /** `clientes.cuenta.creada` → identity, sites, status activo. */
  applyAccountCreated(
    tx: MonitoreoTx,
    p: PayloadOf<typeof CuentaCreada>,
    meta: EventMeta,
  ): Promise<{ applied: boolean }> {
    return this.upsertAccount(
      tx,
      p.accountId,
      { company: p.company, whatsapp: p.whatsapp, sites: p.sites.map(siteRm), status: "activo" },
      new Date(meta.occurredAt),
    );
  }

  /** `clientes.cuenta.actualizada` → identity + status + every contract snapshot (republish, status change, new contract). */
  async applyAccountUpdated(
    tx: MonitoreoTx,
    p: PayloadOf<typeof CuentaActualizada>,
    meta: EventMeta,
  ): Promise<{ applied: boolean; contracts: number }> {
    const at = new Date(meta.occurredAt);
    const r = await this.upsertAccount(
      tx,
      p.accountId,
      { company: p.company, whatsapp: p.whatsapp, sites: p.sites.map(siteRm), status: p.status },
      at,
    );
    let contracts = 0;
    for (const c of p.contracts) {
      const applied = await this.upsertContract(
        tx,
        c.contractId,
        {
          accountId: p.accountId,
          kind: c.kind,
          status: c.status,
          sites: c.sites,
          effectiveEndAt: c.effectiveEndAt ? new Date(c.effectiveEndAt) : null,
        },
        at,
      );
      if (applied) contracts++;
    }
    return { applied: r.applied, contracts };
  }

  /** `clientes.contrato.activado` → the contract with its sites, status activo; never revives a cancelled row. */
  async applyContractActivated(
    tx: MonitoreoTx,
    p: PayloadOf<typeof ContratoActivado>,
    meta: EventMeta,
  ): Promise<{ applied: boolean }> {
    const applied = await this.upsertContract(
      tx,
      p.contractId,
      { accountId: p.accountId, kind: p.kind, status: "activo", sites: p.sites },
      new Date(meta.occurredAt),
      { keepCancelled: true },
    );
    return { applied };
  }

  /** `clientes.contrato.cancelado` → status cancelado + `effective_end_at`; probes stop after it (N36). */
  async applyContractCancelled(
    tx: MonitoreoTx,
    p: PayloadOf<typeof ContratoCancelado>,
    meta: EventMeta,
  ): Promise<{ applied: boolean }> {
    const applied = await this.upsertContract(
      tx,
      p.contractId,
      { accountId: p.accountId, kind: p.kind, status: "cancelado", effectiveEndAt: new Date(p.effectiveAt) },
      new Date(meta.occurredAt),
    );
    return { applied };
  }

  async account(r: Reader, accountId: string): Promise<AccountRmRow | undefined> {
    const [a] = await r.select().from(schema.accountRm).where(eq(schema.accountRm.accountId, accountId));
    return a;
  }

  async contractsOf(r: Reader, accountIds: readonly string[]): Promise<Map<string, ContractRmRow[]>> {
    const out = new Map<string, ContractRmRow[]>();
    if (accountIds.length === 0) return out;
    const rows = await r
      .select()
      .from(schema.contractRm)
      .where(inArray(schema.contractRm.accountId, [...accountIds]))
      .orderBy(asc(schema.contractRm.createdAt));
    for (const c of rows) out.set(c.accountId, [...(out.get(c.accountId) ?? []), c]);
    return out;
  }

  /** N36 gate of the probe pass and of the backup tickets: account `activo` and internet service not ended. */
  probeAllowed(account: AccountRmRow | undefined, contracts: readonly ContractRmRow[], now: Date): boolean {
    if (!account || account.status !== "activo") return false;
    return !internetServiceEnded(contracts.map(contractFacts), now);
  }

  /** `GET /accounts` (F13.7, N21). */
  async listAccounts(now = new Date(), only?: string): Promise<MonitoreoAccountView[]> {
    const where = only ? eq(schema.accountRm.accountId, only) : undefined;
    const accounts = await this.db
      .select()
      .from(schema.accountRm)
      .where(where)
      .orderBy(asc(schema.accountRm.company));
    if (accounts.length === 0) return [];
    const ids = accounts.map((a) => a.accountId);
    const contracts = await this.contractsOf(this.db, ids);
    const monitors = await this.db
      .select({
        accountId: schema.linkMonitors.accountId,
        siteId: schema.linkMonitors.siteId,
        siteName: schema.linkMonitors.siteName,
        active: schema.linkMonitors.active,
      })
      .from(schema.linkMonitors)
      .where(and(inArray(schema.linkMonitors.accountId, ids), eq(schema.linkMonitors.active, true)));
    const agentCounts = toCounts(
      await this.db
        .select({ accountId: schema.agents.accountId, n: count() })
        .from(schema.agents)
        .where(and(inArray(schema.agents.accountId, ids), isNull(schema.agents.retiredAt)))
        .groupBy(schema.agents.accountId),
    );
    const alertCounts = toCounts(
      await this.db
        .select({ accountId: schema.alerts.accountId, n: count() })
        .from(schema.alerts)
        .where(and(inArray(schema.alerts.accountId, ids), isNull(schema.alerts.resolvedAt)))
        .groupBy(schema.alerts.accountId),
    );
    return accounts.map((a) => {
      const own = monitors.filter((m) => m.accountId === a.accountId);
      const sites = internetSites((contracts.get(a.accountId) ?? []).map(contractFacts), now);
      return {
        accountId: a.accountId,
        company: a.company,
        status: a.status,
        rmmClientId: a.rmmClientId,
        sites: a.sites.map((s) => ({ siteId: s.siteId, name: s.name, address: s.address })),
        internetSites: sites,
        unmonitoredInternetSites: unmonitoredSites(sites, a.sites, own),
        agents: agentCounts.get(a.accountId) ?? 0,
        openAlerts: alertCounts.get(a.accountId) ?? 0,
        linkMonitors: own.length,
      };
    });
  }

  /** `GET /status.unmonitoredInternetSites`: internet sites of active accounts without an active monitor (N21). */
  async unmonitoredInternetSites(
    now = new Date(),
  ): Promise<{ accountId: string; company: string; site: string }[]> {
    const views = await this.listAccounts(now);
    return views
      .filter((v) => v.status === "activo")
      .flatMap((v) =>
        v.unmonitoredInternetSites.map((site) => ({ accountId: v.accountId, company: v.company, site })),
      );
  }

  /** `PUT /accounts/:id/rmm`: the Tactical RMM client pk of the account (chain step 3 of F9.4). */
  async setRmmClient(
    tx: MonitoreoTx,
    accountId: string,
    rmmClientId: string | null,
    _user: AuthUser | undefined,
    now = new Date(),
  ): Promise<void> {
    const [a] = await tx
      .select()
      .from(schema.accountRm)
      .where(eq(schema.accountRm.accountId, accountId))
      .for("update");
    if (!a) throw new ConflictException(problem("account_not_synced", "La cuenta aún no llegó al monitoreo"));
    if (rmmClientId !== null) {
      const [taken] = await tx
        .select({ accountId: schema.accountRm.accountId })
        .from(schema.accountRm)
        .where(and(eq(schema.accountRm.rmmClientId, rmmClientId), ne(schema.accountRm.accountId, accountId)));
      if (taken)
        throw new ConflictException(
          problem("rmm_client_taken", "Ese cliente de Tactical RMM ya está asignado a otra cuenta"),
        );
    }
    try {
      await tx.transaction((sp) =>
        sp
          .update(schema.accountRm)
          .set({ rmmClientId, updatedAt: now })
          .where(eq(schema.accountRm.accountId, accountId)),
      );
    } catch (err) {
      if (isUniqueViolation(err)) {
        throw new ConflictException(
          problem("rmm_client_taken", "Ese cliente de Tactical RMM ya está asignado a otra cuenta"),
        );
      }
      throw err;
    }
  }

  async accountByRmmClient(r: Reader, rmmClientId: string): Promise<AccountRmRow | undefined> {
    const [a] = await r.select().from(schema.accountRm).where(eq(schema.accountRm.rmmClientId, rmmClientId));
    return a;
  }

  /**
   * F9.4 account chain: the `CuentaERP` uuid when this read model knows it → the agent's account → the account mapped
   * to the RMM client (`PUT /accounts/:id/rmm`) → null (stored unmapped, never counted, never a ticket).
   */
  async resolveAccount(
    r: Reader,
    hint: { accountId: string | null; agentAccountId: string | null; clientId: string | null },
  ): Promise<string | null> {
    if (hint.accountId !== null && (await this.account(r, hint.accountId))) return hint.accountId;
    if (hint.agentAccountId !== null) return hint.agentAccountId;
    if (hint.clientId !== null) return (await this.accountByRmmClient(r, hint.clientId))?.accountId ?? null;
    return null;
  }

  private async upsertAccount(
    tx: MonitoreoTx,
    accountId: string,
    v: AccountValues,
    at: Date,
  ): Promise<{ applied: boolean }> {
    const set = {
      company: v.company,
      whatsapp: v.whatsapp,
      sites: v.sites,
      status: v.status,
      lastEventAt: at,
      updatedAt: new Date(),
    };
    const rows = await tx
      .insert(schema.accountRm)
      .values({ accountId, ...set })
      .onConflictDoUpdate({
        target: schema.accountRm.accountId,
        set,
        setWhere: lte(schema.accountRm.lastEventAt, at),
      })
      .returning({ accountId: schema.accountRm.accountId });
    return { applied: rows.length > 0 };
  }

  private async upsertContract(
    tx: MonitoreoTx,
    contractId: string,
    v: ContractValues,
    at: Date,
    opts: { keepCancelled?: boolean } = {},
  ): Promise<boolean> {
    const set = {
      accountId: v.accountId,
      kind: v.kind,
      status: v.status,
      ...(v.sites !== undefined ? { sites: v.sites } : {}),
      ...(v.effectiveEndAt !== undefined ? { effectiveEndAt: v.effectiveEndAt } : {}),
      lastEventAt: at,
      updatedAt: new Date(),
    };
    const newer = lte(schema.contractRm.lastEventAt, at);
    // `and()` of two conditions is never undefined; `?? newer` only satisfies its `SQL | undefined` type
    const guard = opts.keepCancelled
      ? (and(newer, ne(schema.contractRm.status, "cancelado")) ?? newer)
      : newer;
    const rows = await tx
      .insert(schema.contractRm)
      .values({ contractId, ...set, sites: v.sites ?? [], effectiveEndAt: v.effectiveEndAt ?? null })
      .onConflictDoUpdate({
        target: schema.contractRm.contractId,
        set,
        setWhere: guard,
      })
      .returning({ contractId: schema.contractRm.contractId });
    return rows.length > 0;
  }
}
