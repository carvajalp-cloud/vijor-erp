import { Inject, Injectable, type OnModuleInit } from "@nestjs/common";
import { MensajeEnviado, MensajeFallido, NotificacionesConsultaRegistrada } from "@vijor/events";
import { EventBus } from "@vijor/service-kit";

import { AccessLogService } from "../application/access-log.service.js";
import { ReportsService } from "../application/reports.service.js";

import { ctxOf } from "./meta.js";

/**
 * notificaciones → reportes (durable `reportes-on-notificaciones`): delivery of the monthly report (only messages with
 * `correlation.reportId`, D22) and staff reads of the account's messages (§19 M3).
 */
@Injectable()
export class NotificacionesConsumer implements OnModuleInit {
  constructor(
    @Inject(EventBus) private readonly bus: EventBus,
    @Inject(ReportsService) private readonly reports: ReportsService,
    @Inject(AccessLogService) private readonly access: AccessLogService,
  ) {}

  onModuleInit(): void {
    this.bus.subscribe(MensajeEnviado, async (e, c) => {
      if (!e.payload.correlation.reportId) return;
      const { tx, meta } = ctxOf(e, c);
      await this.reports.onMessageSent(tx, e.payload, new Date(meta.occurredAt));
    });
    this.bus.subscribe(MensajeFallido, async (e, c) => {
      if (!e.payload.correlation.reportId) return;
      const { tx } = ctxOf(e, c);
      await this.reports.onMessageFailed(tx, e.payload);
    });
    this.bus.subscribe(NotificacionesConsultaRegistrada, async (e, c) => {
      const { tx } = ctxOf(e, c);
      await this.access.onConsulta(tx, e.payload, "notificaciones");
    });
  }
}
