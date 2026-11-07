import { relations } from "drizzle-orm";

import { techSlots, technicians, ticketEvents, tickets, visitPhotos, visits } from "./schema.js";

export * from "./schema.js";

export const technicianRelations = relations(technicians, ({ many }) => ({ slots: many(techSlots) }));
export const techSlotRelations = relations(techSlots, ({ one }) => ({
  technician: one(technicians, { fields: [techSlots.technicianId], references: [technicians.id] }),
  visit: one(visits, { fields: [techSlots.id], references: [visits.slotId] }),
}));
export const ticketRelations = relations(tickets, ({ many, one }) => ({
  events: many(ticketEvents),
  visits: many(visits),
  assignee: one(technicians, { fields: [tickets.assigneeId], references: [technicians.id] }),
}));
export const ticketEventRelations = relations(ticketEvents, ({ one }) => ({
  ticket: one(tickets, { fields: [ticketEvents.ticketId], references: [tickets.id] }),
}));
export const visitRelations = relations(visits, ({ one, many }) => ({
  slot: one(techSlots, { fields: [visits.slotId], references: [techSlots.id] }),
  ticket: one(tickets, { fields: [visits.ticketId], references: [tickets.id] }),
  technician: one(technicians, { fields: [visits.technicianId], references: [technicians.id] }),
  photos: many(visitPhotos),
}));
export const visitPhotoRelations = relations(visitPhotos, ({ one }) => ({
  visit: one(visits, { fields: [visitPhotos.visitId], references: [visits.id] }),
}));
