import { Inject, Injectable, type OnModuleInit } from "@nestjs/common";
import { ContratoActivado, ContratoCancelado, CuentaActualizada, CuentaCreada } from "@vijor/events";
import { EventBus } from "@vijor/service-kit";

import { ReadModelsService } from "../application/read-models.service.js";

import { ctxOf } from "./meta.js";

/**
 * clientes → mercadeo (durable `mercadeo-on-clientes`, §3.7). `cuenta.creada` still carries Keycloak temporary
 * passwords in `contacts[]`: the read model picks account-level fields only and never logs the payload (§18.2).
 */
@Injectable()
export class ClientesConsumer implements OnModuleInit {
  constructor(
    @Inject(EventBus) private readonly bus: EventBus,
    @Inject(ReadModelsService) private readonly rm: ReadModelsService,
  ) {}

  onModuleInit(): void {
    this.bus.subscribe(CuentaCreada, async (e, c) => {
      const { tx, meta } = ctxOf(e, c);
      await this.rm.onAccountCreated(tx, e.payload, meta);
    });
    this.bus.subscribe(CuentaActualizada, async (e, c) => {
      const { tx, meta } = ctxOf(e, c);
      await this.rm.onAccountUpdated(tx, e.payload, meta);
    });
    this.bus.subscribe(ContratoActivado, async (e, c) => {
      const { tx, meta } = ctxOf(e, c);
      await this.rm.onContractActivated(tx, e.payload, meta);
    });
    this.bus.subscribe(ContratoCancelado, async (e, c) => {
      const { tx, meta } = ctxOf(e, c);
      await this.rm.onContractCancelled(tx, e.payload, meta);
    });
  }
}
