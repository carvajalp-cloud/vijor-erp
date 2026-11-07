import { Inject, Injectable, NotFoundException } from "@nestjs/common";
import { FlagCambiado, PlanActualizado } from "@vijor/events";
import { type AuthUser, DB, type Database, OutboxWriter } from "@vijor/service-kit";
import { and, asc, eq, isNull } from "drizzle-orm";

import { priceAt } from "../domain/pricing.js";
import * as schema from "../infrastructure/db/schema.js";

type Db = Database<typeof schema>;

export interface PlanView {
  code: string;
  type: "soporte" | "internet";
  name: string;
  /** A1 (D6): commercial definition (ERP, API); null when none. */
  description: string | null;
  price: string | null;
  currency: "USD";
  maxUsers: number;
  visitsIncluded: number;
  recommended: boolean;
  active: boolean;
  itbmsRate: string;
}

export interface UpsertPlanInput {
  type: "soporte" | "internet";
  name: string;
  price: string;
  maxUsers: number;
  visitsIncluded: number;
  recommended: boolean;
  active: boolean;
  itbmsRate?: string;
  effectiveFrom?: Date;
  /** A1: omitted = unchanged; null clears. */
  description?: string | null | undefined;
}

@Injectable()
export class PlansService {
  constructor(
    @Inject(DB) private readonly db: Db,
    @Inject(OutboxWriter) private readonly outbox: OutboxWriter,
  ) {}

  async listPlans(at = new Date()): Promise<PlanView[]> {
    const rows = await this.db.query.plans.findMany({
      where: eq(schema.plans.active, true),
      with: { prices: true },
      orderBy: [asc(schema.plans.type), asc(schema.plans.maxUsers)],
    });
    return rows.map((p) => this.toView(p, p.prices, at));
  }

  async getPlan(code: string, at = new Date()): Promise<PlanView> {
    const p = await this.db.query.plans.findFirst({ where: eq(schema.plans.code, code), with: { prices: true } });
    if (!p) throw new NotFoundException(`plan ${code} not found`);
    return this.toView(p, p.prices, at);
  }

  /** Creates or updates a plan; a changed price closes the current version and opens a new one. Emits catalogo.plan.actualizado. */
  async upsertPlan(code: string, input: UpsertPlanInput, actor: AuthUser | undefined): Promise<PlanView> {
    const effectiveFrom = input.effectiveFrom ?? new Date();
    const by = actor?.sub ?? "system";
    return this.db.transaction(async (tx) => {
      const existing = await tx.query.plans.findFirst({ where: eq(schema.plans.code, code), with: { prices: true } });
      let planId: string;
      if (existing) {
        planId = existing.id;
        await tx
          .update(schema.plans)
          .set({
            type: input.type,
            name: input.name,
            ...(input.description !== undefined ? { description: input.description } : {}),
            maxUsers: input.maxUsers,
            visitsIncluded: input.visitsIncluded,
            recommended: input.recommended,
            active: input.active,
            itbmsRate: input.itbmsRate ?? existing.itbmsRate,
            updatedAt: new Date(),
            updatedBy: by,
          })
          .where(eq(schema.plans.id, planId));
      } else {
        const [created] = await tx
          .insert(schema.plans)
          .values({
            code,
            type: input.type,
            name: input.name,
            description: input.description ?? null,
            maxUsers: input.maxUsers,
            visitsIncluded: input.visitsIncluded,
            recommended: input.recommended,
            active: input.active,
            itbmsRate: input.itbmsRate ?? "0.0700",
            createdBy: by,
            updatedBy: by,
          })
          .returning({ id: schema.plans.id });
        planId = created!.id;
      }
      const current = existing ? priceAt(existing.prices, effectiveFrom) : null;
      if (current !== input.price) {
        await tx
          .update(schema.planPrices)
          .set({ effectiveTo: effectiveFrom })
          .where(and(eq(schema.planPrices.planId, planId), isNull(schema.planPrices.effectiveTo)));
        await tx.insert(schema.planPrices).values({ planId, price: input.price, effectiveFrom, createdBy: by });
      }
      const fresh = await tx.query.plans.findFirst({ where: eq(schema.plans.id, planId), with: { prices: true } });
      const view = this.toView(fresh!, fresh!.prices, effectiveFrom);
      await this.outbox.enqueue(
        tx,
        PlanActualizado,
        {
          planCode: view.code,
          type: view.type,
          name: view.name,
          price: { amount: view.price ?? input.price, currency: "USD" },
          maxUsers: view.maxUsers,
          visitsIncluded: view.visitsIncluded,
          recommended: view.recommended,
          active: view.active,
          itbmsRate: view.itbmsRate,
          effectiveFrom: effectiveFrom.toISOString(),
        },
        { actor: actor ? { kind: "user", id: actor.sub } : { kind: "system" } },
      );
      return view;
    });
  }

  async listFlags() {
    return this.db.query.contentFlags.findMany({ orderBy: [asc(schema.contentFlags.module), asc(schema.contentFlags.key)] });
  }

  /** The golden rule switch. Emits catalogo.flag.cambiado so the site revalidates. */
  async setFlag(key: string, implemented: boolean, actor: AuthUser | undefined) {
    return this.db.transaction(async (tx) => {
      const [row] = await tx
        .update(schema.contentFlags)
        .set({ implemented, updatedAt: new Date(), updatedBy: actor?.sub ?? "system" })
        .where(eq(schema.contentFlags.key, key))
        .returning();
      if (!row) throw new NotFoundException(`flag ${key} not found`);
      await this.outbox.enqueue(tx, FlagCambiado, { flagKey: row.key, module: row.module, implemented: row.implemented });
      return row;
    });
  }

  async listPromotions() {
    return this.db.query.promotions.findMany({ where: eq(schema.promotions.active, true) });
  }

  private toView(
    p: typeof schema.plans.$inferSelect,
    prices: (typeof schema.planPrices.$inferSelect)[],
    at: Date,
  ): PlanView {
    return {
      code: p.code,
      type: p.type,
      name: p.name,
      description: p.description,
      price: priceAt(prices, at),
      currency: "USD",
      maxUsers: p.maxUsers,
      visitsIncluded: p.visitsIncluded,
      recommended: p.recommended,
      active: p.active,
      itbmsRate: Number(p.itbmsRate).toFixed(2),
    };
  }
}
