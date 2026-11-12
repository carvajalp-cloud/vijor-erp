import { Inject, Injectable, NotFoundException } from "@nestjs/common";
import type { ContratoActivado, ContratoCancelado, ContratoPorVencer, ContratoRenovado, CuentaActualizada, CuentaCreada, PayloadOf } from "@vijor/events";
import { DB, LOGGER, type Logger } from "@vijor/service-kit";
import { and, asc, count, eq, inArray, isNotNull, lte, sql } from "drizzle-orm";

import { type ContractPatch, mergeContracts } from "../domain/account.js";
import { classifyHttp, nextPushAttempt } from "../domain/backoff.js";
import { type AccountRmView, type NetopsCustomer, customerSnapshot, nextRecomputeAt, snapshotHash, toRmContact } from "../domain/customer.js";
import * as schema from "../infrastructure/db/index.js";
import { NETOPS_CLIENT, type NetopsClient } from "../infrastructure/netops.client.js";

import { type EventMeta, type IntegracionesDb, type IntegracionesTx, type Reader, problem } from "./support.js";

export type AccountRmRow = typeof schema.accountRm.$inferSelect;
export type CustomerSyncRow = typeof schema.customerSync.$inferSelect;

/** Lease of a claimed push row: another replica skips it until then (§7). */
const LEASE_MS = 2 * 60_000;
const PUSH_BATCH = 20;
const RECOMPUTE_BATCH = 50;

/**
 * `last_event_at` of an `account_rm` row created by a contract event that arrived before its account event: the row
 * only holds contracts (no identity) and is never snapshotted. Any cuenta.* event is newer and fills the identity.
 */
export const PENDING_ACCOUNT_AT = new Date(0);
export const isPendingAccount = (a: Pick<AccountRmRow, "lastEventAt">): boolean => a.lastEventAt.getTime() === PENDING_ACCOUNT_AT.getTime();

export function rmView(a: AccountRmRow): AccountRmView {
  return {
    accountId: a.accountId,
    company: a.company,
    ruc: a.ruc,
    dv: a.dv,
    status: a.status,
    whatsapp: a.whatsapp,
    contacts: a.contacts,
    sites: a.sites,
    contracts: a.contracts,
  };
}

const sites = (list: readonly { siteId: string; name: string; address: string }[]) => list.map((s) => ({ siteId: s.siteId, name: s.name, address: s.address }));

export interface CustomerSyncView {
  accountId: string;
  company: string;
  netopsStatus: NetopsCustomer["status"];
  status: CustomerSyncRow["status"];
  pushedAt: string | null;
  attempts: number;
  nextAttemptAt: string | null;
  lastError: string | null;
}

/**
 * ERP → NetOps (CONTRACT §3.3, §7, D14): the clientes read model (`account_rm`, merged per contract with order
 * guards) and the outbound queue `customer_sync`. Consumers only write rows inside their transaction; the HTTP call
 * happens in the push loop, never inside a transaction.
 */
@Injectable()
export class CustomerSyncService {
  constructor(
    @Inject(DB) private readonly db: IntegracionesDb,
    @Inject(LOGGER) private readonly log: Logger,
    @Inject(NETOPS_CLIENT) private readonly client: NetopsClient,
  ) {}

  /** The known account (a pending row that only holds early contracts is not an account yet: webhooks wait for it). */
  async account(r: Reader, accountId: string): Promise<AccountRmRow | undefined> {
    const [a] = await r.select().from(schema.accountRm).where(eq(schema.accountRm.accountId, accountId));
    return a && !isPendingAccount(a) ? a : undefined;
  }

  private async lockAccount(tx: IntegracionesTx, accountId: string): Promise<AccountRmRow | undefined> {
    const [a] = await tx.select().from(schema.accountRm).where(eq(schema.accountRm.accountId, accountId)).for("update");
    return a;
  }

  /** `clientes.cuenta.creada` → identity, allow-listed contacts, sites, status activo. */
  async applyAccountCreated(tx: IntegracionesTx, p: PayloadOf<typeof CuentaCreada>, meta: EventMeta): Promise<{ applied: boolean; changed: boolean }> {
    const at = new Date(meta.occurredAt);
    const prev = await this.lockAccount(tx, p.accountId);
    if (prev && prev.lastEventAt.getTime() > at.getTime()) return { applied: false, changed: false };
    const values = {
      company: p.company,
      ruc: p.ruc,
      dv: p.dv,
      whatsapp: p.whatsapp,
      // allow-list (critique m2): name, role, phone, email only — never temporaryPassword or keycloak ids
      contacts: p.contacts.map((c) => toRmContact({ name: c.name, role: c.role, phone: c.phone, email: c.email })),
      sites: sites(p.sites),
      status: "activo" as const,
      lastEventAt: at,
      updatedAt: new Date(),
      updatedBy: "clientes",
    };
    if (prev) await tx.update(schema.accountRm).set(values).where(eq(schema.accountRm.accountId, p.accountId));
    else await tx.insert(schema.accountRm).values({ accountId: p.accountId, ...values, contracts: [], createdBy: "clientes" });
    return { applied: true, changed: await this.resnapshot(tx, p.accountId, new Date(), at) };
  }

