import { Inject, Injectable, type OnModuleInit } from "@nestjs/common";
import { MensajeEnviado, MensajeFallido, PreferenciaCambiada, WhatsappRecibido } from "@vijor/events";
import { EventBus } from "@vijor/service-kit";

import { ConsentService } from "../application/consent.service.js";
import { SendsService } from "../application/sends.service.js";

import { ctxOf } from "./meta.js";

/**
 * notificaciones → mercadeo (durable `mercadeo-on-notificaciones`, §3.7): message outcomes (only those carrying
 * `correlation.sendId`), inbound WhatsApp (stop `respondio`) and the BAJA/STOP keyword (contact point `baja`).
 */
@Injectable()
export class NotificacionesConsumer implements OnModuleInit {
  constructor(
    @Inject(EventBus) private readonly bus: EventBus,
    @Inject(SendsService) private readonly sends: SendsService,
    @Inject(ConsentService) private readonly consent: ConsentService,
  ) {}

  onModuleInit(): void {
    this.bus.subscribe(MensajeEnviado, async (e, c) => {
      if (!e.payload.correlation.sendId) return;
      const { tx, meta } = ctxOf(e, c);
      await this.sends.onSent(tx, e.payload, meta);
    });
    this.bus.subscribe(MensajeFallido, async (e, c) => {
      if (!e.payload.correlation.sendId) return;
      const { tx, meta } = ctxOf(e, c);
      await this.sends.onFailed(tx, e.payload, meta);
    });
    this.bus.subscribe(WhatsappRecibido, async (e, c) => {
      const { tx, meta } = ctxOf(e, c);
      await this.consent.onWhatsappInbound(tx, e.payload, meta);
    });
    this.bus.subscribe(PreferenciaCambiada, async (e, c) => {
      const { tx, meta } = ctxOf(e, c);
      await this.consent.onKeywordOptOut(tx, e.payload, meta);
    });
  }
}
