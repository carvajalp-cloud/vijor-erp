import { Inject, Injectable, NotFoundException } from "@nestjs/common";
import { AddonActualizado } from "@vijor/events";
import { type AuthUser, DB, type Database, OutboxWriter } from "@vijor/service-kit";
import { and, asc, eq, isNull } from "drizzle-orm";

import { priceAt } from "../domain/pricing.js";
import * as schema from "../infrastructure/db/index.js";

type Db = Database<typeof schema>;

export type AddonBilling = "mensual" | "unico";

export interface AddonView {
  code: string;
  name: string;
  price: string | null;
  currency: "USD";
  billing: AddonBilling;
  active: boolean;
}

export interface UpsertAddonInput {
  name: string;
  price: string;
  billing: AddonBilling;
  active: boolean;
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
      let addonId: string;
      if (existing) {
        addonId = existing.id;
        await tx
          .update(schema.addons)
          .set({ name: input.name, billing: input.billing, active: input.active, price: input.price, updatedAt: now, updatedBy: by })
          .where(eq(schema.addons.id, addonId));
      } else {
        const [created] = await tx
          .insert(schema.addons)
          .values({ code, name: input.name, price: input.price, billing: input.billing, active: input.active, createdBy: by, updatedBy: by })
          .returning({ id: schema.addons.id });
        addonId = created!.id;
      }
      const current = existing ? priceAt(existing.prices, now) : null;
      if (current !== input.price) {
        await tx
          .update(schema.addonPrices)
          .set({ effectiveTo: now })
          .where(and(eq(schema.addonPrices.addonId, addonId), isNull(schema.addonPrices.effectiveTo)));
        await tx.insert(schema.addonPrices).values({ addonId, price: input.price, effectiveFrom: now, createdBy: by });
      }
      const fresh = await tx.query.addons.findFirst({ where: eq(schema.addons.id, addonId), with: { prices: true } });
      const view = this.toView(fresh!, fresh!.prices, now);
      await this.outbox.enqueue(
        tx,
        AddonActualizado,
        {
          addonCode: view.code,
          name: view.name,
          price: { amount: view.price ?? input.price, currency: "USD" },
          active: view.active,
          billing: view.billing,
          effectiveFrom: now.toISOString(),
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
    return { code: a.code, name: a.name, price: priceAt(prices, at), currency: "USD", billing: a.billing, active: a.active };
  }
}
