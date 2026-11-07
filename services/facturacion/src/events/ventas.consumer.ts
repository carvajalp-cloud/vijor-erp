import { Inject, Injectable, type OnModuleInit } from "@nestjs/common";
import { CotizacionAceptada } from "@vijor/events";
import { EventBus } from "@vijor/service-kit";

import { UsageService } from "../application/usage.service.js";

import { ctxOf } from "./meta.js";

/** ventas → facturacion (durable `facturacion-on-ventas`): accepted extra-visit quotes with their accepted price (§17 H9). */
@Injectable()
export class VentasConsumer implements OnModuleInit {
  constructor(
    @Inject(EventBus) private readonly bus: EventBus,
    @Inject(UsageService) private readonly usage: UsageService,
  ) {}

  onModuleInit(): void {
    this.bus.subscribe(CotizacionAceptada, async (e, c) => {
      const { tx, meta } = ctxOf(e, c);
      await this.usage.onQuoteAccepted(tx, e.payload, meta);
    });
  }
}
