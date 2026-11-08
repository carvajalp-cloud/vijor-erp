import { Inject, Injectable, type OnModuleInit } from "@nestjs/common";
import {
  CuentaReactivada,
  CuentaSuspendida,
  FacturaEmitida,
  FacturaPagada,
  FacturaVencida,
  FacturacionConsultaRegistrada,
  NotaCreditoEmitida,
  PagoRegistrado,
} from "@vijor/events";
import { EventBus } from "@vijor/service-kit";

import { AccessLogService } from "../application/access-log.service.js";
import { ReadModelsService } from "../application/read-models.service.js";

import { ctxOf } from "./meta.js";

/**
 * facturacion → reportes (durable `reportes-on-facturacion`): invoices, payments (`pago.registrado.balanceAfter`,
 * §19 B2), credit notes (`invoiceBalanceAfter`), suspension status and accesses. Balances are never derived.
 */
@Injectable()
export class FacturacionConsumer implements OnModuleInit {
  constructor(
    @Inject(EventBus) private readonly bus: EventBus,
    @Inject(ReadModelsService) private readonly rm: ReadModelsService,
    @Inject(AccessLogService) private readonly access: AccessLogService,
  ) {}

  onModuleInit(): void {
    this.bus.subscribe(FacturaEmitida, async (e, c) => {
      const { tx, meta } = ctxOf(e, c);
      await this.rm.onInvoiceIssued(tx, e.payload, meta);
    });
    this.bus.subscribe(FacturaPagada, async (e, c) => {
      const { tx, meta } = ctxOf(e, c);
      await this.rm.onInvoicePaid(tx, e.payload, meta);
    });
    this.bus.subscribe(FacturaVencida, async (e, c) => {
      const { tx, meta } = ctxOf(e, c);
      await this.rm.onInvoiceOverdue(tx, e.payload, meta);
    });
    this.bus.subscribe(PagoRegistrado, async (e, c) => {
      const { tx, meta } = ctxOf(e, c);
      await this.rm.onPayment(tx, e.payload, meta);
    });
    this.bus.subscribe(NotaCreditoEmitida, async (e, c) => {
      const { tx, meta } = ctxOf(e, c);
      await this.rm.onCreditNote(tx, e.payload, meta);
    });
    this.bus.subscribe(CuentaSuspendida, async (e, c) => {
      const { tx, meta } = ctxOf(e, c);
      await this.rm.onAccountSuspended(tx, e.payload, meta);
    });
    this.bus.subscribe(CuentaReactivada, async (e, c) => {
      const { tx, meta } = ctxOf(e, c);
      await this.rm.onAccountReactivated(tx, e.payload, meta);
    });
    this.bus.subscribe(FacturacionConsultaRegistrada, async (e, c) => {
      const { tx } = ctxOf(e, c);
      await this.access.onConsulta(tx, e.payload, "facturacion");
    });
  }
}
