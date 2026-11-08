import { relations } from "drizzle-orm";

import { accountRm, contractRm, monthlyReports } from "./schema.js";

/**
 * Logical relations only (no foreign keys: read models arrive from different streams in any order, §3.7).
 * Used by relational queries; every query still filters `tenant_id`.
 */
export const accountRmRelations = relations(accountRm, ({ many }) => ({
  contracts: many(contractRm),
  reports: many(monthlyReports),
}));

export const contractRmRelations = relations(contractRm, ({ one }) => ({
  account: one(accountRm, { fields: [contractRm.accountId], references: [accountRm.accountId] }),
}));

export const monthlyReportsRelations = relations(monthlyReports, ({ one }) => ({
  account: one(accountRm, { fields: [monthlyReports.accountId], references: [accountRm.accountId] }),
}));
