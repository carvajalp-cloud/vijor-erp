import { Inject, Injectable, type OnModuleInit } from "@nestjs/common";
import { DB, type Database, MetricsRegistry } from "@vijor/service-kit";
import { sql } from "drizzle-orm";

import type * as schema from "./db/index.js";

export const MESSAGES_FAILED_24H_METRIC = "vijor_messages_failed_24h";
export const MESSAGES_QUEUED_OLDEST_AGE_METRIC = "vijor_messages_queued_oldest_age_seconds";

const CHANNELS = ["whatsapp", "email"] as const;

/**
 * Phase 7 (CONTRACT §10.1, critique M14): message gauges of notificaciones, cheap queries on `messages_status_idx`
 * (status, at). `vijor_messages_failed_24h{channel}` = outbound rows that ended `failed` in the last 24 h (both channels
 * always present); `vijor_messages_queued_oldest_age_seconds` = age of the oldest outbound row still `queued` (0 when none).
 * The counter `vijor_ops_alerts_received_total` is registered by `OpsAlertsService`.
 */
@Injectable()
export class NotifMetrics implements OnModuleInit {
  constructor(
    @Inject(MetricsRegistry) private readonly registry: MetricsRegistry,
    @Inject(DB) private readonly db: Database<typeof schema>,
  ) {}

  onModuleInit(): void {
    if (!this.registry.has(MESSAGES_FAILED_24H_METRIC)) {
      this.registry.register({
        name: MESSAGES_FAILED_24H_METRIC,
        help: "Outbound messages that failed in the last 24 hours, by channel.",
        type: "gauge",
        collect: () => this.failed24h(),
      });
    }
    if (!this.registry.has(MESSAGES_QUEUED_OLDEST_AGE_METRIC)) {
      this.registry.register({
        name: MESSAGES_QUEUED_OLDEST_AGE_METRIC,
        help: "Age in seconds of the oldest outbound message still queued (0 when none).",
        type: "gauge",
        collect: () => this.queuedOldestAge(),
      });
    }
  }

  async failed24h(): Promise<{ labels: Record<string, string>; value: number }[]> {
    const res = (await this.db.execute(
      sql`select channel, count(*)::int as v from messages where status = 'failed' and direction = 'out' and at > now() - interval '24 hours' group by channel`,
    )) as unknown as { rows: { channel: string; v: unknown }[] };
    const by = new Map(res.rows.map((r) => [r.channel, Number(r.v)]));
    return CHANNELS.map((channel) => ({ labels: { channel }, value: Number.isFinite(by.get(channel)) ? (by.get(channel) as number) : 0 }));
  }

  async queuedOldestAge(): Promise<number> {
    const res = (await this.db.execute(
      sql`select coalesce(extract(epoch from (now() - min(at))), 0)::float8 as v from messages where status = 'queued' and direction = 'out'`,
    )) as unknown as { rows: { v: unknown }[] };
    const v = Number(res.rows[0]?.v ?? 0);
    return Number.isFinite(v) ? Math.max(0, v) : 0;
  }
}
