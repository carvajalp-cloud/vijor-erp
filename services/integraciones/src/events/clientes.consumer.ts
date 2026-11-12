import { Inject, Injectable, type OnModuleInit } from "@nestjs/common";
import { ContratoActivado, ContratoCancelado, ContratoPorVencer, ContratoRenovado, CuentaActualizada, CuentaCreada } from "@vijor/events";
import { EventBus } from "@vijor/service-kit";

import { CustomerSyncService } from "../application/customer-sync.service.js";
import { type IntegracionesTx, eventMeta } from "../application/support.js";

import { IntegracionesJobs } from "./integraciones.jobs.js";

/** The subjects integraciones registers (CONTRACT §2.6, asserted by the integration test). */
export const INTEGRACIONES_SUBJECTS = [
  CuentaCreada.subject,
  CuentaActualizada.subject,
  ContratoActivado.subject,
  ContratoCancelado.subject,
  ContratoRenovado.subject,
  ContratoPorVencer.subject,
] as const;

/**
 * clientes → integraciones (durable `integraciones-on-clientes`, replays up to 30 days of VIJOR_CLIENTES on its first
 * start; after the first boot run clientes `POST /api/v1/admin/republish`). Each handler updates `account_rm` and
 * `customer_sync` in the consumer transaction; the HTTP call to NetOps happens later in the push loop.
 */
@Injectable()
export class ClientesConsumer implements OnModuleInit {
  constructor(
    @Inject(EventBus) private readonly bus: EventBus,
    @Inject(CustomerSyncService) private readonly sync: CustomerSyncService,
    @Inject(IntegracionesJobs) private readonly jobs: IntegracionesJobs,
  ) {}

  private after(changed: boolean): void {
    if (changed) this.jobs.kick();
  }

  onModuleInit(): void {
    this.bus.subscribe(CuentaCreada, async (e, { tx, log }) => {
      const r = await this.sync.applyAccountCreated(tx as unknown as IntegracionesTx, e.payload, eventMeta(e));
      log.info({ accountId: e.payload.accountId, ...r }, "cuenta.creada → account_rm");
      this.after(r.changed);
    });
    this.bus.subscribe(CuentaActualizada, async (e, { tx, log }) => {
      const r = await this.sync.applyAccountUpdated(tx as unknown as IntegracionesTx, e.payload, eventMeta(e));
      log.info({ accountId: e.payload.accountId, reason: e.payload.reason, ...r }, "cuenta.actualizada → account_rm");
      this.after(r.changed);
    });
    this.bus.subscribe(ContratoActivado, async (e, { tx, log }) => {
      const r = await this.sync.applyContract(tx as unknown as IntegracionesTx, e.payload.accountId, this.sync.activated(e.payload), eventMeta(e));
      log.info({ contractId: e.payload.contractId, kind: e.payload.kind, ...r }, "contrato.activado → account_rm");
      this.after(r.changed);
    });
    this.bus.subscribe(ContratoCancelado, async (e, { tx, log }) => {
      const r = await this.sync.applyContract(tx as unknown as IntegracionesTx, e.payload.accountId, this.sync.cancelled(e.payload), eventMeta(e));
      log.info({ contractId: e.payload.contractId, ...r }, "contrato.cancelado → account_rm");
      this.after(r.changed);
    });
    this.bus.subscribe(ContratoRenovado, async (e, { tx, log }) => {
      const r = await this.sync.applyContract(tx as unknown as IntegracionesTx, e.payload.accountId, this.sync.renewed(e.payload), eventMeta(e));
      log.info({ contractId: e.payload.contractId, ...r }, "contrato.renovado → account_rm");
      this.after(r.changed);
    });
    this.bus.subscribe(ContratoPorVencer, async (e, { tx, log }) => {
      const r = await this.sync.applyContract(tx as unknown as IntegracionesTx, e.payload.accountId, this.sync.expiring(e.payload), eventMeta(e));
      log.info({ contractId: e.payload.contractId, ...r }, "contrato.por_vencer → account_rm");
      this.after(r.changed);
    });
  }
}
