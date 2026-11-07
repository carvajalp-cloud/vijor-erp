import { Inject, Injectable, type OnModuleInit } from "@nestjs/common";
import { EnlaceCaido, EnlaceRecuperado, SondeoEstado } from "@vijor/events";
import { EventBus } from "@vijor/service-kit";

import { metaOf } from "../application/event-meta.js";
import { HelpdeskNotifier } from "../application/helpdesk.notifier.js";
import type { NotifTx } from "../application/notify.service.js";

/**
 * monitoreo → notificaciones (durable `notificaciones-on-monitoreo`, C14): the link-down notice and carrier claim, the
 * recovery notice and the probe-control alerts. Events before the `monitoreo_events_since` cutover are skipped (N2).
 */
@Injectable()
export class MonitoreoConsumer implements OnModuleInit {
  constructor(
    @Inject(EventBus) private readonly bus: EventBus,
    @Inject(HelpdeskNotifier) private readonly helpdesk: HelpdeskNotifier,
  ) {}

  onModuleInit() {
    this.bus.subscribe(EnlaceCaido, async (e, { tx }) => {
      await this.helpdesk.onLinkDown(tx as unknown as NotifTx, e.payload, metaOf(e));
    });

    this.bus.subscribe(EnlaceRecuperado, async (e, { tx }) => {
      await this.helpdesk.onLinkRecovered(tx as unknown as NotifTx, e.payload, metaOf(e));
    });

    this.bus.subscribe(SondeoEstado, async (e, { tx }) => {
      await this.helpdesk.onControlState(tx as unknown as NotifTx, e.payload, metaOf(e));
    });
  }
}
