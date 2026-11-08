import { Inject, Injectable, type OnModuleInit } from "@nestjs/common";
import { CuentaActualizada, CuentaCreada } from "@vijor/events";
import { EventBus } from "@vijor/service-kit";

import { CustomersService } from "../application/customers.service.js";

import { ctxOf } from "./meta.js";

/**
 * clientes → contabilidad (durable `contabilidad-on-clientes`, D1): company, RUC and DV only. Contacts are never read
 * (`cuenta.creada` may carry temporary passwords): `CustomersService.upsert` picks the account-level fields first.
 *
 * Boot order (F1 step 5): the kit's `EventBus.start()` subscribes every registered durable at once after `listen`, and
 * `subscribe()` after `start()` throws, so the facturacion durable cannot be deferred until the clientes lag is 0
 * (reported as a deviation). Correctness does not depend on it: the name comes from the money event and RUC/DV unknown
 * at posting are resolved at export (`third_party_pending`).
 */
@Injectable()
export class ClientesConsumer implements OnModuleInit {
  constructor(
    @Inject(EventBus) private readonly bus: EventBus,
    @Inject(CustomersService) private readonly customers: CustomersService,
  ) {}

  onModuleInit(): void {
    this.bus.subscribe(CuentaCreada, async (e, c) => {
      const { tx, meta } = ctxOf(e, c);
      await this.customers.upsert(tx, e.payload, meta);
    });
    this.bus.subscribe(CuentaActualizada, async (e, c) => {
      const { tx, meta } = ctxOf(e, c);
      await this.customers.upsert(tx, e.payload, meta);
    });
  }
}
