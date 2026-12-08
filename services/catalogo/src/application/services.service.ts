import { BadRequestException, Inject, Injectable, NotFoundException } from "@nestjs/common";
import { OperadorActualizado, ServicioActualizado } from "@vijor/events";
import { type AuthUser, DB, type Database, OutboxWriter, type Tx } from "@vijor/service-kit";
import { Decimal } from "decimal.js";
import { and, asc, eq, isNull } from "drizzle-orm";

import { type ChargeType, type ServicePricing, type ServiceUnit, checkServiceParams, serviceListPrice, serviceVersionChanged } from "../domain/services-data.js";
import * as schema from "../infrastructure/db/index.js";

type Db = Database<typeof schema>;
type CatalogoTx = Tx<typeof schema>;
type ServiceRow = typeof schema.services.$inferSelect & { prices: (typeof schema.servicePrices.$inferSelect)[] };

/** Public view: no internal cost, no parameters other than the ones a salesperson sees. */
export interface ServiceView {
  code: string;
  name: string;
  summary: string;
  unit: ServiceUnit;
  chargeType: ChargeType;
  pricing: ServicePricing;
  /** null for Internet Vijor (cost + margin) or when no version is in force */
  price: string | null;
  minQty: number;
  sortOrder: number;
  itbmsRate: string;
  active: boolean;
}

export interface ServiceAdminView extends ServiceView {
  internalCost: string | null;
  params: Record<string, string>;
  versions: { price: string; internalCost: string; params: Record<string, string>; effectiveFrom: string; effectiveTo: string | null }[];
}

export interface UpsertServiceInput {
  name: string;
  summary: string;
  unit: ServiceUnit;
  chargeType: ChargeType;
  pricing: ServicePricing;
  price: string;
  internalCost: string;
  minQty: number;
  params: Record<string, string>;
  sortOrder: number;
  active: boolean;
}

export interface CarrierView {
  code: string;
  name: string;
  resaleAgreementInForce: boolean;
  agreementRef: string | null;
  expiresOn: string | null;
  active: boolean;
}

export type UpsertCarrierInput = Omit<CarrierView, "code">;

const openVersion = (r: ServiceRow, at: Date) =>
  r.prices
    .filter((v) => v.effectiveFrom <= at && (!v.effectiveTo || v.effectiveTo > at))
    .sort((a, b) => b.effectiveFrom.getTime() - a.effectiveFrom.getTime())[0] ?? null;
const fix = (s: string) => new Decimal(s).toFixed(2);

/**
 * A4 (Phase 9, ADR-0018): the 2027 services and the carriers. A change of price, internal cost or parameter closes the
 * open version and opens a new one at "now" (A1: no future-dated versions). Every save emits its event; the seed and
 * `POST /admin/republish` re-emit everything.
 */
@Injectable()
export class ServicesService {
  constructor(
    @Inject(DB) private readonly db: Db,
    @Inject(OutboxWriter) private readonly outbox: OutboxWriter,
  ) {}

  async list(at = new Date()): Promise<ServiceView[]> {
    const rows = await this.db.query.services.findMany({ where: eq(schema.services.active, true), with: { prices: true }, orderBy: [asc(schema.services.sortOrder)] });
    return rows.map((r) => this.toView(r, at));
  }

  async listAdmin(at = new Date()): Promise<ServiceAdminView[]> {
    const rows = await this.db.query.services.findMany({ with: { prices: true }, orderBy: [asc(schema.services.sortOrder)] });
    return rows.map((r) => this.toAdminView(r, at));
  }

  async upsert(code: string, input: UpsertServiceInput, actor: AuthUser | undefined): Promise<ServiceAdminView> {
    const bad = checkServiceParams(code, input.params);
    if (bad) throw new BadRequestException({ code: "parametros_invalidos", message: bad });
    if (code === "instalacion" && new Decimal(input.price).lt(input.params["INSTALLATION_FLOOR"] ?? "0"))
      throw new BadRequestException({ code: "instalacion_bajo_piso", message: "La instalación nunca baja de su piso." });
    const price = input.pricing === "costo_mas_margen" ? "0.00" : input.price;
    const now = new Date();
    const by = actor?.sub ?? "system";
    return this.db.transaction(async (tx) => {
      const existing = await tx.query.services.findFirst({ where: eq(schema.services.code, code), with: { prices: true } });
      const row = { name: input.name, summary: input.summary, unit: input.unit, chargeType: input.chargeType, pricing: input.pricing, minQty: input.minQty, sortOrder: input.sortOrder, active: input.active };
      let serviceId: string;
      if (existing) {
        serviceId = existing.id;
        await tx.update(schema.services).set({ ...row, updatedAt: now, updatedBy: by }).where(eq(schema.services.id, serviceId));
      } else {
        const [created] = await tx.insert(schema.services).values({ code, ...row, createdBy: by, updatedBy: by }).returning({ id: schema.services.id });
        serviceId = created!.id;
      }
      const open = existing ? openVersion(existing, now) : null;
      if (serviceVersionChanged(open ? { price: open.price, internalCost: open.internalCost, params: open.params } : null, { price, internalCost: input.internalCost, params: input.params })) {
        await tx
          .update(schema.servicePrices)
          .set({ effectiveTo: now })
          .where(and(eq(schema.servicePrices.serviceId, serviceId), isNull(schema.servicePrices.effectiveTo)));
        await tx.insert(schema.servicePrices).values({ serviceId, price, internalCost: input.internalCost, params: input.params, effectiveFrom: now, createdBy: by });
      }
      const fresh = (await tx.query.services.findFirst({ where: eq(schema.services.id, serviceId), with: { prices: true } }))!;
      await this.emit(tx, fresh, now, actor);
      return this.toAdminView(fresh, now);
    });
  }

