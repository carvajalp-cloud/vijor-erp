import { Inject, Injectable, type OnModuleInit } from "@nestjs/common";
import { SlaIncumplido, VisitaCheckout, VisitaExtraAnulada } from "@vijor/events";
import { EventBus } from "@vijor/service-kit";

import { SlaService } from "../application/sla.service.js";
import { UsageService } from "../application/usage.service.js";

import { ctxOf } from "./meta.js";

/** mesa → facturacion (durable `facturacion-on-mesa`): SLA breaches (simulated ones ignored), extra-visit checkouts and voids. */
@Injectable()
export class MesaConsumer implements OnModuleInit {
  constructor(
    @Inject(EventBus) private readonly bus: EventBus,
    @Inject(SlaService) private readonly sla: SlaService,
    @Inject(UsageService) private readonly usage: UsageService,
  ) {}

  onModuleInit(): void {
    this.bus.subscribe(SlaIncumplido, async (e, c) => {
      const { tx, meta } = ctxOf(e, c);
      await this.sla.recordBreach(tx, e.payload, meta);
    });
    this.bus.subscribe(VisitaCheckout, async (e, c) => {
      const { tx, meta } = ctxOf(e, c);
      await this.usage.onVisitCheckout(tx, e.payload, meta);
    });
    this.bus.subscribe(VisitaExtraAnulada, async (e, c) => {
      const { tx, meta } = ctxOf(e, c);
      await this.usage.onExtraVoided(tx, e.payload, meta);
    });
  }
}
