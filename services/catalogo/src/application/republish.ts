import {
  AddonActualizado,
  FlagCambiado,
  PlanActualizado,
  ProductoActualizado,
  PromocionActualizada,
  ReglaDescuentoActualizada,
} from "@vijor/events";
import type { OutboxWriter, Tx } from "@vijor/service-kit";

import { priceAt } from "../domain/pricing.js";
import * as schema from "../infrastructure/db/index.js";

import { republishServices } from "./services.service.js";

type CatalogoTx = Tx<typeof schema>;

/**
 * Emits the current state of every catalogue entity as `*.actualizado` events so
 * consumers can build or rebuild their read models (ventas PLAN_RM/PROMO_RM, the web).
 * Used by the seed and by `POST /api/v1/admin/republish`. Pure data → events; no side effects beyond the outbox.
 */
export async function republishAll(tx: CatalogoTx, outbox: OutboxWriter, at = new Date()): Promise<Record<string, number>> {
  const counts: Record<string, number> = { plans: 0, addons: 0, promotions: 0, rules: 0, flags: 0, products: 0 };

  const plans = await tx.query.plans.findMany({ with: { prices: true } });
  for (const p of plans) {
    const price = priceAt(p.prices, at);
    if (!price) continue;
    await outbox.enqueue(tx, PlanActualizado, {
      planCode: p.code,
      type: p.type,
      name: p.name,
      price: { amount: price, currency: "USD" },
      maxUsers: p.maxUsers,
      visitsIncluded: p.visitsIncluded,
      recommended: p.recommended,
      active: p.active,
      itbmsRate: Number(p.itbmsRate).toFixed(2),
      effectiveFrom: at.toISOString(),
    });
    counts["plans"]!++;
  }
  // A1 (D4, D5): the add-on price comes from its history (skipped when no version is in force) and carries billing
  for (const a of await tx.query.addons.findMany({ with: { prices: true } })) {
    const price = priceAt(a.prices, at);
    if (!price) continue;
    await outbox.enqueue(tx, AddonActualizado, {
      addonCode: a.code,
      name: a.name,
      price: { amount: price, currency: "USD" },
      active: a.active,
      billing: a.billing,
      effectiveFrom: at.toISOString(),
      pricing: a.pricing,
    });
    counts["addons"]!++;
  }
  for (const p of await tx.select().from(schema.promotions)) {
    await outbox.enqueue(tx, PromocionActualizada, {
      promoCode: p.code,
      kind: p.kind,
      cap: p.cap,
      used: p.used,
      startsAt: p.startsAt.toISOString(),
      endsAt: p.endsAt?.toISOString() ?? null,
      active: p.active,
      fallbackPrice: { amount: Number(p.fallbackPrice).toFixed(2), currency: "USD" },
    });
    counts["promotions"]!++;
  }
  for (const r of await tx.select().from(schema.discountRules)) {
    await outbox.enqueue(tx, ReglaDescuentoActualizada, {
      ruleCode: r.code,
      kind: r.kind,
      percent: Number(r.percent).toFixed(2),
      capPercent: r.capPercent === null ? null : Number(r.capPercent).toFixed(2),
      conditions: (r.conditions ?? {}) as Record<string, unknown>,
      active: r.active,
    });
    counts["rules"]!++;
  }
  for (const f of await tx.select().from(schema.contentFlags)) {
    await outbox.enqueue(tx, FlagCambiado, { flagKey: f.key, module: f.module, implemented: f.implemented });
    counts["flags"]!++;
  }
  for (const p of await tx.select().from(schema.products)) {
    await outbox.enqueue(tx, ProductoActualizado, { slug: p.slug, category: p.category, name: p.name, active: p.active });
    counts["products"]!++;
  }
  // A4 (Phase 9): the 2027 services and the carriers
  const a4 = await republishServices(tx, outbox, at);
  counts["services"] = a4.services;
  counts["carriers"] = a4.carriers;
  return counts;
}
