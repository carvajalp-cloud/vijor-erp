import { Inject, Injectable, type OnModuleInit } from "@nestjs/common";
import { PromocionConsumida } from "@vijor/events";
import { EventBus } from "@vijor/service-kit";

import { type CatalogoTx, PromotionsService } from "../application/promotions.service.js";

@Injectable()
export class VentasConsumer implements OnModuleInit {
  constructor(
    @Inject(EventBus) private readonly bus: EventBus,
    @Inject(PromotionsService) private readonly promotions: PromotionsService,
  ) {}

  onModuleInit() {
    this.bus.subscribe(PromocionConsumida, async (event, { tx }) => {
      await this.promotions.consume(tx as unknown as CatalogoTx, event.payload.promoCode, event.payload.contractId);
    });
  }
}
