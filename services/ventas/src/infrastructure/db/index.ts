import { relations } from "drizzle-orm";

import { contracts, leadActivities, leadEvents, leads, projectProposals, quotes, signatureEvents, visitRequests } from "./schema.js";

export * from "./schema.js";

export const leadRelations = relations(leads, ({ many }) => ({
  events: many(leadEvents),
  visitRequests: many(visitRequests),
  quotes: many(quotes),
  contracts: many(contracts),
  activities: many(leadActivities),
  proposals: many(projectProposals),
}));
export const leadActivityRelations = relations(leadActivities, ({ one }) => ({ lead: one(leads, { fields: [leadActivities.leadId], references: [leads.id] }) }));
export const projectProposalRelations = relations(projectProposals, ({ one }) => ({ lead: one(leads, { fields: [projectProposals.leadId], references: [leads.id] }) }));
export const leadEventRelations = relations(leadEvents, ({ one }) => ({ lead: one(leads, { fields: [leadEvents.leadId], references: [leads.id] }) }));
export const visitRequestRelations = relations(visitRequests, ({ one }) => ({
  lead: one(leads, { fields: [visitRequests.leadId], references: [leads.id] }),
}));
export const quoteRelations = relations(quotes, ({ one }) => ({
  lead: one(leads, { fields: [quotes.leadId], references: [leads.id] }),
  contract: one(contracts, { fields: [quotes.id], references: [contracts.quoteId] }),
}));
export const contractRelations = relations(contracts, ({ one, many }) => ({
  lead: one(leads, { fields: [contracts.leadId], references: [leads.id] }),
  quote: one(quotes, { fields: [contracts.quoteId], references: [quotes.id] }),
  signatures: many(signatureEvents),
}));
export const signatureEventRelations = relations(signatureEvents, ({ one }) => ({
  contract: one(contracts, { fields: [signatureEvents.contractId], references: [contracts.id] }),
}));
