import { Inject, Injectable, type OnModuleInit } from "@nestjs/common";
import { ContratoFirmado } from "@vijor/events";
import { EventBus, JobsService } from "@vijor/service-kit";

import { AccountsService, type ClientesTx } from "../application/accounts.service.js";

import { eventMeta } from "./meta.js";

/** ventas.contrato.firmado → onboarding (brief §5: "alta automática del cliente al firmar"). Also wires the daily lifecycle job. */
@Injectable()
export class VentasConsumer implements OnModuleInit {
  constructor(
    @Inject(EventBus) private readonly bus: EventBus,
    @Inject(AccountsService) private readonly accounts: AccountsService,
    @Inject(JobsService) private readonly jobs: JobsService,
  ) {}

  async onModuleInit() {
    this.bus.subscribe(ContratoFirmado, async (e, { tx, log }) => {
      const r = await this.accounts.onboard(tx as unknown as ClientesTx, e.payload, eventMeta(e));
      log.info({ accountId: r.accountId, created: r.created }, "contract signed → account");
    });
    this.jobs.define("contracts-daily", async () => {
      await this.accounts.dailyLifecycle();
    });
    await this.jobs.every("contracts-daily", "15 11 * * *"); // 06:15 Panamá
  }
}
