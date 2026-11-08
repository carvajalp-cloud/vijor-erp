import { Inject, Injectable, type OnModuleInit } from "@nestjs/common";
import { DB, ENV } from "@vijor/service-kit";
import { and, eq, inArray, like, or } from "drizzle-orm";

import * as schema from "../infrastructure/db/index.js";
import { isDevEnv } from "../infrastructure/env.js";

import type { RepDb, RepEnv, RepTx } from "./support.js";

export const SETTING_DEV_HOLDS = "dev_holds";
export const SETTING_LAST_SWEEP = "last_sweep_at";
export const SETTING_LAST_PURGE_DAY = "last_purge_day";

/** `settings.dev_holds` (D29): accounts and company prefixes the interval sweep never reports in real time. */
export interface DevHolds {
  accounts: string[];
  prefixes: string[];
}

/** First boot in dev/test: every TEST account of earlier phases is held (§19 M2). */
export const SEEDED_HOLDS: DevHolds = { accounts: [], prefixes: ["TEST "] };

@Injectable()
export class SettingsService implements OnModuleInit {
  constructor(
    @Inject(DB) private readonly db: RepDb,
    @Inject(ENV) private readonly env: RepEnv,
  ) {}

  async onModuleInit(): Promise<void> {
    if (!isDevEnv(this.env.ENV_NAME)) return;
    await this.db
      .insert(schema.settings)
      .values({ key: SETTING_DEV_HOLDS, value: SEEDED_HOLDS, tenantId: this.env.TENANT_ID })
      .onConflictDoNothing();
  }

  async get(db: RepDb | RepTx, key: string): Promise<unknown> {
    const [row] = await db.select().from(schema.settings).where(eq(schema.settings.key, key));
    return row?.value;
  }

  async set(db: RepDb | RepTx, key: string, value: unknown): Promise<void> {
    await db
      .insert(schema.settings)
      .values({ key, value, tenantId: this.env.TENANT_ID })
      .onConflictDoUpdate({ target: schema.settings.key, set: { value, updatedAt: new Date() } });
  }

  async holds(db: RepDb | RepTx): Promise<DevHolds> {
    const v = ((await this.get(db, SETTING_DEV_HOLDS)) ?? {}) as Partial<DevHolds>;
    return { accounts: [...(v.accounts ?? [])], prefixes: [...(v.prefixes ?? [])] };
  }

  /** `POST /dev/reports/hold` (`on`) / `release` (`!on`): exactly one of accountId / prefix (checked by the DTO). */
  async setHold(tx: RepTx, x: { on: boolean; accountId?: string | undefined; prefix?: string | undefined }): Promise<DevHolds> {
    const h = await this.holds(tx);
    const toggle = (list: string[], v: string | undefined) => {
      if (v === undefined) return list;
      const rest = list.filter((e) => e !== v);
      return x.on ? [...rest, v] : rest;
    };
    const next: DevHolds = { accounts: toggle(h.accounts, x.accountId?.toLowerCase()), prefixes: toggle(h.prefixes, x.prefix) };
    await this.set(tx, SETTING_DEV_HOLDS, next);
    return next;
  }

  /** Accounts the interval sweep skips: by id or by `account_rm.company` prefix (tenant only). */
  async heldAccountIds(db: RepDb | RepTx): Promise<string[]> {
    const h = await this.holds(db);
    const ids = new Set(h.accounts);
    if (h.prefixes.length > 0) {
      const rows = await db
        .select({ id: schema.accountRm.accountId })
        .from(schema.accountRm)
        .where(
          and(
            eq(schema.accountRm.tenantId, this.env.TENANT_ID),
            or(...h.prefixes.map((p) => like(schema.accountRm.company, `${p.replace(/[%_\\]/g, (c) => `\\${c}`)}%`))),
          ),
        );
      for (const r of rows) ids.add(r.id);
    }
    return [...ids];
  }

  async recordSweep(at: Date): Promise<void> {
    await this.set(this.db, SETTING_LAST_SWEEP, at.toISOString());
  }

  async lastSweepAt(): Promise<string | null> {
    const rows = await this.db.select().from(schema.settings).where(inArray(schema.settings.key, [SETTING_LAST_SWEEP]));
    return typeof rows[0]?.value === "string" ? rows[0].value : null;
  }
}
