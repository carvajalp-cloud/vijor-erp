import { Inject, Injectable, NotFoundException } from "@nestjs/common";
import { AddonActualizado } from "@vijor/events";
import { type AuthUser, DB, type Database, OutboxWriter } from "@vijor/service-kit";
import { and, asc, eq, isNull } from "drizzle-orm";

import { type AddonPricing, listPriceOf } from "../domain/catalog-data.js";
import { priceAt } from "../domain/pricing.js";
import * as schema from "../infrastructure/db/index.js";

type Db = Database<typeof schema>;

export type AddonBilling = "mensual" | "unico";

export interface AddonView {
  code: string;
  name: string;
  /** null when no version is in force, or always for a `cotizado` add-on (A2: no list price). */
  price: string | null;
  currency: "USD";
  billing: AddonBilling;
  active: boolean;
  /** A2 */
  pricing: AddonPricing;
}

export interface UpsertAddonInput {
  name: string;
  price: string;
  billing: AddonBilling;
  active: boolean;
  /** A2: omitted = keep the row's pricing (lista for a new add-on). A cotizado add-on always stores 0.00. */
  pricing?: AddonPricing | undefined;
}

/**
 * A1 (D4, D5): add-ons with price history, mirroring `PlansService.upsertPlan`.
 * A changed price closes the open version and opens a new one at "now" (no
 * future-dated versions, D1); `addons.price` stays as the mirror of the open version.
 */
@Injectable()
export class AddonsService {
  constructor(
    @Inject(DB) private readonly db: Db,
    @Inject(OutboxWriter) private readonly outbox: OutboxWriter,
  ) {}

  /** Active add-ons with the price in force at `at` (public: the site and the quoter read this). */
  async listAddons(at = new Date()): Promise<AddonView[]> {
    const rows = await this.db.query.addons.findMany({
      where: eq(schema.addons.active, true),
      with: { prices: true },
      orderBy: [asc(schema.addons.code)],
    });
    return rows.map((a) => this.toView(a, a.prices, at));
  }

  async getAddon(code: string, at = new Date()): Promise<AddonView> {
    const a = await this.db.query.addons.findFirst({ where: eq(schema.addons.code, code), with: { prices: true } });
    if (!a) throw new NotFoundException(`addon ${code} not found`);
    return this.toView(a, a.prices, at);
  }

  /** Creates or updates an add-on; a changed price versions it. Emits catalogo.addon.actualizado with billing and effectiveFrom. */
  async upsertAddon(code: string, input: UpsertAddonInput, actor: AuthUser | undefined): Promise<AddonView> {
    const now = new Date();
    const by = actor?.sub ?? "system";
    return this.db.transaction(async (tx) => {
      const existing = await tx.query.addons.findFirst({ where: eq(schema.addons.code, code), with: { prices: true } });
      const pricing: AddonPricing = input.pricing ?? existing?.pricing ?? "lista";
      // A2: a quoted add-on has no list price; its stored version stays the 0.00 placeholder
      const price = pricing === "cotizado" ? "0.00" : input.price;
      let addonId: string;
      if (existing) {
        addonId = existing.id;
        await tx
          .update(schema.addons)
          .set({ name: input.name, billing: input.billing, active: input.active, price, pricing, updatedAt: now, updatedBy: by })
          .where(eq(schema.addons.id, addonId));
      } else {
        const [created] = await tx
          .insert(schema.addons)
          .values({ code, name: input.name, price, billing: input.billing, pricing, active: input.active, createdBy: by, updatedBy: by })
          .returning({ id: schema.addons.id });
        addonId = created!.id;
      }
      const current = existing ? priceAt(existing.prices, now) : null;
      if (current !== price) {
        await tx
          .update(schema.addonPrices)
          .set({ effectiveTo: now })
          .where(and(eq(schema.addonPrices.addonId, addonId), isNull(schema.addonPrices.effectiveTo)));
        await tx.insert(schema.addonPrices).values({ addonId, price, effectiveFrom: now, createdBy: by });
      }
      const fresh = await tx.query.addons.findFirst({ where: eq(schema.addons.id, addonId), with: { prices: true } });
      const view = this.toView(fresh!, fresh!.prices, now);
      await this.outbox.enqueue(
        tx,
        AddonActualizado,
        {
          addonCode: view.code,
          name: view.name,
          price: { amount: view.price ?? price, currency: "USD" },
          active: view.active,
          billing: view.billing,
          effectiveFrom: now.toISOString(),
          pricing: view.pricing,
        },
        { actor: actor ? { kind: "user", id: actor.sub } : { kind: "system" } },
      );
      return view;
    });
  }

  private toView(
    a: typeof schema.addons.$inferSelect,
    prices: (typeof schema.addonPrices.$inferSelect)[],
    at: Date,
  ): AddonView {
    return { code: a.code, name: a.name, price: listPriceOf(a.pricing, priceAt(prices, at)), currency: "USD", billing: a.billing, active: a.active, pricing: a.pricing };
  }
}