  /** `clientes.cuenta.actualizada` → identity + status (guarded) and every contract snapshot (merged per contract). */
  async applyAccountUpdated(tx: IntegracionesTx, p: PayloadOf<typeof CuentaActualizada>, meta: EventMeta): Promise<{ applied: boolean; contracts: number; changed: boolean }> {
    const at = new Date(meta.occurredAt);
    const prev = await this.lockAccount(tx, p.accountId);
    const patches: ContractPatch[] = p.contracts.map((c) => ({
      kind: "snapshot",
      contractId: c.contractId,
      contractKind: c.kind,
      status: c.status,
      sites: c.sites,
      startAt: c.startAt,
      endAt: c.endAt,
      effectiveEndAt: c.effectiveEndAt,
    }));
    const merged = mergeContracts(prev?.contracts ?? [], patches, meta.occurredAt);
    const newer = !prev || prev.lastEventAt.getTime() <= at.getTime();
    const identity = {
      company: p.company,
      ruc: p.ruc,
      dv: p.dv,
      whatsapp: p.whatsapp,
      contacts: p.contacts.map((c) => toRmContact({ name: c.name, role: c.role, phone: c.phone, email: c.email })),
      sites: sites(p.sites),
      status: p.status,
      lastEventAt: at,
    };
    if (!prev) {
      await tx.insert(schema.accountRm).values({ accountId: p.accountId, ...identity, contracts: merged.contracts, createdBy: "clientes", updatedBy: "clientes" });
    } else {
      await tx
        .update(schema.accountRm)
        .set({ ...(newer ? identity : {}), contracts: merged.contracts, updatedAt: new Date(), updatedBy: "clientes" })
        .where(eq(schema.accountRm.accountId, p.accountId));
    }
    return { applied: newer, contracts: merged.applied, changed: await this.resnapshot(tx, p.accountId, new Date(), at) };
  }

  activated(p: PayloadOf<typeof ContratoActivado>): ContractPatch {
    return { kind: "activado", contractId: p.contractId, contractKind: p.kind, sites: p.sites, startAt: p.startAt, endAt: p.endAt };
  }
  cancelled(p: PayloadOf<typeof ContratoCancelado>): ContractPatch {
    return { kind: "cancelado", contractId: p.contractId, contractKind: p.kind, effectiveAt: p.effectiveAt, withinGuarantee: p.withinGuarantee };
  }
  renewed(p: PayloadOf<typeof ContratoRenovado>): ContractPatch {
    return { kind: "renovado", contractId: p.contractId, newEndAt: p.newEndAt };
  }
  expiring(p: PayloadOf<typeof ContratoPorVencer>): ContractPatch {
    return { kind: "por_vencer", contractId: p.contractId, endAt: p.endAt };
  }

  /**
   * `clientes.contrato.*` → the contract merged into the account row. A contract of an account this read model does
   * not know yet is kept, not dropped: a pending row (`isPendingAccount`, no identity) holds the contracts until
   * `cuenta.creada` / `cuenta.actualizada` brings the identity; until then nothing is snapshotted or pushed, so the
   * first push of a new customer already carries its services and Conecta sites.
   */
  async applyContract(tx: IntegracionesTx, accountId: string, patch: ContractPatch, meta: EventMeta): Promise<{ applied: boolean; reason?: string; changed: boolean }> {
    let prev = await this.lockAccount(tx, accountId);
    if (!prev) {
      await tx
        .insert(schema.accountRm)
        .values({ accountId, company: "", ruc: "", dv: "", status: "activo", contacts: [], sites: [], contracts: [], lastEventAt: PENDING_ACCOUNT_AT, createdBy: "clientes", updatedBy: "clientes" })
        .onConflictDoNothing();
      prev = await this.lockAccount(tx, accountId);
      if (!prev) return { applied: false, reason: "cuenta_desconocida", changed: false };
    }
    const merged = mergeContracts(prev.contracts, [patch], meta.occurredAt);
    if (merged.applied === 0) return { applied: false, reason: "sin_cambio", changed: false };
    await tx.update(schema.accountRm).set({ contracts: merged.contracts, updatedAt: new Date(), updatedBy: "clientes" }).where(eq(schema.accountRm.accountId, accountId));
    if (isPendingAccount(prev)) return { applied: true, reason: "cuenta_pendiente", changed: false };
    return { applied: true, changed: await this.resnapshot(tx, accountId, new Date(), new Date(meta.occurredAt)) };
  }

