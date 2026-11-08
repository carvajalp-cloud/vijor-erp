import { Inject, Injectable, type OnModuleInit } from "@nestjs/common";
import {
  ClientesConsultaRegistrada,
  ContratoActivado,
  ContratoCancelado,
  ContratoRenovado,
  CuentaActualizada,
  CuentaCreada,
  MicrosoftUsuarioCambiado,
} from "@vijor/events";
import { EventBus } from "@vijor/service-kit";

import { AccessLogService } from "../application/access-log.service.js";
import { ReadModelsService } from "../application/read-models.service.js";

import { ctxOf } from "./meta.js";

/** clientes → reportes (durable `reportes-on-clientes`, §3.7): accounts, contracts, M365 changes and accesses. */
@Injectable()
export class ClientesConsumer implements OnModuleInit {
  constructor(
    @Inject(EventBus) private readonly bus: EventBus,
    @Inject(ReadModelsService) private readonly rm: ReadModelsService,
    @Inject(AccessLogService) private readonly access: AccessLogService,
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
    this.bus.subscribe(ContratoRenovado, async (e, c) => {
      const { tx, meta } = ctxOf(e, c);
      await this.rm.onContractRenewed(tx, e.payload, meta);
    });
    this.bus.subscribe(ContratoCancelado, async (e, c) => {
      const { tx, meta } = ctxOf(e, c);
      await this.rm.onContractCancelled(tx, e.payload, meta);
    });
    this.bus.subscribe(MicrosoftUsuarioCambiado, async (e, c) => {
      const { tx } = ctxOf(e, c);
      await this.rm.onM365Changed(tx, e.payload);
      await this.access.onM365Change(tx, e.payload);
    });
    this.bus.subscribe(ClientesConsultaRegistrada, async (e, c) => {
      const { tx } = ctxOf(e, c);
      await this.access.onConsulta(tx, e.payload, "clientes");
    });
  }
}
