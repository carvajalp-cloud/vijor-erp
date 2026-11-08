import { Inject, Injectable, type OnModuleDestroy, type OnModuleInit } from "@nestjs/common";
import { ENV, LOGGER, type Logger } from "@vijor/service-kit";

import { M365Service } from "./m365.service.js";

export interface M365SweepEnv {
  M365_SWEEP_MS: number;
  M365_SYNC_MS: number;
}

/**
 * In-process Microsoft 365 loop (CONTRACT §10; correctness never depends on Redis): every `M365_SWEEP_MS` it recovers
 * pending changes whose lease expired (F4.3.5) and reconciles the tenants not synced for `M365_SYNC_MS` (F4.6).
 * Nothing runs while Graph is unavailable in this environment.
 */
@Injectable()
export class M365Sweep implements OnModuleInit, OnModuleDestroy {
  private timer: NodeJS.Timeout | undefined;
  private running = false;

  constructor(
    @Inject(M365Service) private readonly m365: M365Service,
    @Inject(ENV) private readonly env: M365SweepEnv,
    @Inject(LOGGER) private readonly log: Logger,
  ) {}

  onModuleInit(): void {
    this.timer = setInterval(() => void this.tick(), this.env.M365_SWEEP_MS);
    this.timer.unref();
  }

  onModuleDestroy(): void {
    if (this.timer) clearInterval(this.timer);
  }

  /** One pass (also called by tests); overlapping passes are skipped. */
  async tick(now = new Date()): Promise<{ recovered: number; synced: number }> {
    if (this.running || this.m365.graphMode === "no_disponible") return { recovered: 0, synced: 0 };
    this.running = true;
    let recovered = 0;
    let synced = 0;
    try {
      recovered = await this.m365.recoverPending(now);
      for (const accountId of await this.m365.tenantsDue(this.env.M365_SYNC_MS, now)) {
        if (await this.m365.sync(accountId, now)) synced += 1;
      }
    } catch (err) {
      this.log.warn({ err }, "m365 sweep pass failed");
    } finally {
      this.running = false;
    }
    return { recovered, synced };
  }
}
