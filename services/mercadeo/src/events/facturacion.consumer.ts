import { Inject, Injectable, type OnModuleInit } from "@nestjs/common";
import { FacturaEmitida, NotaCreditoEmitida, PagoRegistrado, ReembolsoProcesado } from "@vijor/events";
import { EventBus } from "@vijor/service-kit";

import { ReadModelsService } from "../application/read-models.service.js";

import { ctxOf } from "./meta.js";

/** facturacion → mercadeo (durable `mercadeo-on-facturacion`, §3.7): revenue facts of D32 (`revenue_rm`). */
@Injectable()
export class FacturacionConsumer implements OnModuleInit {
  constructor(
    @Inject(EventBus) private readonly bus: EventBus,
    @Inject(ReadModelsService) private readonly rm: ReadModelsService,
  ) {}

  onModuleInit(): void {
    this.bus.subscribe(FacturaEmitida, async (e, c) => {
      const { tx, meta } = ctxOf(e, c);
      await this.rm.onInvoiceIssued(tx, e.payload, meta);
    });
    this.bus.subscribe(NotaCreditoEmitida, async (e, c) => {
      const { tx, meta } = ctxOf(e, c);
      await this.rm.onCreditNoteIssued(tx, e.payload, meta);
    });
    this.bus.subscribe(PagoRegistrado, async (e, c) => {
      const { tx, meta } = ctxOf(e, c);
      await this.rm.onPaymentRecorded(tx, e.payload, meta);
    });
    this.bus.subscribe(ReembolsoProcesado, async (e, c) => {
      const { tx, meta } = ctxOf(e, c);
      await this.rm.onRefundProcessed(tx, e.payload, meta);
    });
  }
}