  async listCarriers(): Promise<CarrierView[]> {
    const rows = await this.db.select().from(schema.carriers).orderBy(asc(schema.carriers.name));
    return rows.map(toCarrierView);
  }

  async upsertCarrier(code: string, input: UpsertCarrierInput, actor: AuthUser | undefined): Promise<CarrierView> {
    const by = actor?.sub ?? "system";
    const now = new Date();
    return this.db.transaction(async (tx) => {
      const [row] = await tx
        .insert(schema.carriers)
        .values({ code, ...input, createdBy: by, updatedBy: by })
        .onConflictDoUpdate({ target: [schema.carriers.tenantId, schema.carriers.code], set: { ...input, updatedAt: now, updatedBy: by } })
        .returning();
      const view = toCarrierView(row!);
      await this.outbox.enqueue(tx, OperadorActualizado, { carrierCode: view.code, ...input }, { actor: actor ? { kind: "user", id: actor.sub } : { kind: "system" } });
      return view;
    });
  }

  async getCarrier(code: string): Promise<CarrierView> {
    const row = await this.db.query.carriers.findFirst({ where: eq(schema.carriers.code, code) });
    if (!row) throw new NotFoundException(`carrier ${code} not found`);
    return toCarrierView(row);
  }

  /** Emits catalogo.servicio.actualizado for the version in force (skipped when none). */
  async emit(tx: CatalogoTx, r: ServiceRow, at: Date, actor?: AuthUser): Promise<boolean> {
    const v = openVersion(r, at);
    if (!v) return false;
    await this.outbox.enqueue(
      tx,
      ServicioActualizado,
      {
        serviceCode: r.code,
        name: r.name,
        summary: r.summary,
        unit: r.unit,
        chargeType: r.chargeType,
        pricing: r.pricing,
        price: { amount: fix(v.price), currency: "USD" },
        internalCost: { amount: fix(v.internalCost), currency: "USD" },
        minQty: r.minQty,
        params: v.params,
        sort: r.sortOrder,
        active: r.active,
        itbmsRate: Number(r.itbmsRate).toFixed(2),
        effectiveFrom: v.effectiveFrom.toISOString(),
      },
      { actor: actor ? { kind: "user", id: actor.sub } : { kind: "system" } },
    );
    return true;
  }

  private toView(r: ServiceRow, at: Date): ServiceView {
    const v = openVersion(r, at);
    return {
      code: r.code,
      name: r.name,
      summary: r.summary,
      unit: r.unit,
      chargeType: r.chargeType,
      pricing: r.pricing,
      price: serviceListPrice(r.pricing, v ? fix(v.price) : null),
      minQty: r.minQty,
      sortOrder: r.sortOrder,
      itbmsRate: Number(r.itbmsRate).toFixed(2),
      active: r.active,
    };
  }

  private toAdminView(r: ServiceRow, at: Date): ServiceAdminView {
    const v = openVersion(r, at);
    return {
      ...this.toView(r, at),
      internalCost: v ? fix(v.internalCost) : null,
      params: v?.params ?? {},
      versions: [...r.prices]
        .sort((a, b) => b.effectiveFrom.getTime() - a.effectiveFrom.getTime())
        .map((p) => ({ price: fix(p.price), internalCost: fix(p.internalCost), params: p.params, effectiveFrom: p.effectiveFrom.toISOString(), effectiveTo: p.effectiveTo?.toISOString() ?? null })),
    };
  }
}

function toCarrierView(c: typeof schema.carriers.$inferSelect): CarrierView {
  return { code: c.code, name: c.name, resaleAgreementInForce: c.resaleAgreementInForce, agreementRef: c.agreementRef, expiresOn: c.expiresOn, active: c.active };
}

/** Republish (seed, admin): every service with a version in force and every carrier. */
export async function republishServices(tx: CatalogoTx, outbox: OutboxWriter, at: Date): Promise<{ services: number; carriers: number }> {
  const svc = new ServicesService(tx as unknown as Db, outbox);
  let services = 0;
  for (const r of await tx.query.services.findMany({ with: { prices: true } })) if (await svc.emit(tx, r, at)) services++;
  const carriers = await tx.select().from(schema.carriers);
  for (const c of carriers) {
    const v = toCarrierView(c);
    await outbox.enqueue(tx, OperadorActualizado, { carrierCode: v.code, name: v.name, resaleAgreementInForce: v.resaleAgreementInForce, agreementRef: v.agreementRef, expiresOn: v.expiresOn, active: v.active });
  }
  return { services, carriers: carriers.length };
}
