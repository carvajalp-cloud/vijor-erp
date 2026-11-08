import { Inject, Injectable, type OnModuleInit } from "@nestjs/common";
import { ConsentimientoCambiado, MensajeSolicitado } from "@vijor/events";
import { EventBus } from "@vijor/service-kit";

import { metaOf } from "../application/event-meta.js";
import { MarketingNotifier } from "../application/marketing.notifier.js";
import type { NotifTx } from "../application/notify.service.js";

/**
 * mercadeo → notificaciones (durable `notificaciones-on-mercadeo`, CONTRACT §3.7): both subjects delegate to
 * MarketingNotifier (cutover `mercadeo_events_since` for `mensaje.solicitado` only).
 */
@Injectable()
export class MercadeoConsumer implements OnModuleInit {
  constructor(
    @Inject(EventBus) private readonly bus: EventBus,
    @Inject(MarketingNotifier) private readonly marketing: MarketingNotifier,
  ) {}

  onModuleInit() {
    this.bus.subscribe(MensajeSolicitado, async (e, { tx }) => {
      await this.marketing.onMessageRequested(tx as unknown as NotifTx, e.payload, metaOf(e));
    });

    this.bus.subscribe(ConsentimientoCambiado, async (e, { tx }) => {
      await this.marketing.onConsentChanged(tx as unknown as NotifTx, e.payload, metaOf(e));
    });
  }
}
