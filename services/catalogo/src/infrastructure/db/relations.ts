import { relations } from "drizzle-orm";

import { addonPrices, addons, planPrices, plans, servicePrices, services } from "./schema.js";

export const plansRelations = relations(plans, ({ many }) => ({ prices: many(planPrices) }));
export const planPricesRelations = relations(planPrices, ({ one }) => ({
  plan: one(plans, { fields: [planPrices.planId], references: [plans.id] }),
}));

// A1 (D4): add-on price history
export const addonsRelations = relations(addons, ({ many }) => ({ prices: many(addonPrices) }));
export const addonPricesRelations = relations(addonPrices, ({ one }) => ({
  addon: one(addons, { fields: [addonPrices.addonId], references: [addons.id] }),
}));

// A4 (Phase 9): service price history
export const servicesRelations = relations(services, ({ many }) => ({ prices: many(servicePrices) }));
export const servicePricesRelations = relations(servicePrices, ({ one }) => ({
  service: one(services, { fields: [servicePrices.serviceId], references: [services.id] }),
}));