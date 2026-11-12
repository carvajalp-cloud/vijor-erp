import { Inject, Injectable, type OnApplicationBootstrap, type OnModuleDestroy, type OnModuleInit, Optional } from "@nestjs/common";
import { DB, ENV, LOGGER, type Logger, MetricsRegistry } from "@vijor/service-kit";
import { count, eq, inArray } from "drizzle-orm";

import { ControlsService } from "../application/controls.service.js";
import { CustomerSyncService } from "../application/customer-sync.service.js";
import type { IntegracionesDb } from "../application/support.js";
import { WebhookService } from "../application/webhook.service.js";
import * as schema from "../infrastructure/db/index.js";
import type { IntegracionesEnv } from "../infrastructure/env.js";

export type LoopName = "push" | "deliveries" | "controls" | "recompute";

const DELIVERIES_MS = 60_000;
const KICK_DELAY_MS = 1_000;

/**
 * integraciones loops (CONTRACT §7): push, deliveries, controls (real mode only) and recompute — in-process timers,
 * no BullMQ and no Redis dependency (D17). One run at a time per loop; a failure is logged and the next tick tries
 * again (`safely` style). Timers are `unref()`'d, cleared on shutdown and never started when ENV_NAME=test (tests
 * call the passes directly). Also registers the integraciones gauges of `GET /metrics` (§11).
 */
@Injectable()
export class IntegracionesJobs implements OnModuleInit, OnApplicationBootstrap, OnModuleDestroy {
  private readonly timers: NodeJS.Timeout[] = [];
  private readonly running = new Set<LoopName>();
  private readonly lastSweepAt = new Map<LoopName, number>();
  private kickTimer: NodeJS.Timeout | undefined;
  private started = false;

  constructor(
    @Inject(DB) private readonly db: IntegracionesDb,
    @Inject(ENV) private readonly env: IntegracionesEnv,
    @Inject(LOGGER) private readonly log: Logger,
    @Inject(CustomerSyncService) private readonly customers: CustomerSyncService,
    @Inject(WebhookService) private readonly webhooks: WebhookService,
    @Inject(ControlsService) private readonly controls: ControlsService,
    @Optional() @Inject(MetricsRegistry) private readonly metrics?: MetricsRegistry,
  ) {}

  onModuleInit(): void {
    const m = this.metrics;
    if (!m) return;
    m.register({
      name: "vijor_integraciones_deliveries_pending",
      help: "NetOps webhook deliveries waiting for their account, site or ticket (status pendiente).",
      type: "gauge",
      collect: async () => {
        const [r] = await this.db.select({ n: count() }).from(schema.webhookDeliveries).where(eq(schema.webhookDeliveries.status, "pendiente"));
        return Number(r?.n ?? 0);
      },
    });
    m.register({
      name: "vijor_integraciones_customers_unsynced",
      help: "Customer snapshots not yet accepted by Vijor NetOps (pendiente or error).",
      type: "gauge",
      collect: async () => {
        const [r] = await this.db.select({ n: count() }).from(schema.customerSync).where(inArray(schema.customerSync.status, ["pendiente", "error"]));
        return Number(r?.n ?? 0);
      },
    });
    m.register({
      name: "vijor_integraciones_controls_age_seconds",
      help: "Age of the last controls report from Vijor NetOps (absent when none was ever received).",
      type: "gauge",
      collect: async () => {
        const row = await this.controls.row();
        return row ? [{ value: Math.max(0, Math.round((Date.now() - row.reportedAt.getTime()) / 1000)) }] : [];
      },
    });
    m.register({
      name: "vijor_integraciones_last_sweep_timestamp_seconds",
      help: "Unix time of the last completed pass of each integraciones loop.",
      type: "gauge",
      collect: () => [...this.lastSweepAt.entries()].map(([loop, at]) => ({ labels: { loop }, value: Math.floor(at / 1000) })),
    });
  }

  onApplicationBootstrap(): void {
    if (this.env.ENV_NAME === "test") return;
    this.started = true;
    this.every("push", this.env.NETOPS_PUSH_INTERVAL_SEC * 1000, () => this.customers.pushPass());
    this.every("deliveries", DELIVERIES_MS, () => this.webhooks.deliveriesPass());
    this.every("recompute", this.env.NETOPS_RECOMPUTE_INTERVAL_MIN * 60_000, () => this.customers.recomputePass());
    if (this.env.NETOPS_MODE === "real") {
      this.every("controls", this.env.NETOPS_CONTROLS_POLL_MIN * 60_000, () => this.controls.pollPass());
      this.runOnce("controls", () => this.controls.pollPass());
    }
    this.runOnce("recompute", () => this.customers.recomputePass());
    this.runOnce("push", () => this.customers.pushPass());
    this.log.info({ mode: this.env.NETOPS_MODE, pushEverySec: this.env.NETOPS_PUSH_INTERVAL_SEC }, "integraciones loops started");
  }

  onModuleDestroy(): void {
    for (const t of this.timers) clearInterval(t);
    this.timers.length = 0;
    if (this.kickTimer) clearTimeout(this.kickTimer);
    this.started = false;
  }

  /** After a consumer committed a snapshot change: a push pass soon instead of waiting for the next tick. */
  kick(): void {
    if (!this.started || this.kickTimer) return;
    this.kickTimer = setTimeout(() => {
      this.kickTimer = undefined;
      this.runOnce("push", () => this.customers.pushPass());
    }, KICK_DELAY_MS);
    this.kickTimer.unref();
  }

  private every(name: LoopName, ms: number, task: () => Promise<unknown>): void {
    const timer = setInterval(() => this.runOnce(name, task), ms);
    timer.unref();
    this.timers.push(timer);
  }

  private runOnce(name: LoopName, task: () => Promise<unknown>): void {
    if (this.running.has(name)) return;
    this.running.add(name);
    void task()
      .then(() => {
        this.lastSweepAt.set(name, Date.now());
      })
      .catch((err: unknown) => this.log.error({ err, loop: name }, "integraciones loop failed"))
      .finally(() => this.running.delete(name));
  }
}
