import { relations } from "drizzle-orm";

import {
  creditNoteLines,
  creditNotes,
  dunningSteps,
  invoiceLines,
  invoices,
  payments,
  refunds,
  subscriptionComponents,
  subscriptions,
  usageUserCounts,
} from "./schema.js";

/** `with:` queries (CONTRACT §4): subscription → components; invoice → lines, payments, credit notes, dunning steps. */
export const subscriptionRelations = relations(subscriptions, ({ many }) => ({ components: many(subscriptionComponents) }));
export const componentRelations = relations(subscriptionComponents, ({ one, many }) => ({
  subscription: one(subscriptions, { fields: [subscriptionComponents.subscriptionId], references: [subscriptions.id] }),
  counts: many(usageUserCounts),
}));
export const usageCountRelations = relations(usageUserCounts, ({ one }) => ({
  component: one(subscriptionComponents, { fields: [usageUserCounts.componentId], references: [subscriptionComponents.id] }),
}));
export const invoiceRelations = relations(invoices, ({ many }) => ({
  lines: many(invoiceLines),
  payments: many(payments),
  creditNotes: many(creditNotes),
  dunningSteps: many(dunningSteps),
}));
export const invoiceLineRelations = relations(invoiceLines, ({ one }) => ({
  invoice: one(invoices, { fields: [invoiceLines.invoiceId], references: [invoices.id] }),
}));
export const paymentRelations = relations(payments, ({ one }) => ({
  invoice: one(invoices, { fields: [payments.invoiceId], references: [invoices.id] }),
}));
export const creditNoteRelations = relations(creditNotes, ({ one, many }) => ({
  invoice: one(invoices, { fields: [creditNotes.invoiceId], references: [invoices.id] }),
  lines: many(creditNoteLines),
  refunds: many(refunds),
}));
export const creditNoteLineRelations = relations(creditNoteLines, ({ one }) => ({
  creditNote: one(creditNotes, { fields: [creditNoteLines.creditNoteId], references: [creditNotes.id] }),
}));
export const refundRelations = relations(refunds, ({ one }) => ({
  creditNote: one(creditNotes, { fields: [refunds.creditNoteId], references: [creditNotes.id] }),
  payment: one(payments, { fields: [refunds.paymentId], references: [payments.id] }),
}));
export const dunningStepRelations = relations(dunningSteps, ({ one }) => ({
  invoice: one(invoices, { fields: [dunningSteps.invoiceId], references: [invoices.id] }),
}));
