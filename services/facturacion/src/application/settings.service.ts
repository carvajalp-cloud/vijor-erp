import { Inject, Injectable, type OnModuleInit } from "@nestjs/common";
import { DB } from "@vijor/service-kit";
import { eq, inArray, like, or } from "drizzle-orm";

import * as schema from "../infrastructure/db/index.js";

import type { EventMeta, FactDb, FactTx, Scope } from "./support.js";

export const SETTING_EVENTS_SINCE = "events_since";
export const SETTING_DEV_HOLDS = "dev_holds";
export const SETTING_LAST_SWEEP = "last_sweep_at";

export interface DevHolds {
  accountIds: string[];
  companyPrefixes: string[];
}

/**
 * `settings` (§4): the replay cutover (P19) written once at the first boot, the dev holds (§17 H1b) and the time
 * of the last sweep.
 */
@Injectable()
export class SettingsService implements OnModuleInit {
  private since: Date | undefined;

  constructor(@Inject(DB) private readonly db: FactDb) {}

  async onModuleInit(): Promise<void> {
    await this.db.transaction((tx) => this.ensureDefaults(tx));
  }

  /** P19: `events_since = now` at the first boot only. */
  async ensureDefaults(tx: FactTx, now = new Date()): Promise<void> {
    await tx.insert(schema.settings).values({ key: SETTING_EVENTS_SINCE, value: now.toISOString() }).onConflictDoNothing();
  }

  async eventsSince(tx: FactTx | FactDb): Promise<Date> {
    if (this.since) return this.since;
    const [row] = await tx.select().from(schema.settings).where(eq(schema.settings.key, SETTING_EVENTS_SINCE));
    const at = typeof row?.value === "string" ? new Date(row.value) : null;
    if (!at || Number.isNaN(at.getTime())) return new Date(0);
    this.since = at;
    return at;
  }

  /** Action events older than the cutover are acknowledged and ignored (P19). */
  async beforeCutover(tx: FactTx, meta: EventMeta): Promise<boolean> {
    return new Date(meta.occurredAt).getTime() < (await this.eventsSince(tx)).getTime();
  }

  async holds(tx: FactTx | FactDb): Promise<DevHolds> {
    const [row] = await tx.select().from(schema.settings).where(eq(schema.settings.key, SETTING_DEV_HOLDS));
    const v = (row?.value ?? {}) as Partial<DevHolds>;
    return { accountIds: [...(v.accountIds ?? [])], companyPrefixes: [...(v.companyPrefixes ?? [])] };
  }

  /** `POST /dev/billing/hold {on, accountId? | companyPrefix?}`. */
  async setHold(tx: FactTx, x: { on: boolean; accountId?: string | undefined; companyPrefix?: string | undefined }): Promise<DevHolds> {
    const h = await this.holds(tx);
    const toggle = (list: string[], v: string | undefined) => {
      if (v === undefined) return list;
      const rest = list.filter((e) => e !== v);
      return x.on ? [...rest, v] : rest;
    };
    const next: DevHolds = { accountIds: toggle(h.accountIds, x.accountId), companyPrefixes: toggle(h.companyPrefixes, x.companyPrefix) };
    await tx
      .insert(schema.settings)
      .values({ key: SETTING_DEV_HOLDS, value: next })
      .onConflictDoUpdate({ target: schema.settings.key, set: { value: next, updatedAt: new Date() } });
    return next;
  }

  /** Accounts the interval sweep and `/jobs/billing/run` must skip (by id or by `account_rm.company` prefix). */
  async heldAccountIds(db: FactDb | FactTx): Promise<string[]> {
    const h = await this.holds(db);
    const ids = new Set(h.accountIds);
    if (h.companyPrefixes.length > 0) {
      const rows = await db
        .select({ id: schema.accountRm.accountId })
        .from(schema.accountRm)
        .where(or(...h.companyPrefixes.map((p) => like(schema.accountRm.company, `${p.replace(/[%_\\]/g, (c) => `\\${c}`)}%`))));
      for (const r of rows) ids.add(r.id);
    }
    return [...ids];
  }

  async isHeld(db: FactDb | FactTx, accountId: string): Promise<boolean> {
    return (await this.heldAccountIds(db)).includes(accountId);
  }

  /** The scope of a non-dev run: everything but the holds. */
  async defaultScope(db: FactDb): Promise<Scope> {
    return { excluded: await this.heldAccountIds(db) };
  }

  async recordSweep(at: Date): Promise<void> {
    await this.db
      .insert(schema.settings)
      .values({ key: SETTING_LAST_SWEEP, value: at.toISOString() })
      .onConflictDoUpdate({ target: schema.settings.key, set: { value: at.toISOString(), updatedAt: new Date() } });
  }

  async lastSweepAt(): Promise<string | null> {
    const rows = await this.db.select().from(schema.settings).where(inArray(schema.settings.key, [SETTING_LAST_SWEEP]));
    return typeof rows[0]?.value === "string" ? rows[0].value : null;
  }
}
