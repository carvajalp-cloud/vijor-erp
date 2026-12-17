import { Inject, Injectable, type OnModuleDestroy, type OnModuleInit } from "@nestjs/common";
import { ContratoFirmado } from "@vijor/events";
import { ENV, EventBus, JobsService, LOGGER, type Logger } from "@vijor/service-kit";

import { AccountsService, type ClientesTx } from "../application/accounts.service.js";

import { eventMeta } from "./meta.js";

/** ventas.contrato.firmado → onboarding (brief §5: "alta automática del cliente al firmar"). Also wires the daily lifecycle job. */
@Injectable()
export class VentasConsumer implements OnModuleInit, OnModuleDestroy {
  private timer: ReturnType<typeof setInterval> | undefined;
  private lastDay: string | undefined;

  constructor(
    @Inject(EventBus) private readonly bus: EventBus,
    @Inject(AccountsService) private readonly accounts: AccountsService,
    @Inject(JobsService) private readonly jobs: JobsService,
    @Inject(ENV) private readonly env: { ENV_NAME: string },
    @Inject(LOGGER) private readonly log: Logger,
  ) {}

  /**
   * Plan A (Pablo 16-12): the contract lifecycle no longer depends only on Redis. Every hour, once per Panamá day
   * from 06:00, it runs in-process (idempotent, so the Redis job running too is harmless).
   */
  async runDailyIfDue(now = new Date()): Promise<boolean> {
    const panama = new Date(now.getTime() - 5 * 3600_000);
    const day = panama.toISOString().slice(0, 10);
    if (panama.getUTCHours() < 6 || this.lastDay === day) return false;
    this.lastDay = day;
    try {
      await this.accounts.dailyLifecycle();
      this.log.info({ day }, "contract lifecycle ran (in-process)");
    } catch (err) {
      this.lastDay = undefined;
      this.log.error({ err }, "contract lifecycle failed");
    }
    return true;
  }

  onModuleDestroy() {
    if (this.timer) clearInterval(this.timer);
  }

  async onModuleInit() {
    this.bus.subscribe(ContratoFirmado, async (e, { tx, log }) => {
      const r = await this.accounts.onboard(tx as unknown as ClientesTx, e.payload, eventMeta(e));
      log.info({ accountId: r.accountId, created: r.created }, "contract signed → account");
    });
    this.jobs.define("contracts-daily", async () => {
      await this.accounts.dailyLifecycle();
    });
    await this.jobs.every("contracts-daily", "15 11 * * *"); // 06:15 Panamá
    if (this.env.ENV_NAME !== "test") {
      this.timer = setInterval(() => void this.runDailyIfDue(), 3600_000);
      this.timer.unref();
      setTimeout(() => void this.runDailyIfDue(), 60_000).unref();
    }
  }
}
