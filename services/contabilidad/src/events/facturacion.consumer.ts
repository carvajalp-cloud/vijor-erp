import { Inject, Injectable, type OnModuleInit } from "@nestjs/common";
import { CostoOperadorAbsorbido, FacturaEmitida, NotaCreditoEmitida, PagoRegistrado, ReembolsoProcesado } from "@vijor/events";
import { EventBus } from "@vijor/service-kit";

import { PostingService } from "../application/posting.service.js";

import { ctxOf } from "./meta.js";

/**
 * facturacion → contabilidad (durable `contabilidad-on-facturacion`, D1): the four money events. Idempotent by business
 * key (`source_documents`), so a replay with new event ids posts nothing twice. `factura.pagada`, `cobro.fallido`,
 * `factura.vencida` and suspensions carry no entry (D6) and are not subscribed.
 */
@Injectable()
export class FacturacionConsumer implements OnModuleInit {
  constructor(
    @Inject(EventBus) private readonly bus: EventBus,
    @Inject(PostingService) private readonly posting: PostingService,
  ) {}

  onModuleInit(): void {
    this.bus.subscribe(FacturaEmitida, async (e, c) => {
      const { tx, meta } = ctxOf(e, c);
      await this.posting.recordInvoice(tx, e.payload, meta);
    });
    this.bus.subscribe(PagoRegistrado, async (e, c) => {
      const { tx, meta } = ctxOf(e, c);
      await this.posting.recordPayment(tx, e.payload, meta);
    });
    this.bus.subscribe(NotaCreditoEmitida, async (e, c) => {
      const { tx, meta } = ctxOf(e, c);
      await this.posting.recordCreditNote(tx, e.payload, meta);
    });
    this.bus.subscribe(ReembolsoProcesado, async (e, c) => {
      const { tx, meta } = ctxOf(e, c);
      await this.posting.recordRefund(tx, e.payload, meta);
    });
    // A2: the carrier penalty Vijor absorbs inside the first-month guarantee
    this.bus.subscribe(CostoOperadorAbsorbido, async (e, c) => {
      const { tx, meta } = ctxOf(e, c);
      await this.posting.recordAbsorbedCost(tx, e.payload, meta);
    });
  }
}
