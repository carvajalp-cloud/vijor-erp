import { Inject, Injectable, type OnModuleInit } from "@nestjs/common";
import { IntegracionUsoMensual } from "@vijor/events";
import { EventBus } from "@vijor/service-kit";

import { AccountsService, type ClientesTx } from "../application/accounts.service.js";

import { eventMeta } from "./meta.js";

/**
 * Phase 8 (ADR-0016): integraciones.uso.mensual (Vijor NetOps' monthly usage) → the support contract's user count
 * (F12.3, REQ-14; counted = `devicesCounted`, CONTRACT §6.9). Durable `clientes-on-integraciones`: a first start
 * replays the (new) VIJOR_INTEGRACIONES stream, which the idempotent upsert of `applyUsage` absorbs.
 */
@Injectable()
export class IntegracionesConsumer implements OnModuleInit {
  constructor(
    @Inject(EventBus) private readonly bus: EventBus,
    @Inject(AccountsService) private readonly accounts: AccountsService,
  ) {}

  onModuleInit(): void {
    this.bus.subscribe(IntegracionUsoMensual, async (e, { tx, log }) => {
      const r = await this.accounts.applyUsage(tx as unknown as ClientesTx, e.payload, eventMeta(e));
      log.info(
        { accountId: e.payload.accountId, period: e.payload.period, devicesCounted: e.payload.devicesCounted, revision: e.payload.revision, ...r },
        "NetOps monthly usage → user count",
      );
    });
  }
}
