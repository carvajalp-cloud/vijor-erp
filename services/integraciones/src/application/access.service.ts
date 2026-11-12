import { Inject, Injectable } from "@nestjs/common";
import { IntegracionAccesoRegistrado } from "@vijor/events";
import { OutboxWriter } from "@vijor/service-kit";

import { normalizeAccessAction, type NetopsData } from "../domain/webhook.js";
import * as schema from "../infrastructure/db/index.js";

import { CustomerSyncService } from "./customer-sync.service.js";
import type { ApplyOutcome, DeliveryContext, IntegracionesTx } from "./support.js";

/** The access id of a NetOps audit entry: its own id, else the delivery id (redeliveries keep one row). */
export function accessIdOf(id: string | undefined, deliveryId: string): string {
  return id ? `netops:${id}` : `netops-delivery:${deliveryId}`;
}

/**
 * `access.recorded` (D10): a remote access NetOps audited → `access_records` once per access id →
 * `integraciones.acceso.registrado` (reportes writes it to the customer's access log, `sesion_remota`).
 */
@Injectable()
export class AccessService {
  constructor(
    @Inject(OutboxWriter) private readonly outbox: OutboxWriter,
    @Inject(CustomerSyncService) private readonly accounts: CustomerSyncService,
  ) {}

  async record(tx: IntegracionesTx, d: NetopsData<"access.recorded">, ctx: DeliveryContext): Promise<ApplyOutcome> {
    if (!(await this.accounts.account(tx, d.customerExternalId))) return { status: "pendiente", outcome: "cliente_desconocido" };
    const accessId = accessIdOf(d.id, ctx.deliveryId);
    const action = normalizeAccessAction(d.action);
    const inserted = await tx
      .insert(schema.accessRecords)
      .values({
        accessId,
        accountId: d.customerExternalId,
        at: new Date(d.at),
        technicianId: d.technician,
        technicianName: d.technicianName ?? null,
        device: d.device,
        action,
        actionRaw: d.action,
        createdBy: "netops",
        updatedBy: "netops",
      })
      .onConflictDoNothing()
      .returning({ accessId: schema.accessRecords.accessId });
    if (inserted.length === 0) return { status: "procesado", outcome: "acceso_repetido" };
    await this.outbox.enqueue(
      tx,
      IntegracionAccesoRegistrado,
      {
        accessId,
        accountId: d.customerExternalId,
        at: d.at,
        technicianId: d.technician,
        ...(d.technicianName ? { technicianName: d.technicianName } : {}),
        device: d.device,
        action,
        actionRaw: d.action,
        simulated: ctx.simulated,
      },
      { actor: { kind: "webhook", id: "netops" } },
    );
    return { status: "procesado", outcome: "acceso_registrado" };
  }
}
