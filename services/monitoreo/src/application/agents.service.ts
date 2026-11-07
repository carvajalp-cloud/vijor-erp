import { ConflictException, Inject, Injectable, NotFoundException } from "@nestjs/common";
import { InventarioActualizado } from "@vijor/events";
import { type AuthUser, DB, OutboxWriter } from "@vijor/service-kit";
import { type SQL, and, asc, eq, inArray, isNotNull, isNull, notInArray } from "drizzle-orm";

import { equipmentType, inventoryHash } from "../domain/inventory.js";
import { type AgentRow, type AgentView, agentView } from "../http/views.js";
import * as schema from "../infrastructure/db/index.js";
import type { RmmAgentInfo } from "../infrastructure/rmm.client.js";

import { BackupsService } from "./backups.service.js";
import { ReadModelService } from "./read-model.service.js";
import { type MonitoreoDb, type MonitoreoTx, problem } from "./support.js";

type Reader = MonitoreoDb | MonitoreoTx;

/** One agent of a snapshot (simulator post or Tactical RMM sync). */
export interface SnapshotAgent {
  rmmAgentId: string;
  hostname: string;
  os?: string | undefined;
  monitoringType?: "server" | "workstation" | undefined;
  serial?: string | undefined;
  siteName?: string | undefined;
  clientRmmId?: string | undefined;
  lastSeenAt?: Date | undefined;
  countedForBilling?: boolean | undefined;
}

export interface AgentPatch {
  countedForBilling?: boolean | undefined;
  accountId?: string | null | undefined;
  retired?: boolean | undefined;
}

/** TRMM marks an agent offline after a few minutes without check-in; the event status is informative only. */
const ONLINE_WITHIN_MS = 15 * 60 * 1000;

const blank = (s: string | undefined): string | null => {
  const t = s?.trim();
  return t ? t : null;
};
const notNull = <T>(v: T | null): v is T => v !== null;

/**
 * Agents of the RMM (F8.3, N15): upsert by `rmm_agent_id`, `counted_for_billing = monitoringType !== "server"` on
 * insert (ERP override afterwards), and `monitoreo.inventario.actualizado.v1` only when an account's inventory hash
 * changes (REQ-12 "once per change").
 */
@Injectable()
export class AgentsService {
  constructor(
    @Inject(DB) private readonly db: MonitoreoDb,
    @Inject(OutboxWriter) private readonly outbox: OutboxWriter,
    @Inject(ReadModelService) private readonly readModel: ReadModelService,
    @Inject(BackupsService) private readonly backups: BackupsService,
  ) {}

  /**
   * Simulator snapshot of one account (`POST /dev/rmm/agents`): the posted agents are upserted (re-posting a
   * hostname updates the same agent, agents not posted stay), `last_seen_at = lastSeenAt ?? now`.
   */
  async applySnapshot(
    tx: MonitoreoTx,
    accountId: string,
    items: readonly SnapshotAgent[],
    source: "rmm" | "simulado",
    now = new Date(),
  ): Promise<AgentView[]> {
    const account = await this.readModel.account(tx, accountId);
    if (!account)
      throw new ConflictException(problem("account_not_synced", "La cuenta aún no llegó al monitoreo"));
    const previous = await this.byRmmIds(
      tx,
      items.map((i) => i.rmmAgentId),
    );
    const rows: AgentRow[] = [];
    for (const item of items) rows.push(await this.upsert(tx, item, accountId, source === "simulado", now));
    const touched = new Set<string>([accountId, ...previous.map((p) => p.accountId).filter(notNull)]);
    for (const id of touched) await this.refreshInventory(tx, id, source, now);
    const unique = [...new Map(rows.map((r) => [r.id, r])).values()];
    return unique.map((r) => agentView(r, account.company));
  }

