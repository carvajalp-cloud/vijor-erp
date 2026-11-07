import { Inject, Injectable, type OnModuleInit } from "@nestjs/common";
import { CuentaReactivada, CuentaSuspendida } from "@vijor/events";
import { EventBus } from "@vijor/service-kit";

import { AccountsService, type ClientesTx } from "../application/accounts.service.js";

import { eventMeta } from "./meta.js";

/**
 * facturacion.cuenta.suspendida / reactivada → the account status (P16, CONTRACT §7.2.4). Durable
 * `clientes-on-facturacion`: a first start replays the stream, which `applyBillingStatus` absorbs (the same status is
 * a no-op, a `cancelado` account never changes).
 */
@Injectable()
export class FacturacionConsumer implements OnModuleInit {
  constructor(
    @Inject(EventBus) private readonly bus: EventBus,
    @Inject(AccountsService) private readonly accounts: AccountsService,
  ) {}

  onModuleInit(): void {
    this.bus.subscribe(CuentaSuspendida, async (e, { tx, log }) => {
      const r = await this.accounts.applyBillingStatus(tx as unknown as ClientesTx, e.payload.accountId, "suspendido", eventMeta(e));
      log.info({ accountId: e.payload.accountId, suspensionId: e.payload.suspensionId, ...r }, "billing suspension → account status");
    });
    this.bus.subscribe(CuentaReactivada, async (e, { tx, log }) => {
      const r = await this.accounts.applyBillingStatus(tx as unknown as ClientesTx, e.payload.accountId, "activo", eventMeta(e));
      log.info({ accountId: e.payload.accountId, suspensionId: e.payload.suspensionId, ...r }, "billing reactivation → account status");
    });
  }
}
