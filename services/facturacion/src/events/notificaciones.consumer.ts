import { Inject, Injectable, type OnModuleInit } from "@nestjs/common";
import { MensajeEnviado } from "@vijor/events";
import { EventBus } from "@vijor/service-kit";

import { DunningService } from "../application/dunning.service.js";
import { SettingsService } from "../application/settings.service.js";

import { ctxOf } from "./meta.js";

/** notificaciones → facturacion (durable `facturacion-on-notificaciones`): delivery of the day-15 notice per channel (§17 M7). */
@Injectable()
export class NotificacionesConsumer implements OnModuleInit {
  constructor(
    @Inject(EventBus) private readonly bus: EventBus,
    @Inject(DunningService) private readonly dunning: DunningService,
    @Inject(SettingsService) private readonly settings: SettingsService,
  ) {}

  onModuleInit(): void {
    this.bus.subscribe(MensajeEnviado, async (e, c) => {
      const { tx, meta } = ctxOf(e, c);
      if (e.payload.templateCode !== "aviso_suspension") return;
      if (await this.settings.beforeCutover(tx, meta)) return;
      await this.dunning.onMessageSent(tx, e.payload, meta);
    });
  }
}
