import { Inject, Injectable, type OnModuleInit } from "@nestjs/common";
import { IntegracionAccesoRegistrado, IntegracionInformeTecnicoPublicado, IntegracionesConsultaRegistrada } from "@vijor/events";
import { EventBus } from "@vijor/service-kit";

import { AccessLogService } from "../application/access-log.service.js";
import { ReadModelsService } from "../application/read-models.service.js";

import { ctxOf } from "./meta.js";

/**
 * integraciones → reportes (durable `reportes-on-integraciones`, Phase 8 CONTRACT §2.6): remote accesses audited by
 * Vijor NetOps (access log, `sesion_remota`), the NetOps technical report of a period (link of the monthly report) and
 * staff reads of NetOps data (access log, producer `integraciones`). Replaces `reportes-on-monitoreo`.
 */
@Injectable()
export class IntegracionesConsumer implements OnModuleInit {
  constructor(
    @Inject(EventBus) private readonly bus: EventBus,
    @Inject(ReadModelsService) private readonly rm: ReadModelsService,
    @Inject(AccessLogService) private readonly access: AccessLogService,
  ) {}

  onModuleInit(): void {
    this.bus.subscribe(IntegracionAccesoRegistrado, async (e, c) => {
      const { tx } = ctxOf(e, c);
      await this.access.onRemoteSession(tx, e.payload);
    });
    this.bus.subscribe(IntegracionInformeTecnicoPublicado, async (e, c) => {
      const { tx, meta } = ctxOf(e, c);
      await this.rm.onTechnicalReport(tx, e.payload, meta);
    });
    this.bus.subscribe(IntegracionesConsultaRegistrada, async (e, c) => {
      const { tx } = ctxOf(e, c);
      await this.access.onConsulta(tx, e.payload, "integraciones");
    });
  }
}
