import { relations } from "drizzle-orm";

import { conversations, messages } from "./schema.js";

export * from "./schema.js";

export const conversationRelations = relations(conversations, ({ many }) => ({ messages: many(messages) }));
export const messageRelations = relations(messages, ({ one }) => ({
  conversation: one(conversations, { fields: [messages.conversationId], references: [conversations.id] }),
}));
