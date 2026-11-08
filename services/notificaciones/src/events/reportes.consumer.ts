import { Inject, Injectable, type OnModuleInit } from "@nestjs/common";
import { ReporteMensualFallido, ReporteMensualGenerado } from "@vijor/events";
import { EventBus } from "@vijor/service-kit";

import { metaOf } from "../application/event-meta.js";
import type { NotifTx } from "../application/notify.service.js";
import { ReportNotifier } from "../application/report.notifier.js";

/**
 * reportes → notificaciones (durable `notificaciones-on-reportes`, CONTRACT §3.7, §11.3): both subjects delegate to
 * ReportNotifier.
 */
@Injectable()
export class ReportesConsumer implements OnModuleInit {
  constructor(
    @Inject(EventBus) private readonly bus: EventBus,
    @Inject(ReportNotifier) private readonly reports: ReportNotifier,
  ) {}

  onModuleInit() {
    this.bus.subscribe(ReporteMensualGenerado, async (e, { tx }) => {
      await this.reports.onReportGenerated(tx as unknown as NotifTx, e.payload, metaOf(e));
    });

    this.bus.subscribe(ReporteMensualFallido, async (e, { tx }) => {
      await this.reports.onReportFailed(tx as unknown as NotifTx, e.payload, metaOf(e));
    });
  }
}
