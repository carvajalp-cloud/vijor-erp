import { Inject, Injectable, type OnModuleInit } from "@nestjs/common";
import { FacturaEmitida, FacturaPagada, OperadorActualizado, ServicioActualizado } from "@vijor/events";
import { EventBus } from "@vijor/service-kit";

import type { VentasTx } from "../application/catalog-rm.service.js";
import { ServiceCatalogRmService } from "../application/service-catalog-rm.service.js";
import { ServiceContractHooks } from "../application/service-contract-hooks.js";

/**
 * A4 (Phase 9): the 2027 services catalogue and carriers (catalogo.*) and the invoices of facturacion, only to release
 * the commissions once an account has 3 paid invoices.
 */
@Injectable()
export class ServiciosConsumer implements OnModuleInit {
  constructor(
    @Inject(EventBus) private readonly bus: EventBus,
    @Inject(ServiceCatalogRmService) private readonly rm: ServiceCatalogRmService,
    @Inject(ServiceContractHooks) private readonly hooks: ServiceContractHooks,
  ) {}

  onModuleInit() {
    this.bus.subscribe(ServicioActualizado, async (e, { tx }) => this.rm.applyService(tx as unknown as VentasTx, e.payload));
    this.bus.subscribe(OperadorActualizado, async (e, { tx }) => this.rm.applyCarrier(tx as unknown as VentasTx, e.payload));
    this.bus.subscribe(FacturaEmitida, async (e, { tx }) => this.hooks.applyInvoiceIssued(tx as unknown as VentasTx, e.payload));
    this.bus.subscribe(FacturaPagada, async (e, { tx }) => this.hooks.applyInvoicePaid(tx as unknown as VentasTx, e.payload));
  }
}
