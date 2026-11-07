import { Inject, Injectable, type OnModuleInit } from "@nestjs/common";
import {
  CobroFallido,
  CuentaReactivada,
  CuentaSuspendida,
  DocumentoFiscalRechazado,
  FacturaEmitida,
  FacturaPagada,
  FacturaVencida,
  MedioPagoSolicitado,
  NotaCreditoEmitida,
  ReembolsoProcesado,
} from "@vijor/events";
import { EventBus } from "@vijor/service-kit";

import { BillingNotifier } from "../application/billing.notifier.js";
import { metaOf } from "../application/event-meta.js";
import type { NotifTx } from "../application/notify.service.js";

/**
 * facturacion → notificaciones (durable `notificaciones-on-facturacion`, CONTRACT §3.4, §7.4): one handler per subject,
 * each delegating to BillingNotifier. `facturacion.pago.registrado` is not consumed (no customer message).
 */
@Injectable()
export class FacturacionConsumer implements OnModuleInit {
  constructor(
    @Inject(EventBus) private readonly bus: EventBus,
    @Inject(BillingNotifier) private readonly billing: BillingNotifier,
  ) {}

  onModuleInit() {
    this.bus.subscribe(FacturaEmitida, async (e, { tx }) => {
      await this.billing.onInvoiceIssued(tx as unknown as NotifTx, e.payload, metaOf(e));
    });

    this.bus.subscribe(FacturaPagada, async (e, { tx }) => {
      await this.billing.onInvoicePaid(tx as unknown as NotifTx, e.payload, metaOf(e));
    });

    this.bus.subscribe(CobroFallido, async (e, { tx }) => {
      await this.billing.onChargeFailed(tx as unknown as NotifTx, e.payload, metaOf(e));
    });

    this.bus.subscribe(FacturaVencida, async (e, { tx }) => {
      await this.billing.onInvoiceOverdue(tx as unknown as NotifTx, e.payload, metaOf(e));
    });

    this.bus.subscribe(CuentaSuspendida, async (e, { tx }) => {
      await this.billing.onAccountSuspended(tx as unknown as NotifTx, e.payload, metaOf(e));
    });

    this.bus.subscribe(CuentaReactivada, async (e, { tx }) => {
      await this.billing.onAccountReactivated(tx as unknown as NotifTx, e.payload, metaOf(e));
    });

    this.bus.subscribe(NotaCreditoEmitida, async (e, { tx }) => {
      await this.billing.onCreditNoteIssued(tx as unknown as NotifTx, e.payload, metaOf(e));
    });

    this.bus.subscribe(MedioPagoSolicitado, async (e, { tx }) => {
      await this.billing.onPaymentMethodRequested(tx as unknown as NotifTx, e.payload, metaOf(e));
    });

    this.bus.subscribe(DocumentoFiscalRechazado, async (e, { tx }) => {
      await this.billing.onFiscalDocumentRejected(tx as unknown as NotifTx, e.payload, metaOf(e));
    });

    this.bus.subscribe(ReembolsoProcesado, async (e, { tx }) => {
      await this.billing.onRefundProcessed(tx as unknown as NotifTx, e.payload, metaOf(e));
    });
  }
}
