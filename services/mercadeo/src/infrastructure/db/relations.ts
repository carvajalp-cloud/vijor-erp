import { relations } from "drizzle-orm";

import { campaignMessages, campaignRecipients, campaigns, consentEvents, contactPoints, enrollments, sequences } from "./schema.js";

/**
 * Logical relations of the tables mercadeo writes itself (read models have none: they arrive from different streams in
 * any order, §3.7). Every query still filters `tenant_id`.
 */
export const contactPointsRelations = relations(contactPoints, ({ many }) => ({
  history: many(consentEvents),
}));

export const consentEventsRelations = relations(consentEvents, ({ one }) => ({
  contactPoint: one(contactPoints, { fields: [consentEvents.contactPointId], references: [contactPoints.id] }),
}));

export const campaignsRelations = relations(campaigns, ({ many }) => ({
  messages: many(campaignMessages),
  recipients: many(campaignRecipients),
}));

export const campaignMessagesRelations = relations(campaignMessages, ({ one }) => ({
  campaign: one(campaigns, { fields: [campaignMessages.campaignId], references: [campaigns.id] }),
}));

export const campaignRecipientsRelations = relations(campaignRecipients, ({ one }) => ({
  campaign: one(campaigns, { fields: [campaignRecipients.campaignId], references: [campaigns.id] }),
  contactPoint: one(contactPoints, { fields: [campaignRecipients.contactPointId], references: [contactPoints.id] }),
}));

export const sequencesRelations = relations(sequences, ({ many }) => ({
  enrollments: many(enrollments),
}));

export const enrollmentsRelations = relations(enrollments, ({ one }) => ({
  sequence: one(sequences, { fields: [enrollments.sequenceId], references: [sequences.id] }),
}));
