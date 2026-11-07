import { Inject, Injectable, type OnModuleInit } from "@nestjs/common";
import { AddonActualizado, PlanActualizado, PromocionActualizada, PromocionAgotada, ReglaDescuentoActualizada } from "@vijor/events";
import { EventBus } from "@vijor/service-kit";

import { CatalogRmService, type VentasTx } from "../application/catalog-rm.service.js";

/** Builds PLAN_RM / ADDON_RM / PROMO_RM / DISCOUNT_RM from catalogo.* (replayed from the stream on first start). */
@Injectable()
export class CatalogoConsumer implements OnModuleInit {
  constructor(
    @Inject(EventBus) private readonly bus: EventBus,
    @Inject(CatalogRmService) private readonly rm: CatalogRmService,
  ) {}

  onModuleInit() {
    this.bus.subscribe(PlanActualizado, async (e, { tx }) => this.rm.applyPlan(tx as unknown as VentasTx, e.payload));
    this.bus.subscribe(AddonActualizado, async (e, { tx }) => this.rm.applyAddon(tx as unknown as VentasTx, e.payload));
    this.bus.subscribe(PromocionActualizada, async (e, { tx }) => this.rm.applyPromo(tx as unknown as VentasTx, e.payload));
    this.bus.subscribe(PromocionAgotada, async (e, { tx }) => this.rm.applyPromoExhausted(tx as unknown as VentasTx, e.payload));
    this.bus.subscribe(ReglaDescuentoActualizada, async (e, { tx }) => this.rm.applyRule(tx as unknown as VentasTx, e.payload));
  }
}
