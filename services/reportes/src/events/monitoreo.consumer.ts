import { Inject, Injectable, type OnModuleInit } from "@nestjs/common";
import {
  AccesoRegistrado,
  AlertaCritica,
  AlertaResuelta,
  ConteoEquiposMensual,
  EnlaceCaido,
  EnlaceRecuperado,
  MonitoreoConsultaRegistrada,
  RespaldoEstado,
  RespaldoFallido,
} from "@vijor/events";
import { EventBus } from "@vijor/service-kit";

import { AccessLogService } from "../application/access-log.service.js";
import { ReadModelsService } from "../application/read-models.service.js";

import { ctxOf } from "./meta.js";

/** monitoreo → reportes (durable `reportes-on-monitoreo`): alerts, backups, links, device counts, remote sessions, accesses. */
@Injectable()
export class MonitoreoConsumer implements OnModuleInit {
  constructor(
    @Inject(EventBus) private readonly bus: EventBus,
    @Inject(ReadModelsService) private readonly rm: ReadModelsService,
    @Inject(AccessLogService) private readonly access: AccessLogService,
  ) {}

  onModuleInit(): void {
    this.bus.subscribe(AlertaCritica, async (e, c) => {
      const { tx } = ctxOf(e, c);
      await this.rm.onAlert(tx, e.payload);
    });
    this.bus.subscribe(AlertaResuelta, async (e, c) => {
      const { tx } = ctxOf(e, c);
      await this.rm.onAlertResolved(tx, e.payload);
    });
    this.bus.subscribe(RespaldoEstado, async (e, c) => {
      const { tx } = ctxOf(e, c);
      await this.rm.onBackupStatus(tx, e.payload);
    });
    this.bus.subscribe(RespaldoFallido, async (e, c) => {
      const { tx } = ctxOf(e, c);
      await this.rm.onBackupFailed(tx, e.payload);
    });
    this.bus.subscribe(EnlaceCaido, async (e, c) => {
      const { tx } = ctxOf(e, c);
      await this.rm.onLinkDown(tx, e.payload);
    });
    this.bus.subscribe(EnlaceRecuperado, async (e, c) => {
      const { tx } = ctxOf(e, c);
      await this.rm.onLinkUp(tx, e.payload);
    });
    this.bus.subscribe(ConteoEquiposMensual, async (e, c) => {
      const { tx } = ctxOf(e, c);
      await this.rm.onDeviceCount(tx, e.payload);
    });
    this.bus.subscribe(AccesoRegistrado, async (e, c) => {
      const { tx } = ctxOf(e, c);
      await this.access.onRemoteSession(tx, e.payload);
    });
    this.bus.subscribe(MonitoreoConsultaRegistrada, async (e, c) => {
      const { tx } = ctxOf(e, c);
      await this.access.onConsulta(tx, e.payload, "monitoreo");
    });
  }
}
