import { Inject, Injectable } from "@nestjs/common";
import { IntegracionInformeTecnicoPublicado, IntegracionUsoMensual } from "@vijor/events";
import { OutboxWriter } from "@vijor/service-kit";
import { and, eq } from "drizzle-orm";
import { v7 as uuidv7 } from "uuid";

import { usageDecision } from "../domain/usage.js";
import type { NetopsData } from "../domain/webhook.js";
import * as schema from "../infrastructure/db/index.js";

import { CustomerSyncService } from "./customer-sync.service.js";
import type { ApplyOutcome, DeliveryContext, IntegracionesTx } from "./support.js";

const actor = { kind: "webhook" as const, id: "netops" };

/**
 * `usage.monthly` → `integraciones.uso.mensual` (clientes takes `devicesCounted` as the counted users, D7/B1) only
 * when a value changed (`revision` + 1); `report.published` → `integraciones.informe_tecnico.publicado` when the URL
 * changed (reportes links it from the commercial monthly report, D9).
 */
@Injectable()
export class UsageService {
  constructor(
    @Inject(OutboxWriter) private readonly outbox: OutboxWriter,
    @Inject(CustomerSyncService) private readonly accounts: CustomerSyncService,
  ) {}

  async usage(tx: IntegracionesTx, d: NetopsData<"usage.monthly">, ctx: DeliveryContext): Promise<ApplyOutcome> {
    if (!(await this.accounts.account(tx, d.customerExternalId))) return { status: "pendiente", outcome: "cliente_desconocido" };
    const [prev] = await tx
      .select()
      .from(schema.usageReports)
      .where(and(eq(schema.usageReports.accountId, d.customerExternalId), eq(schema.usageReports.period, d.period)))
      .for("update");
    const next = { usersCounted: d.usersCounted, devicesCounted: d.devicesCounted, servers: d.servers, detailUrl: d.detailUrl ?? null };
    const decision = usageDecision(prev ?? null, next);
    if (decision.kind === "sin_cambio") return { status: "procesado", outcome: "uso_sin_cambio" };
    let revision = 1;
    if (decision.kind === "nuevo" || !prev) {
      await tx.insert(schema.usageReports).values({
        id: uuidv7(),
        accountId: d.customerExternalId,
        period: d.period,
        ...next,
        revision,
        lastDeliveryId: ctx.deliveryId,
        receivedAt: ctx.now,
        createdBy: "netops",
        updatedBy: "netops",
      });
    } else {
      revision = decision.revision;
      await tx
        .update(schema.usageReports)
        .set({ ...next, revision, lastDeliveryId: ctx.deliveryId, receivedAt: ctx.now, updatedAt: ctx.now, updatedBy: "netops" })
        .where(eq(schema.usageReports.id, prev.id));
    }
    await this.outbox.enqueue(
      tx,
      IntegracionUsoMensual,
      {
        accountId: d.customerExternalId,
        period: d.period,
        usersCounted: d.usersCounted,
        devicesCounted: d.devicesCounted,
        servers: d.servers,
        ...(d.detailUrl !== undefined ? { detailUrl: d.detailUrl } : {}),
        revision,
        receivedAt: ctx.now.toISOString(),
        simulated: ctx.simulated,
      },
      { actor },
    );
    return { status: "procesado", outcome: revision === 1 ? "uso_registrado" : "uso_corregido" };
  }

  async report(tx: IntegracionesTx, d: NetopsData<"report.published">, ctx: DeliveryContext): Promise<ApplyOutcome> {
    if (!(await this.accounts.account(tx, d.customerExternalId))) return { status: "pendiente", outcome: "cliente_desconocido" };
    const key = and(eq(schema.technicalReports.accountId, d.customerExternalId), eq(schema.technicalReports.period, d.period));
    const [prev] = await tx.select().from(schema.technicalReports).where(key).for("update");
    if (prev && prev.url === d.url) return { status: "procesado", outcome: "informe_sin_cambio" };
    if (prev) {
      await tx.update(schema.technicalReports).set({ url: d.url, publishedAt: new Date(d.publishedAt), updatedAt: ctx.now, updatedBy: "netops" }).where(key);
    } else {
      await tx.insert(schema.technicalReports).values({
        accountId: d.customerExternalId,
        period: d.period,
        url: d.url,
        publishedAt: new Date(d.publishedAt),
        createdBy: "netops",
        updatedBy: "netops",
      });
    }
    await this.outbox.enqueue(
      tx,
      IntegracionInformeTecnicoPublicado,
      { accountId: d.customerExternalId, period: d.period, url: d.url, publishedAt: d.publishedAt, simulated: ctx.simulated },
      { actor },
    );
    return { status: "procesado", outcome: "informe_publicado" };
  }
}
