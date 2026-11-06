// Kit tables (outbox, inbox, webhook_inbox, audit_log) migrate with this module's tables.
export * from "@vijor/service-kit/schema";

// Add this module's tables here. Every table carries tenant_id, created_at, updated_at (+ created_by/updated_by).
// import { pgTable, text, timestamp, uuid } from "drizzle-orm/pg-core";
