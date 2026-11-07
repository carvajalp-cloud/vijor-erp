import { Inject, Injectable, type OnModuleInit } from "@nestjs/common";
import { ContratoActivado, ContratoCancelado, ContratoPorVencer, ContratoRenovado, CuentaActualizada, CuentaCreada } from "@vijor/events";
import { EventBus } from "@vijor/service-kit";

import type { MesaTx } from "../application/agenda.service.js";
import { ReadModelService } from "../application/read-model.service.js";
import { metaOf } from "../application/support.js";

/**
 * clientes → mesa (durable `mesa-on-clientes`, C14): the ACCOUNT_RM / CONTRACT_RM read models
 * (F13.2). The first start replays ≤ 30 days of VIJOR_CLIENTES; the upserts are guarded by
 * `last_event_at`, so order and repetition do not matter.
 */
@Injectable()
export class ClientesConsumer implements OnModuleInit {
  constructor(
    @Inject(EventBus) private readonly bus: EventBus,
    @Inject(ReadModelService) private readonly readModel: ReadModelService,
  ) {}

  onModuleInit(): void {
    this.bus.subscribe(CuentaCreada, async (e, { tx }) => {
      await this.readModel.applyAccountCreated(tx as unknown as MesaTx, e.payload, metaOf(e));
    });
    this.bus.subscribe(CuentaActualizada, async (e, { tx }) => {
      await this.readModel.applyAccountUpdated(tx as unknown as MesaTx, e.payload, metaOf(e));
    });
    this.bus.subscribe(ContratoActivado, async (e, { tx }) => {
      await this.readModel.applyContractActivated(tx as unknown as MesaTx, e.payload, metaOf(e));
    });
    this.bus.subscribe(ContratoPorVencer, async (e, { tx }) => {
      await this.readModel.applyContractExpiring(tx as unknown as MesaTx, e.payload, metaOf(e));
    });
    this.bus.subscribe(ContratoRenovado, async (e, { tx }) => {
      await this.readModel.applyContractRenewed(tx as unknown as MesaTx, e.payload, metaOf(e));
    });
    this.bus.subscribe(ContratoCancelado, async (e, { tx }) => {
      await this.readModel.applyContractCancelled(tx as unknown as MesaTx, e.payload, metaOf(e));
    });
  }
}
