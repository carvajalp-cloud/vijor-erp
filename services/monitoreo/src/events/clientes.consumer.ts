import { Inject, Injectable, type OnModuleInit } from "@nestjs/common";
import { ContratoActivado, ContratoCancelado, CuentaActualizada, CuentaCreada } from "@vijor/events";
import { EventBus } from "@vijor/service-kit";

import { ReadModelService } from "../application/read-model.service.js";
import type { EventMeta, MonitoreoTx } from "../application/support.js";

/** C3: the envelope facts a use case needs (correlation, causation, order guard). */
export function eventMeta(e: { id: string; correlationId: string; occurredAt: string }): EventMeta {
  return { correlationId: e.correlationId, causationId: e.id, occurredAt: e.occurredAt };
}

/** The subjects monitoreo registers (CONTRACT §3.1, asserted by the integration test, C14). */
export const MONITOREO_SUBJECTS = [
  CuentaCreada.subject,
  CuentaActualizada.subject,
  ContratoActivado.subject,
  ContratoCancelado.subject,
] as const;

/**
 * clientes → monitoreo read models (F13.3), durable `monitoreo-on-clientes` (DeliverPolicy.All: its first start
 * replays up to 30 days of VIJOR_CLIENTES, every Phase-2 account and contract). Handlers upsert with the
 * `last_event_at` guard, so replays and redeliveries are harmless.
 */
@Injectable()
export class ClientesConsumer implements OnModuleInit {
  constructor(
    @Inject(EventBus) private readonly bus: EventBus,
    @Inject(ReadModelService) private readonly readModel: ReadModelService,
  ) {}

  onModuleInit(): void {
    this.bus.subscribe(CuentaCreada, async (e, { tx, log }) => {
      const r = await this.readModel.applyAccountCreated(
        tx as unknown as MonitoreoTx,
        e.payload,
        eventMeta(e),
      );
      log.info({ accountId: e.payload.accountId, ...r }, "cuenta.creada → account_rm");
    });

    this.bus.subscribe(CuentaActualizada, async (e, { tx, log }) => {
      const r = await this.readModel.applyAccountUpdated(
        tx as unknown as MonitoreoTx,
        e.payload,
        eventMeta(e),
      );
      log.info(
        { accountId: e.payload.accountId, reason: e.payload.reason, ...r },
        "cuenta.actualizada → account_rm",
      );
    });

    this.bus.subscribe(ContratoActivado, async (e, { tx, log }) => {
      const r = await this.readModel.applyContractActivated(
        tx as unknown as MonitoreoTx,
        e.payload,
        eventMeta(e),
      );
      log.info(
        { contractId: e.payload.contractId, kind: e.payload.kind, ...r },
        "contrato.activado → contract_rm",
      );
    });

    this.bus.subscribe(ContratoCancelado, async (e, { tx, log }) => {
      const r = await this.readModel.applyContractCancelled(
        tx as unknown as MonitoreoTx,
        e.payload,
        eventMeta(e),
      );
      log.info({ contractId: e.payload.contractId, ...r }, "contrato.cancelado → contract_rm");
    });
  }
}
