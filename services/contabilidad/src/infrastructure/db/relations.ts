import { relations } from "drizzle-orm";

import { chartAccounts, journalEntries, journalLines, sourceDocuments } from "./schema.js";

/** Logical relations for relational queries; every query still filters `tenant_id`. */
export const journalEntriesRelations = relations(journalEntries, ({ many, one }) => ({
  lines: many(journalLines),
  sourceDocument: one(sourceDocuments, { fields: [journalEntries.sourceDocumentId], references: [sourceDocuments.id] }),
}));

export const journalLinesRelations = relations(journalLines, ({ one }) => ({
  entry: one(journalEntries, { fields: [journalLines.entryId], references: [journalEntries.id] }),
  account: one(chartAccounts, { fields: [journalLines.accountId], references: [chartAccounts.id] }),
}));

export const sourceDocumentsRelations = relations(sourceDocuments, ({ many }) => ({
  entries: many(journalEntries),
}));