  /**
   * Real-mode sync (`rmm-sync`): every agent Tactical RMM lists, with the F9.4 account chain and the backup custom
   * fields. An agent TRMM no longer lists while it still lists other agents of the same TRMM client was uninstalled
   * and is retired; agents of clients absent from the answer (API-key scope, empty answer) are never touched. An
   * agent that reappears is active again.
   */
  async syncFromRmm(
    tx: MonitoreoTx,
    infos: readonly RmmAgentInfo[],
    now = new Date(),
  ): Promise<{ agents: number; accounts: number }> {
    const previous = new Map(
      (
        await this.byRmmIds(
          tx,
          infos.map((i) => i.rmmAgentId),
        )
      ).map((a) => [a.rmmAgentId, a]),
    );
    const touched = new Set<string>();
    for (const info of infos) {
      const prev = previous.get(info.rmmAgentId);
      const accountId = await this.readModel.resolveAccount(tx, {
        accountId: info.accountId ?? null,
        agentAccountId: prev?.accountId ?? null,
        clientId: info.clientId ?? null,
      });
      const row = await this.upsert(
        tx,
        {
          rmmAgentId: info.rmmAgentId,
          hostname: info.hostname,
          os: info.os,
          monitoringType: info.monitoringType,
          serial: info.serial,
          siteName: info.siteName,
          clientRmmId: info.clientId,
          lastSeenAt: info.lastSeenAt,
        },
        accountId,
        false,
        now,
      );
      if (prev?.accountId) touched.add(prev.accountId);
      if (accountId) touched.add(accountId);
      if (info.backup) await this.backups.upsertStatus(tx, row, info.backup, false, now);
    }
    const clients = [...new Set(infos.map((i) => i.clientId).filter((c): c is string => c !== undefined))];
    if (clients.length > 0) {
      const gone = await tx
        .update(schema.agents)
        .set({ retiredAt: now, updatedAt: now, updatedBy: "rmm" })
        .where(
          and(
            eq(schema.agents.simulated, false),
            isNull(schema.agents.retiredAt),
            inArray(schema.agents.clientRmmId, clients),
            notInArray(
              schema.agents.rmmAgentId,
              infos.map((i) => i.rmmAgentId),
            ),
          ),
        )
        .returning({ accountId: schema.agents.accountId });
      for (const g of gone) if (g.accountId) touched.add(g.accountId);
    }
    for (const id of touched) await this.refreshInventory(tx, id, "rmm", now);
    return { agents: infos.length, accounts: touched.size };
  }

  /**
   * Recomputes the account's inventory hash; when it changed, stores it and emits `inventario.actualizado` with every
   * agent of the account (retired ones as `retirado`), so mesa can tell what disappeared.
   */
  async refreshInventory(
    tx: MonitoreoTx,
    accountId: string,
    source: "rmm" | "simulado",
    now = new Date(),
  ): Promise<boolean> {
    const [account] = await tx
      .select()
      .from(schema.accountRm)
      .where(eq(schema.accountRm.accountId, accountId))
      .for("update");
    if (!account) return false;
    const rows = await tx
      .select()
      .from(schema.agents)
      .where(eq(schema.agents.accountId, accountId))
      .orderBy(asc(schema.agents.rmmAgentId));
    const hash = inventoryHash(
      rows.map((r) => ({
        rmmAgentId: r.rmmAgentId,
        hostname: r.hostname,
        os: r.os,
        serial: r.serial,
        monitoringType: r.monitoringType,
        retired: r.retiredAt !== null,
      })),
    );
    if (hash === account.inventoryHash) return false;
    await tx
      .update(schema.accountRm)
      .set({ inventoryHash: hash, updatedAt: now })
      .where(eq(schema.accountRm.accountId, accountId));
    await this.outbox.enqueue(tx, InventarioActualizado, {
      accountId,
      syncedAt: now.toISOString(),
      source,
      equipment: rows.map((r) => {
        const type = equipmentType(r.monitoringType);
        const online = r.lastSeenAt !== null && now.getTime() - r.lastSeenAt.getTime() <= ONLINE_WITHIN_MS;
        return {
          agentId: r.id,
          rmmAgentId: r.rmmAgentId,
          hostname: r.hostname.slice(0, 120),
          ...(r.os ? { os: r.os.slice(0, 200) } : {}),
          ...(type ? { type } : {}),
          ...(r.serial ? { serial: r.serial.slice(0, 120) } : {}),
          status:
            r.retiredAt !== null
              ? ("retirado" as const)
              : online
                ? ("online" as const)
                : ("offline" as const),
          ...(r.lastSeenAt ? { lastSeenAt: r.lastSeenAt.toISOString() } : {}),
        };
      }),
    });
    return true;
  }

  /** `PATCH /agents/:id` (ERP): billing override, account mapping, retirement. */
  async patch(
    tx: MonitoreoTx,
    id: string,
    body: AgentPatch,
    user: AuthUser | undefined,
    now = new Date(),
  ): Promise<AgentView> {
    const [row] = await tx.select().from(schema.agents).where(eq(schema.agents.id, id)).for("update");
    if (!row) throw new NotFoundException("Equipo no encontrado");
    if (body.accountId && !(await this.readModel.account(tx, body.accountId))) {
      throw new ConflictException(
        problem("account_not_synced", "La cuenta aún no llegó al monitoreo", "accountId"),
      );
    }
    const retiredAt =
      body.retired === undefined ? row.retiredAt : body.retired ? (row.retiredAt ?? now) : null;
    const [updated] = await tx
      .update(schema.agents)
      .set({
        ...(body.countedForBilling !== undefined ? { countedForBilling: body.countedForBilling } : {}),
        ...(body.accountId !== undefined ? { accountId: body.accountId } : {}),
        retiredAt,
        updatedAt: now,
        updatedBy: user?.sub ?? "system",
      })
      .where(eq(schema.agents.id, id))
      .returning();
    const agent = updated ?? row;
    if (body.accountId !== undefined) {
      await tx
        .update(schema.backupStatus)
        .set({ accountId: agent.accountId, updatedAt: now })
        .where(eq(schema.backupStatus.agentId, id));
    }
    const source = row.simulated ? "simulado" : "rmm";
    for (const accountId of new Set([row.accountId, agent.accountId].filter(notNull))) {
      await this.refreshInventory(tx, accountId, source, now);
    }
    const [view] = await this.views(tx, [agent]);
    return view!;
  }

