import { relations } from "drizzle-orm";

import { addonPrices, addons, planPrices, plans } from "./schema.js";

export const plansRelations = relations(plans, ({ many }) => ({ prices: many(planPrices) }));
export const planPricesRelations = relations(planPrices, ({ one }) => ({
  plan: one(plans, { fields: [planPrices.planId], references: [plans.id] }),
}));

// A1 (D4): add-on price history
export const addonsRelations = relations(addons, ({ many }) => ({ prices: many(addonPrices) }));
export const addonPricesRelations = relations(addonPrices, ({ one }) => ({
  addon: one(addons, { fields: [addonPrices.addonId], references: [addons.id] }),
}));
