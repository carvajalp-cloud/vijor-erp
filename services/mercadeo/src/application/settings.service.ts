import { Inject, Injectable, type OnModuleInit } from "@nestjs/common";
import { DB, ENV } from "@vijor/service-kit";
import { eq } from "drizzle-orm";

import * as schema from "../infrastructure/db/index.js";

import type { MerDb, MerEnv, MerTx } from "./support.js";

export const SETTING_EVENTS_SINCE = "events_since";
export const SETTING_LAST_SWEEP = "last_sweep_at";

/**
 * `settings` (CONTRACT §7.2, D20): `events_since` is written once, at the first boot; triggers (enrolments) only for
 * events with `occurredAt ≥ events_since`, read models always apply.
 */
@Injectable()
export class SettingsService implements OnModuleInit {
  private since: Date | undefined;

  constructor(
    @Inject(DB) private readonly db: MerDb,
    @Inject(ENV) private readonly env: MerEnv,
  ) {}

  async onModuleInit(): Promise<void> {
    await this.db
      .insert(schema.settings)
      .values({ key: SETTING_EVENTS_SINCE, value: new Date().toISOString(), tenantId: this.env.TENANT_ID })
      .onConflictDoNothing();
    this.since = undefined;
    await this.eventsSince();
  }

  async get(db: MerDb | MerTx, key: string): Promise<unknown> {
    const [row] = await db.select().from(schema.settings).where(eq(schema.settings.key, key));
    return row?.value;
  }

  async set(db: MerDb | MerTx, key: string, value: unknown): Promise<void> {
    await db
      .insert(schema.settings)
      .values({ key, value, tenantId: this.env.TENANT_ID })
      .onConflictDoUpdate({ target: schema.settings.key, set: { value, updatedAt: new Date() } });
  }

  /** The enrolment cutover (cached after the first read; never changes once written). */
  async eventsSince(): Promise<Date> {
    if (this.since) return this.since;
    const v = await this.get(this.db, SETTING_EVENTS_SINCE);
    this.since = typeof v === "string" ? new Date(v) : new Date();
    return this.since;
  }

  /** True when an event may start an enrolment (D20). */
  async afterCutover(occurredAt: string): Promise<boolean> {
    return new Date(occurredAt).getTime() >= (await this.eventsSince()).getTime();
  }

  async recordSweep(at: Date): Promise<void> {
    await this.set(this.db, SETTING_LAST_SWEEP, at.toISOString());
  }
}
