import { Inject, Injectable } from "@nestjs/common";
import type { EventOf, OperadorActualizado, ServiceCode, ServicioActualizado } from "@vijor/events";
import { DB, type Database } from "@vijor/service-kit";
import { asc, eq } from "drizzle-orm";

import type { CarrierEntry, ServiceCatalogue, ServiceCatalogueEntry } from "../domain/serviceProposal.js";
import * as schema from "../infrastructure/db/index.js";

import type { VentasTx } from "./catalog-rm.service.js";

type Db = Database<typeof schema>;

/** Panamá date (UTC−5 all year) as YYYY-MM-DD. */
export function panamaDate(now: Date): string {
  return new Date(now.getTime() - 5 * 3_600_000).toISOString().slice(0, 10);
}

/**
 * A4 (Phase 9): SERVICE_RM and CARRIER_RM, fed only by catalogo.servicio.actualizado / catalogo.operador.actualizado.
 * A service version older than the stored one never overwrites it (replays, republish out of order).
 */
@Injectable()
export class ServiceCatalogRmService {
  constructor(@Inject(DB) private readonly db: Db) {}

  async applyService(tx: VentasTx, p: EventOf<typeof ServicioActualizado>["payload"]) {
    const effectiveFrom = new Date(p.effectiveFrom);
    const [current] = await tx.select({ effectiveFrom: schema.serviceRm.effectiveFrom }).from(schema.serviceRm).where(eq(schema.serviceRm.code, p.serviceCode));
    if (current && current.effectiveFrom > effectiveFrom) return;
    const values = {
      name: p.name,
      summary: p.summary,
      unit: p.unit,
      chargeType: p.chargeType,
      pricing: p.pricing,
      price: p.price.amount,
      internalCost: p.internalCost.amount,
      minQty: p.minQty,
      params: p.params,
      sortOrder: p.sort,
      active: p.active,
      itbmsRate: p.itbmsRate,
      effectiveFrom,
      updatedAt: new Date(),
    };
    await tx.insert(schema.serviceRm).values({ code: p.serviceCode, ...values }).onConflictDoUpdate({ target: schema.serviceRm.code, set: values });
  }

  async applyCarrier(tx: VentasTx, p: EventOf<typeof OperadorActualizado>["payload"]) {
    const values = { name: p.name, resaleAgreementInForce: p.resaleAgreementInForce, agreementRef: p.agreementRef, expiresOn: p.expiresOn, active: p.active, updatedAt: new Date() };
    await tx.insert(schema.carrierRm).values({ code: p.carrierCode, ...values }).onConflictDoUpdate({ target: schema.carrierRm.code, set: values });
  }

  /** The snapshot the domain prices with (internal costs included: never returned to a non-admin as such). */
  async catalogue(now: Date, tx: VentasTx | Db = this.db): Promise<ServiceCatalogue> {
    const rows = await tx.select().from(schema.serviceRm).orderBy(asc(schema.serviceRm.sortOrder));
    const carriers = await tx.select().from(schema.carrierRm).orderBy(asc(schema.carrierRm.name));
    const services: ServiceCatalogueEntry[] = rows.map((r) => ({
      code: r.code as ServiceCode,
      name: r.name,
      summary: r.summary,
      unit: r.unit,
      chargeType: r.chargeType,
      pricing: r.pricing,
      price: Number(r.price).toFixed(2),
      internalCost: Number(r.internalCost).toFixed(2),
      minQty: r.minQty,
      params: r.params,
      active: r.active,
    }));
    const rate = rows.find((r) => r.code === "vigilado")?.itbmsRate ?? rows[0]?.itbmsRate ?? "0.07";
    return {
      services,
      carriers: carriers.map((c): CarrierEntry => ({ code: c.code, name: c.name, resaleAgreementInForce: c.resaleAgreementInForce, expiresOn: c.expiresOn, active: c.active })),
      itbmsRate: Number(rate).toFixed(2),
      today: panamaDate(now),
    };
  }
}