  async list(q: {
    accountId?: string | undefined;
    unmapped?: boolean | undefined;
    limit: number;
  }): Promise<AgentView[]> {
    const where: SQL[] = [];
    if (q.accountId) where.push(eq(schema.agents.accountId, q.accountId));
    if (q.unmapped === true) where.push(isNull(schema.agents.accountId));
    if (q.unmapped === false) where.push(isNotNull(schema.agents.accountId));
    const rows = await this.db
      .select({ agent: schema.agents, company: schema.accountRm.company })
      .from(schema.agents)
      .leftJoin(schema.accountRm, eq(schema.accountRm.accountId, schema.agents.accountId))
      .where(and(...where))
      .orderBy(asc(schema.agents.hostname), asc(schema.agents.rmmAgentId))
      .limit(q.limit);
    return rows.map((r) => agentView(r.agent, r.company ?? null));
  }

  async byId(r: Reader, id: string): Promise<AgentRow | undefined> {
    const [a] = await r.select().from(schema.agents).where(eq(schema.agents.id, id));
    return a;
  }

  async byRmmId(r: Reader, rmmAgentId: string): Promise<AgentRow | undefined> {
    const [a] = await r.select().from(schema.agents).where(eq(schema.agents.rmmAgentId, rmmAgentId));
    return a;
  }

  /** The agent named by the simulator body: our uuid or the RMM id. */
  find(
    r: Reader,
    ref: { agentId?: string | undefined; rmmAgentId?: string | undefined },
  ): Promise<AgentRow | undefined> {
    if (ref.agentId) return this.byId(r, ref.agentId);
    if (ref.rmmAgentId) return this.byRmmId(r, ref.rmmAgentId);
    return Promise.resolve(undefined);
  }

  async views(r: Reader, rows: readonly AgentRow[]): Promise<AgentView[]> {
    const ids = [...new Set(rows.map((a) => a.accountId).filter(notNull))];
    const companies = new Map(
      ids.length === 0
        ? []
        : (
            await r
              .select({ accountId: schema.accountRm.accountId, company: schema.accountRm.company })
              .from(schema.accountRm)
              .where(inArray(schema.accountRm.accountId, ids))
          ).map((a) => [a.accountId, a.company]),
    );
    return rows.map((a) => agentView(a, a.accountId ? (companies.get(a.accountId) ?? null) : null));
  }

  private async byRmmIds(tx: MonitoreoTx, rmmAgentIds: readonly string[]): Promise<AgentRow[]> {
    const ids = [...new Set(rmmAgentIds)];
    if (ids.length === 0) return [];
    const rows = await tx
      .select()
      .from(schema.agents)
      .where(inArray(schema.agents.rmmAgentId, ids))
      .for("update");
    return rows;
  }

  private async upsert(
    tx: MonitoreoTx,
    item: SnapshotAgent,
    accountId: string | null,
    simulated: boolean,
    now: Date,
  ): Promise<AgentRow> {
    const by = simulated ? "simulador" : "rmm";
    const lastSeenAt = item.lastSeenAt ?? (simulated ? now : undefined);
    const values = {
      accountId,
      hostname: item.hostname.trim().slice(0, 120) || item.rmmAgentId,
      os: blank(item.os),
      monitoringType: item.monitoringType ?? null,
      serial: blank(item.serial),
      siteName: blank(item.siteName),
      clientRmmId: blank(item.clientRmmId),
      // present in the snapshot = not retired (CONTRACT F8.3; see syncFromRmm)
      retiredAt: null,
      updatedAt: now,
      updatedBy: by,
    };
    const [row] = await tx
      .insert(schema.agents)
      .values({
        rmmAgentId: item.rmmAgentId,
        ...values,
        lastSeenAt: lastSeenAt ?? null,
        countedForBilling: item.countedForBilling ?? item.monitoringType !== "server",
        simulated,
        createdAt: now,
        createdBy: by,
      })
      .onConflictDoUpdate({
        target: schema.agents.rmmAgentId,
        set: {
          ...values,
          ...(lastSeenAt ? { lastSeenAt } : {}),
          ...(item.countedForBilling !== undefined ? { countedForBilling: item.countedForBilling } : {}),
        },
      })
      .returning();
    return row!;
  }
}
