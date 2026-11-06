import { relations } from "drizzle-orm";

import { techSlots, technicians, visits } from "./schema.js";

export * from "./schema.js";

export const technicianRelations = relations(technicians, ({ many }) => ({ slots: many(techSlots) }));
export const techSlotRelations = relations(techSlots, ({ one }) => ({
  technician: one(technicians, { fields: [techSlots.technicianId], references: [technicians.id] }),
  visit: one(visits, { fields: [techSlots.id], references: [visits.slotId] }),
}));
export const visitRelations = relations(visits, ({ one }) => ({
  slot: one(techSlots, { fields: [visits.slotId], references: [techSlots.id] }),
}));
