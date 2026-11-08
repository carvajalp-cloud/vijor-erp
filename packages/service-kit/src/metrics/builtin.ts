import { type IntervalHistogram, monitorEventLoopDelay } from "node:perf_hooks";
import v8 from "node:v8";

import { Inject, Injectable, type OnModuleInit } from "@nestjs/common";
import { type SQL, sql } from "drizzle-orm";
import type { NatsConnection } from "nats";

import { type Database, pingDatabase } from "../db/database.js";
import type { BaseEnv } from "../env.js";
import { DB, ENV, NATS } from "../tokens.js";

import { MetricsRegistry } from "./metrics.js";

/** Stuck = still pending after this many relay attempts (CONTRACT §4.4). */
export const OUTBOX_STUCK_ATTEMPTS = 5;

let loopDelay: IntervalHistogram | undefined;
/** `monitorEventLoopDelay` is enabled once per process, the first time built-ins are registered. */
function eventLoopHistogram(): IntervalHistogram {
  if (!loopDelay) {
    loopDelay = monitorEventLoopDelay({ resolution: 20 });
    loopDelay.enable();
  }
  return loopDelay;
}

/** One numeric column `v` from a single-row query (count, age). */
async function scalar(db: Pick<Database, "execute">, query: SQL): Promise<number> {
  const res = (await db.execute(query)) as unknown as { rows: { v: unknown }[] };
  const v = Number(res.rows[0]?.v ?? 0);
  return Number.isFinite(v) ? v : 0;
}

export interface BuiltinMetricsDeps {
  env: Pick<BaseEnv, "SERVICE_NAME" | "ENV_NAME">;
  db: Pick<Database, "execute">;
  nats: Pick<NatsConnection, "isClosed">;
  /** Image revision; defaults to `VIJOR_VERSION`, then `GIT_SHA`, then "dev". */
  version?: string | undefined;
}

/** Registers the kit built-ins of CONTRACT §4.4 on the service's own database (outbox/inbox SQL) and process. */
export function registerBuiltinMetrics(registry: MetricsRegistry, deps: BuiltinMetricsDeps): void {
  const { env, db, nats } = deps;
  const version = deps.version ?? process.env["VIJOR_VERSION"] ?? process.env["GIT_SHA"] ?? "dev";
  const histogram = eventLoopHistogram();

  registry.register({
    name: "vijor_service_info",
    help: "Service identity (always 1).",
    type: "gauge",
    collect: () => [{ labels: { service: env.SERVICE_NAME, env: env.ENV_NAME, version }, value: 1 }],
  });
  registry.register({
    name: "vijor_db_up",
    help: "1 when the service database answers (same check as /health/ready).",
    type: "gauge",
    collect: async () => ((await pingDatabase(db as Database)) ? 1 : 0),
  });
  registry.register({
    name: "vijor_nats_up",
    help: "1 when the NATS connection is open (same check as /health/ready).",
    type: "gauge",
    collect: () => (nats.isClosed() ? 0 : 1),
  });
  registry.register({
    name: "vijor_outbox_pending",
    help: "Outbox rows not yet published.",
    type: "gauge",
    collect: () => scalar(db, sql`select count(*)::int as v from outbox where published_at is null`),
  });
  registry.register({
    name: "vijor_outbox_oldest_pending_age_seconds",
    help: "Age in seconds of the oldest unpublished outbox row (0 when none).",
    type: "gauge",
    collect: () =>
      scalar(db, sql`select coalesce(extract(epoch from (now() - min(occurred_at))), 0)::float8 as v from outbox where published_at is null`),
  });
  registry.register({
    name: "vijor_outbox_stuck",
    help: `Unpublished outbox rows with ${OUTBOX_STUCK_ATTEMPTS} or more relay attempts.`,
    type: "gauge",
    collect: () =>
      scalar(db, sql`select count(*)::int as v from outbox where published_at is null and attempts >= ${OUTBOX_STUCK_ATTEMPTS}`),
  });
  registry.register({
    name: "vijor_webhook_inbox_unprocessed",
    help: "Webhook rows unprocessed for more than 5 minutes (received in the last 7 days).",
    type: "gauge",
    collect: () =>
      scalar(
        db,
        sql`select count(*)::int as v from webhook_inbox where processed_at is null and received_at < now() - interval '5 minutes' and received_at > now() - interval '7 days'`,
      ),
  });
  registry.register({
    name: "vijor_process_resident_memory_bytes",
    help: "Resident set size of the process in bytes.",
    type: "gauge",
    collect: () => process.memoryUsage().rss,
  });
  registry.register({
    name: "vijor_nodejs_heap_used_bytes",
    help: "V8 heap used in bytes.",
    type: "gauge",
    collect: () => process.memoryUsage().heapUsed,
  });
  registry.register({
    name: "vijor_nodejs_heap_limit_bytes",
    help: "V8 heap size limit in bytes.",
    type: "gauge",
    collect: () => v8.getHeapStatistics().heap_size_limit,
  });
  registry.register({
    name: "vijor_nodejs_eventloop_lag_p99_seconds",
    help: "p99 of the event loop delay since the previous scrape, in seconds.",
    type: "gauge",
    collect: () => {
      const p99 = histogram.percentile(99) / 1e9;
      histogram.reset();
      return Number.isFinite(p99) ? p99 : 0;
    },
  });
  registry.register({
    name: "vijor_process_start_time_seconds",
    help: "Start time of the process since the Unix epoch in seconds.",
    type: "gauge",
    collect: () => Math.round(Date.now() / 1000 - process.uptime()),
  });
  registry.register({
    name: "vijor_process_cpu_seconds_total",
    help: "User and system CPU time spent by the process in seconds.",
    type: "counter",
    collect: () => {
      const { user, system } = process.cpuUsage();
      return (user + system) / 1e6;
    },
  });
}

/** Registers the built-ins when the service starts (only with METRICS_ENABLED). */
@Injectable()
export class BuiltinMetrics implements OnModuleInit {
  constructor(
    @Inject(MetricsRegistry) private readonly registry: MetricsRegistry,
    @Inject(DB) private readonly db: Database,
    @Inject(NATS) private readonly nats: NatsConnection,
    @Inject(ENV) private readonly env: BaseEnv,
  ) {}

  onModuleInit(): void {
    if (!this.env.METRICS_ENABLED) return;
    if (this.registry.has("vijor_service_info")) return;
    registerBuiltinMetrics(this.registry, { env: this.env, db: this.db, nats: this.nats });
  }
}
