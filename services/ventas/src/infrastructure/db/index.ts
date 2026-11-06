import { relations } from "drizzle-orm";

import { leadEvents, leads, visitRequests } from "./schema.js";

export * from "./schema.js";

export const leadRelations = relations(leads, ({ many }) => ({ events: many(leadEvents), visitRequests: many(visitRequests) }));
export const leadEventRelations = relations(leadEvents, ({ one }) => ({ lead: one(leads, { fields: [leadEvents.leadId], references: [leads.id] }) }));
export const visitRequestRelations = relations(visitRequests, ({ one }) => ({
  lead: one(leads, { fields: [visitRequests.leadId], references: [leads.id] }),
}));
