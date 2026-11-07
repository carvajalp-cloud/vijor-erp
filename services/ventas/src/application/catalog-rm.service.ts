import { Inject, Injectable } from "@nestjs/common";
import type { AddonActualizado, EventOf, PlanActualizado, PromocionActualizada, PromocionAgotada, ReglaDescuentoActualizada } from "@vijor/events";
import { DB, type Database, type Tx } from "@vijor/service-kit";
import { eq } from "drizzle-orm";

import type { AddonSnapshot, DiscountRuleSnapshot, PlanSnapshot, PromoSnapshot } from "../domain/quote.js";
import * as schema from "../infrastructure/db/index.js";

type Db = Database<typeof schema>;
export type VentasTx = Tx<typeof schema>;

/** PLAN_RM / ADDON_RM / PROMO_RM / DISCOUNT_RM: the catalogue as ventas knows it (data-model.md). Fed only by catalogo.* events. */
@Injectable()
export class CatalogRmService {
  constructor(@Inject(DB) private readonly db: Db) {}

  async applyPlan(tx: VentasTx, p: EventOf<typeof PlanActualizado>["payload"]) {
    const values = {
      type: p.type,
      name: p.name,
      price: p.price.amount,
      maxUsers: p.maxUsers,
      visitsIncluded: p.visitsIncluded,
      recommended: p.recommended,
      active: p.active,
      itbmsRate: p.itbmsRate,
      updatedAt: new Date(),
    };
    await tx.insert(schema.planRm).values({ code: p.planCode, ...values }).onConflictDoUpdate({ target: schema.planRm.code, set: values });
  }

  async applyAddon(tx: VentasTx, p: EventOf<typeof AddonActualizado>["payload"]) {
    const values = { name: p.name, price: p.price.amount, active: p.active, updatedAt: new Date() };
    await tx.insert(schema.addonRm).values({ code: p.addonCode, ...values }).onConflictDoUpdate({ target: schema.addonRm.code, set: values });
  }

  async applyPromo(tx: VentasTx, p: EventOf<typeof PromocionActualizada>["payload"]) {
    const values = {
      kind: p.kind,
      cap: p.cap,
      used: p.used,
      startsAt: new Date(p.startsAt),
      endsAt: p.endsAt ? new Date(p.endsAt) : null,
      active: p.active,
      fallbackPrice: p.fallbackPrice.amount,
      updatedAt: new Date(),
    };
    await tx.insert(schema.promoRm).values({ code: p.promoCode, ...values }).onConflictDoUpdate({ target: schema.promoRm.code, set: values });
  }

  async applyPromoExhausted(tx: VentasTx, p: EventOf<typeof PromocionAgotada>["payload"]) {
    const [row] = await tx.select().from(schema.promoRm).where(eq(schema.promoRm.code, p.promoCode));
    if (row) await tx.update(schema.promoRm).set({ used: Math.max(row.used, row.cap), updatedAt: new Date() }).where(eq(schema.promoRm.code, p.promoCode));
  }

  async applyRule(tx: VentasTx, p: EventOf<typeof ReglaDescuentoActualizada>["payload"]) {
    const values = { kind: p.kind, percent: p.percent, capPercent: p.capPercent, conditions: p.conditions, active: p.active, updatedAt: new Date() };
    await tx.insert(schema.discountRm).values({ code: p.ruleCode, ...values }).onConflictDoUpdate({ target: schema.discountRm.code, set: values });
  }

  // ── snapshots for the quoter ──────────────────────────────────────────────

  async plan(code: string): Promise<PlanSnapshot | undefined> {
    const [p] = await this.db.select().from(schema.planRm).where(eq(schema.planRm.code, code));
    if (!p || !p.active) return undefined;
    return { code: p.code, name: p.name, type: p.type, price: Number(p.price).toFixed(2), maxUsers: p.maxUsers, visitsIncluded: p.visitsIncluded, itbmsRate: Number(p.itbmsRate).toFixed(2) };
  }

  async plans(): Promise<PlanSnapshot[]> {
    const rows = await this.db.select().from(schema.planRm).where(eq(schema.planRm.active, true));
    return rows.map((p) => ({ code: p.code, name: p.name, type: p.type, price: Number(p.price).toFixed(2), maxUsers: p.maxUsers, visitsIncluded: p.visitsIncluded, itbmsRate: Number(p.itbmsRate).toFixed(2) }));
  }

  async addon(code: string): Promise<AddonSnapshot | undefined> {
    const [a] = await this.db.select().from(schema.addonRm).where(eq(schema.addonRm.code, code));
    return a && a.active ? { code: a.code, name: a.name, price: Number(a.price).toFixed(2) } : undefined;
  }

  async addons(): Promise<AddonSnapshot[]> {
    const rows = await this.db.select().from(schema.addonRm).where(eq(schema.addonRm.active, true));
    return rows.map((a) => ({ code: a.code, name: a.name, price: Number(a.price).toFixed(2) }));
  }

  async installationPromo(now = new Date()): Promise<PromoSnapshot | undefined> {
    const [p] = await this.db.select().from(schema.promoRm).where(eq(schema.promoRm.kind, "instalacion_gratis"));
    if (!p) return undefined;
    const available = p.active && p.startsAt <= now && (!p.endsAt || p.endsAt > now) && p.used < p.cap;
    return { code: p.code, kind: "instalacion_gratis", available, fallbackPrice: Number(p.fallbackPrice).toFixed(2) };
  }

  async comboRule(): Promise<DiscountRuleSnapshot | undefined> {
    const [r] = await this.db.select().from(schema.discountRm).where(eq(schema.discountRm.kind, "combo_internet"));
    return r ? { code: r.code, kind: "combo_internet", percent: Number(r.percent).toFixed(2), active: r.active } : undefined;
  }
}