  /**
   * Rebuilds the snapshot of one account at `now` and upserts `customer_sync` (same rule for consumers and the
   * recompute loop): a changed hash → `pendiente`, due now, attempts 0; always refreshes `recompute_at`.
   * Returns whether the hash changed (a push is due).
   */
  async resnapshot(tx: IntegracionesTx, accountId: string, now: Date, updatedAt: Date = now): Promise<boolean> {
    const rm = await this.account(tx, accountId);
    if (!rm || isPendingAccount(rm)) return false;
    const view = rmView(rm);
    const snapshot = customerSnapshot(view, now, updatedAt);
    const hash = snapshotHash(snapshot);
    const recomputeAt = nextRecomputeAt(view, now);
    const [prev] = await tx.select().from(schema.customerSync).where(eq(schema.customerSync.accountId, accountId)).for("update");
    if (!prev) {
      await tx.insert(schema.customerSync).values({ accountId, snapshot, hash, status: "pendiente", attempts: 0, nextAttemptAt: now, recomputeAt, createdBy: "system", updatedBy: "system" });
      return true;
    }
    if (prev.hash === hash) {
      await tx.update(schema.customerSync).set({ recomputeAt, updatedAt: new Date() }).where(eq(schema.customerSync.accountId, accountId));
      return false;
    }
    await tx
      .update(schema.customerSync)
      .set({ snapshot, hash, status: "pendiente", attempts: 0, nextAttemptAt: now, lastError: null, lastHttpStatus: null, recomputeAt, updatedAt: new Date(), updatedBy: "system" })
      .where(eq(schema.customerSync.accountId, accountId));
    return true;
  }

  /**
   * Push loop pass (§7): claims up to 20 due rows (`FOR UPDATE SKIP LOCKED`, 2-min lease), then calls NetOps outside
   * any transaction. `hash = pushed_hash` → enviado without a call. A snapshot that changed during the call stays due.
   * Snapshots whose `recompute_at` already arrived are rebuilt at `now` first (the recompute pass), so a snapshot built
   * before an effective end (e.g. by a clientes event) is never pushed stale after that end.
   */
  async pushPass(now = new Date()): Promise<{ sent: number; failed: number; skipped: number }> {
    await this.recomputePass(now);
    const claimed = await this.db.transaction(async (tx) => {
      const rows = await tx
        .select()
        .from(schema.customerSync)
        .where(and(inArray(schema.customerSync.status, ["pendiente", "error"]), lte(schema.customerSync.nextAttemptAt, now)))
        .orderBy(asc(schema.customerSync.nextAttemptAt))
        .limit(PUSH_BATCH)
        .for("update", { skipLocked: true });
      if (rows.length > 0) {
        await tx
          .update(schema.customerSync)
          .set({ nextAttemptAt: new Date(now.getTime() + LEASE_MS) })
          .where(
            inArray(
              schema.customerSync.accountId,
              rows.map((r) => r.accountId),
            ),
          );
      }
      return rows;
    });
    let sent = 0;
    let failed = 0;
    let skipped = 0;
    for (const row of claimed) {
      const same = and(eq(schema.customerSync.accountId, row.accountId), eq(schema.customerSync.hash, row.hash));
      if (row.pushedHash === row.hash) {
        await this.db.update(schema.customerSync).set({ status: "enviado", nextAttemptAt: null, lastError: null, updatedAt: new Date() }).where(same);
        skipped++;
        continue;
      }
      const r = await this.client.putCustomer(row.snapshot, row.hash);
      const at = new Date();
      if (r.ok) {
        sent++;
        const done = await this.db
          .update(schema.customerSync)
          .set({ status: "enviado", pushedHash: row.hash, pushedAt: at, attempts: 0, nextAttemptAt: null, lastError: null, lastHttpStatus: r.status, updatedAt: at })
          .where(same)
          .returning({ accountId: schema.customerSync.accountId });
        if (done.length === 0) {
          // the snapshot changed while the call was in flight: remember what was pushed, keep the row due
          await this.db
            .update(schema.customerSync)
            .set({ pushedHash: row.hash, pushedAt: at, nextAttemptAt: at, updatedAt: at })
            .where(eq(schema.customerSync.accountId, row.accountId));
        }
        continue;
      }
      failed++;
      const kind = classifyHttp(r.status);
      const attempts = row.attempts + 1;
      const permanent = kind === "permanente";
      await this.db
        .update(schema.customerSync)
        .set({
          status: permanent ? "error" : "pendiente",
          attempts,
          nextAttemptAt: nextPushAttempt(attempts, at, permanent ? "permanente" : "transitorio"),
          lastError: r.error.slice(0, 500),
          lastHttpStatus: typeof r.status === "number" ? r.status : null,
          updatedAt: at,
        })
        .where(same);
      this.log.warn({ accountId: row.accountId, status: r.status, attempts }, "netops: envío del cliente falló");
    }
    return { sent, failed, skipped };
  }

