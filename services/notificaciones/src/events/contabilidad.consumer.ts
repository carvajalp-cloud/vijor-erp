import { Inject, Injectable, type OnModuleInit } from "@nestjs/common";
import { AsientoPendiente, PeriodoCerrado, PeriodoReabierto } from "@vijor/events";
import { EventBus } from "@vijor/service-kit";

import { AccountingNotifier } from "../application/accounting.notifier.js";
import { metaOf } from "../application/event-meta.js";
import type { NotifTx } from "../application/notify.service.js";

/**
 * contabilidad → notificaciones (durable `notificaciones-on-contabilidad`, CONTRACT §3.7, §12.2): the three subjects
 * delegate to AccountingNotifier (cutover `contabilidad_events_since`).
 */
@Injectable()
export class ContabilidadConsumer implements OnModuleInit {
  constructor(
    @Inject(EventBus) private readonly bus: EventBus,
    @Inject(AccountingNotifier) private readonly accounting: AccountingNotifier,
  ) {}

  onModuleInit() {
    this.bus.subscribe(AsientoPendiente, async (e, { tx }) => {
      await this.accounting.onPendingEntry(tx as unknown as NotifTx, e.payload, metaOf(e));
    });

    this.bus.subscribe(PeriodoCerrado, async (e, { tx }) => {
      await this.accounting.onPeriodClosed(tx as unknown as NotifTx, e.payload, metaOf(e));
    });

    this.bus.subscribe(PeriodoReabierto, async (e, { tx }) => {
      await this.accounting.onPeriodReopened(tx as unknown as NotifTx, e.payload, metaOf(e));
    });
  }
}
