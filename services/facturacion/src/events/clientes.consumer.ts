import { Inject, Injectable, type OnModuleInit } from "@nestjs/common";
import { ContratoActivado,
  InstalacionAceptada, ContratoCancelado, ContratoRenovado, CuentaActualizada, CuentaCreada, UsuariosActualizados } from "@vijor/events";
import { EventBus } from "@vijor/service-kit";

import { ReadModelService } from "../application/read-model.service.js";
import { SubscriptionsService } from "../application/subscriptions.service.js";
import { TerminationService } from "../application/termination.service.js";
import { UsageService } from "../application/usage.service.js";

import { ctxOf } from "./meta.js";

/** clientes → facturacion (durable `facturacion-on-clientes`, §3.4): read model, subscriptions, cancellations, counts. */
@Injectable()
export class ClientesConsumer implements OnModuleInit {
  constructor(
    @Inject(EventBus) private readonly bus: EventBus,
    @Inject(ReadModelService) private readonly readModel: ReadModelService,
    @Inject(SubscriptionsService) private readonly subs: SubscriptionsService,
    @Inject(TerminationService) private readonly termination: TerminationService,
    @Inject(UsageService) private readonly usage: UsageService,
  ) {}

  onModuleInit(): void {
    this.bus.subscribe(CuentaCreada, async (e, c) => {
      const { tx, meta } = ctxOf(e, c);
      await this.readModel.applyAccountCreated(tx, e.payload, meta);
    });
    this.bus.subscribe(CuentaActualizada, async (e, c) => {
      const { tx, meta } = ctxOf(e, c);
      await this.readModel.applyAccountUpdated(tx, e.payload, meta);
    });
    // Plan B (Pablo 16-12): the signed installation acta starts the billing of por_instalar subscriptions
    this.bus.subscribe(InstalacionAceptada, async (e, c) => {
      const { tx } = ctxOf(e, c);
      await this.subs.onInstallationAccepted(tx, e.payload);
    });
    this.bus.subscribe(ContratoActivado, async (e, c) => {
      const { tx, meta } = ctxOf(e, c);
      await this.subs.onContractActivated(tx, e.payload, meta);
    });
    this.bus.subscribe(ContratoRenovado, async (e, c) => {
      const { tx, meta } = ctxOf(e, c);
      await this.subs.onContractRenewed(tx, e.payload, meta);
    });
    this.bus.subscribe(ContratoCancelado, async (e, c) => {
      const { tx, meta } = ctxOf(e, c);
      await this.termination.onContractCancelled(tx, e.payload, meta);
    });
    this.bus.subscribe(UsuariosActualizados, async (e, c) => {
      const { tx, meta } = ctxOf(e, c);
      await this.usage.onUsersUpdated(tx, e.payload, meta);
    });
  }
}