  /** Recompute loop pass (§7, B2): snapshots whose `recompute_at` arrived are rebuilt at `now`. */
  async recomputePass(now = new Date()): Promise<{ recomputed: number; changed: number }> {
    return this.db.transaction(async (tx) => {
      const due = await tx
        .select({ accountId: schema.customerSync.accountId })
        .from(schema.customerSync)
        .where(and(isNotNull(schema.customerSync.recomputeAt), lte(schema.customerSync.recomputeAt, now)))
        .limit(RECOMPUTE_BATCH)
        .for("update", { skipLocked: true });
      let changed = 0;
      for (const d of due) if (await this.resnapshot(tx, d.accountId, now)) changed++;
      return { recomputed: due.length, changed };
    });
  }

  /** `POST /customers/:accountId/push`: the row is due now and is really sent (pushed hash forgotten). */
  async markDue(accountId: string, now = new Date()): Promise<{ status: CustomerSyncRow["status"] }> {
    const rows = await this.db
      .update(schema.customerSync)
      .set({ status: "pendiente", pushedHash: null, attempts: 0, nextAttemptAt: now, updatedAt: now })
      .where(eq(schema.customerSync.accountId, accountId))
      .returning({ status: schema.customerSync.status });
    if (rows.length === 0) throw new NotFoundException(problem("cliente_desconocido", "Ese cliente todavía no llegó a Integraciones"));
    return { status: "pendiente" };
  }

  /** `POST /admin/resync` (after a NetOps reset): every account is rebuilt and sent again. */
  async resyncAll(now = new Date()): Promise<{ accounts: number }> {
    const ids = (await this.db.select({ id: schema.accountRm.accountId, lastEventAt: schema.accountRm.lastEventAt }).from(schema.accountRm)).filter((r) => !isPendingAccount(r)).map((r) => r.id);
    for (const id of ids) {
      await this.db.transaction(async (tx) => {
        await this.resnapshot(tx, id, now);
        await tx
          .update(schema.customerSync)
          .set({ status: "pendiente", pushedHash: null, attempts: 0, nextAttemptAt: now, updatedAt: now })
          .where(eq(schema.customerSync.accountId, id));
      });
    }
    return { accounts: ids.length };
  }

  async list(q: { status?: CustomerSyncRow["status"] | undefined; limit: number }): Promise<CustomerSyncView[]> {
    const rows = await this.db
      .select({ sync: schema.customerSync, company: schema.accountRm.company })
      .from(schema.customerSync)
      .leftJoin(schema.accountRm, eq(schema.accountRm.accountId, schema.customerSync.accountId))
      .where(q.status ? eq(schema.customerSync.status, q.status) : undefined)
      .orderBy(sql`${schema.customerSync.updatedAt} desc`)
      .limit(q.limit);
    return rows.map(({ sync, company }) => ({
      accountId: sync.accountId,
      company: company ?? sync.snapshot.name,
      netopsStatus: sync.snapshot.status,
      status: sync.status,
      pushedAt: sync.pushedAt?.toISOString() ?? null,
      attempts: sync.attempts,
      nextAttemptAt: sync.nextAttemptAt?.toISOString() ?? null,
      lastError: sync.lastError,
    }));
  }

  async row(accountId: string): Promise<CustomerSyncRow | undefined> {
    const [r] = await this.db.select().from(schema.customerSync).where(eq(schema.customerSync.accountId, accountId));
    return r;
  }

  async counts(): Promise<{ total: number; pendiente: number; error: number }> {
    const rows = await this.db.select({ status: schema.customerSync.status, n: count() }).from(schema.customerSync).groupBy(schema.customerSync.status);
    const by = new Map(rows.map((r) => [r.status, Number(r.n)]));
    return { total: rows.reduce((s, r) => s + Number(r.n), 0), pendiente: by.get("pendiente") ?? 0, error: by.get("error") ?? 0 };
  }
}
