import { boolean, jsonb, pgTable, primaryKey, text, timestamp, uniqueIndex, uuid } from "drizzle-orm/pg-core";

const ts = (name: string) => timestamp(name, { withTimezone: true });

const stamps = {
  tenantId: text("tenant_id").notNull().default("vijor"),
  createdAt: ts("created_at").notNull().defaultNow(),
  updatedAt: ts("updated_at").notNull().defaultNow(),
};

/**
 * GRAPH_MODE=simulated only (dev/test): the fake Microsoft directory (CONTRACT §7.2, §19 M6). Re-exported by
 * clientes' `src/infrastructure/db/schema.ts`, so it migrates with the service. `user_principal_name` is stored lower case.
 */
export const m365SimDirectory = pgTable(
  "m365_sim_directory",
  {
    msTenantId: uuid("ms_tenant_id").notNull(),
    userId: text("user_id").notNull(),
    userPrincipalName: text("user_principal_name").notNull(),
    displayName: text("display_name").notNull(),
    accountEnabled: boolean("account_enabled").notNull(),
    skuIds: jsonb("sku_ids").$type<string[]>().notNull().default([]),
    directoryRoles: jsonb("directory_roles").$type<string[]>().notNull().default([]),
    ...stamps,
  },
  (t) => [primaryKey({ columns: [t.msTenantId, t.userId] }), uniqueIndex("m365_sim_upn_uq").on(t.msTenantId, t.userPrincipalName)],
);

export type SimDirectoryRow = typeof m365SimDirectory.$inferSelect;
