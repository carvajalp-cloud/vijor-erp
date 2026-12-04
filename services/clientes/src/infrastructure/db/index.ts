import { relations } from "drizzle-orm";

import { accounts, contacts, contracts, renewals, sites } from "./schema.js";

export * from "./schema.js";

export const accountRelations = relations(accounts, ({ many }) => ({ contacts: many(contacts), sites: many(sites), contracts: many(contracts), renewals: many(renewals) }));
export const renewalRelations = relations(renewals, ({ one }) => ({ account: one(accounts, { fields: [renewals.accountId], references: [accounts.id] }) }));
export const contactRelations = relations(contacts, ({ one }) => ({ account: one(accounts, { fields: [contacts.accountId], references: [accounts.id] }) }));
export const siteRelations = relations(sites, ({ one }) => ({ account: one(accounts, { fields: [sites.accountId], references: [accounts.id] }) }));
export const contractRelations = relations(contracts, ({ one }) => ({ account: one(accounts, { fields: [contracts.accountId], references: [accounts.id] }) }));
