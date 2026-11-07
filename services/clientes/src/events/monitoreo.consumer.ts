import { Inject, Injectable, type OnModuleInit } from "@nestjs/common";
import { ConteoEquiposMensual } from "@vijor/events";
import { EventBus } from "@vijor/service-kit";

import { AccountsService, type ClientesTx } from "../application/accounts.service.js";

import { eventMeta } from "./meta.js";

/**
 * monitoreo.conteo_equipos.mensual → the support contract's user count (F12.3, REQ-14). Durable
 * `clientes-on-monitoreo`: a first start replays up to 30 days of VIJOR_MONITOREO, which the idempotent
 * upsert of `applyDeviceCount` absorbs.
 */
@Injectable()
export class MonitoreoConsumer implements OnModuleInit {
  constructor(
    @Inject(EventBus) private readonly bus: EventBus,
    @Inject(AccountsService) private readonly accounts: AccountsService,
  ) {}

  onModuleInit(): void {
    this.bus.subscribe(ConteoEquiposMensual, async (e, { tx, log }) => {
      const r = await this.accounts.applyDeviceCount(tx as unknown as ClientesTx, e.payload, eventMeta(e));
      log.info({ accountId: e.payload.accountId, period: e.payload.period, count: e.payload.count, ...r }, "device count → user count");
    });
  }
}
