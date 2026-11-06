import { relations } from "drizzle-orm";

import { planPrices, plans } from "./schema.js";

export const plansRelations = relations(plans, ({ many }) => ({ prices: many(planPrices) }));
export const planPricesRelations = relations(planPrices, ({ one }) => ({
  plan: one(plans, { fields: [planPrices.planId], references: [plans.id] }),
}));
