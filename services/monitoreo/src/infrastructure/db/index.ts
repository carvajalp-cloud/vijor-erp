import { relations } from "drizzle-orm";

import { agents, alerts, backupStatus, linkIncidents, linkMonitors } from "./schema.js";

export * from "./schema.js";

/** CONTRACT §5.2: agents ↔ alerts (many), agents ↔ backupStatus (one), linkMonitors ↔ linkIncidents (many). */
export const agentRelations = relations(agents, ({ many, one }) => ({
  alerts: many(alerts),
  backup: one(backupStatus),
}));
export const alertRelations = relations(alerts, ({ one }) => ({
  agent: one(agents, { fields: [alerts.agentId], references: [agents.id] }),
}));
export const backupStatusRelations = relations(backupStatus, ({ one }) => ({
  agent: one(agents, { fields: [backupStatus.agentId], references: [agents.id] }),
}));
export const linkMonitorRelations = relations(linkMonitors, ({ many }) => ({
  incidents: many(linkIncidents),
}));
export const linkIncidentRelations = relations(linkIncidents, ({ one }) => ({
  monitor: one(linkMonitors, { fields: [linkIncidents.monitorId], references: [linkMonitors.id] }),
}));
