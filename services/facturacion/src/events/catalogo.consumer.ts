import { Inject, Injectable, type OnModuleInit } from "@nestjs/common";
import { ReglaDescuentoActualizada } from "@vijor/events";
import { EventBus } from "@vijor/service-kit";

import { ReadModelService } from "../application/read-model.service.js";

import { ctxOf } from "./meta.js";

/** catalogo → facturacion (durable `facturacion-on-catalogo`): the informational combo rule for `/status.comboRule` (never used to price, §17 M3). */
@Injectable()
export class CatalogoConsumer implements OnModuleInit {
  constructor(
    @Inject(EventBus) private readonly bus: EventBus,
    @Inject(ReadModelService) private readonly readModel: ReadModelService,
  ) {}

  onModuleInit(): void {
    this.bus.subscribe(ReglaDescuentoActualizada, async (e, c) => {
      const { tx, meta } = ctxOf(e, c);
      await this.readModel.applyDiscountRule(tx, e.payload, meta);
    });
  }
}
