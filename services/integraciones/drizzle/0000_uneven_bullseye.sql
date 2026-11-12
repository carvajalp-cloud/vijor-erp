CREATE TABLE "access_records" (
	"access_id" text PRIMARY KEY NOT NULL,
	"account_id" uuid NOT NULL,
	"at" timestamp with time zone NOT NULL,
	"technician_id" text NOT NULL,
	"technician_name" text,
	"device" text NOT NULL,
	"action" text NOT NULL,
	"action_raw" text NOT NULL,
	"tenant_id" text DEFAULT 'vijor' NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	"created_by" text,
	"updated_by" text
);
--> statement-breakpoint
CREATE TABLE "account_rm" (
	"account_id" uuid PRIMARY KEY NOT NULL,
	"company" text NOT NULL,
	"ruc" text NOT NULL,
	"dv" text NOT NULL,
	"status" text NOT NULL,
	"whatsapp" text,
	"contacts" jsonb DEFAULT '[]'::jsonb NOT NULL,
	"sites" jsonb DEFAULT '[]'::jsonb NOT NULL,
	"contracts" jsonb DEFAULT '[]'::jsonb NOT NULL,
	"last_event_at" timestamp with time zone NOT NULL,
	"tenant_id" text DEFAULT 'vijor' NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	"created_by" text,
	"updated_by" text
);
--> statement-breakpoint
CREATE TABLE "carrier_claims" (
	"id" uuid PRIMARY KEY NOT NULL,
	"account_id" uuid NOT NULL,
	"site_id" uuid NOT NULL,
	"claim_number" text NOT NULL,
	"credit_requested" boolean NOT NULL,
	"netops_ticket_id" text,
	"noted" boolean DEFAULT false NOT NULL,
	"received_at" timestamp with time zone NOT NULL,
	"tenant_id" text DEFAULT 'vijor' NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	"created_by" text,
	"updated_by" text
);
--> statement-breakpoint
CREATE TABLE "customer_sync" (
	"account_id" uuid PRIMARY KEY NOT NULL,
	"snapshot" jsonb NOT NULL,
	"hash" text NOT NULL,
	"pushed_hash" text,
	"status" text NOT NULL,
	"attempts" integer DEFAULT 0 NOT NULL,
	"next_attempt_at" timestamp with time zone,
	"pushed_at" timestamp with time zone,
	"last_error" text,
	"last_http_status" integer,
	"recompute_at" timestamp with time zone,
	"tenant_id" text DEFAULT 'vijor' NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	"created_by" text,
	"updated_by" text
);
--> statement-breakpoint
CREATE TABLE "netops_status" (
	"id" text PRIMARY KEY NOT NULL,
	"source" text NOT NULL,
	"controls" jsonb NOT NULL,
	"sources" jsonb NOT NULL,
	"unmonitored_site_ids" jsonb NOT NULL,
	"reported_at" timestamp with time zone NOT NULL,
	"tenant_id" text DEFAULT 'vijor' NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	"created_by" text,
	"updated_by" text
);
--> statement-breakpoint
CREATE TABLE "netops_tickets" (
	"external_id" text PRIMARY KEY NOT NULL,
	"ticket_id" uuid NOT NULL,
	"account_id" uuid NOT NULL,
	"site_id" uuid,
	"kind" text NOT NULL,
	"severity" text NOT NULL,
	"title" text NOT NULL,
	"started_at" timestamp with time zone NOT NULL,
	"status" text DEFAULT 'abierto' NOT NULL,
	"resolved_at" timestamp with time zone,
	"last_update_at" timestamp with time zone,
	"simulated" boolean NOT NULL,
	"tenant_id" text DEFAULT 'vijor' NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	"created_by" text,
	"updated_by" text
);
--> statement-breakpoint
CREATE TABLE "sim_netops_customers" (
	"account_id" uuid PRIMARY KEY NOT NULL,
	"body" jsonb NOT NULL,
	"hash" text NOT NULL,
	"puts" integer DEFAULT 1 NOT NULL,
	"last_put_at" timestamp with time zone NOT NULL,
	"tenant_id" text DEFAULT 'vijor' NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	"created_by" text,
	"updated_by" text
);
--> statement-breakpoint
CREATE TABLE "technical_reports" (
	"account_id" uuid NOT NULL,
	"period" text NOT NULL,
	"url" text NOT NULL,
	"published_at" timestamp with time zone NOT NULL,
	"tenant_id" text DEFAULT 'vijor' NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	"created_by" text,
	"updated_by" text,
	CONSTRAINT "technical_reports_account_id_period_pk" PRIMARY KEY("account_id","period")
);
--> statement-breakpoint
CREATE TABLE "usage_reports" (
	"id" uuid PRIMARY KEY NOT NULL,
	"account_id" uuid NOT NULL,
	"period" text NOT NULL,
	"users_counted" integer NOT NULL,
	"devices_counted" integer NOT NULL,
	"servers" integer NOT NULL,
	"detail_url" text,
	"revision" integer DEFAULT 1 NOT NULL,
	"last_delivery_id" text NOT NULL,
	"received_at" timestamp with time zone NOT NULL,
	"tenant_id" text DEFAULT 'vijor' NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	"created_by" text,
	"updated_by" text
);
--> statement-breakpoint
CREATE TABLE "webhook_deliveries" (
	"id" uuid PRIMARY KEY NOT NULL,
	"delivery_id" text NOT NULL,
	"event" text NOT NULL,
	"status" text NOT NULL,
	"outcome" text,
	"payload" jsonb NOT NULL,
	"received_at" timestamp with time zone NOT NULL,
	"signed_at" timestamp with time zone,
	"attempts" integer DEFAULT 1 NOT NULL,
	"next_attempt_at" timestamp with time zone,
	"processed_at" timestamp with time zone,
	"last_error" text,
	"simulated" boolean DEFAULT false NOT NULL,
	"tenant_id" text DEFAULT 'vijor' NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	"created_by" text,
	"updated_by" text
);
--> statement-breakpoint
CREATE TABLE "audit_log" (
	"id" uuid PRIMARY KEY NOT NULL,
	"tenant_id" text NOT NULL,
	"actor_kind" text NOT NULL,
	"actor_id" text,
	"action" text NOT NULL,
	"entity" text,
	"entity_id" text,
	"before" jsonb,
	"after" jsonb,
	"ip" text,
	"at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "inbox" (
	"event_id" uuid PRIMARY KEY NOT NULL,
	"subject" text NOT NULL,
	"received_at" timestamp with time zone DEFAULT now() NOT NULL,
	"processed_at" timestamp with time zone
);
--> statement-breakpoint
CREATE TABLE "outbox" (
	"id" uuid PRIMARY KEY NOT NULL,
	"subject" text NOT NULL,
	"type" text NOT NULL,
	"version" integer NOT NULL,
	"occurred_at" timestamp with time zone NOT NULL,
	"tenant_id" text NOT NULL,
	"correlation_id" uuid NOT NULL,
	"causation_id" uuid,
	"envelope" jsonb NOT NULL,
	"attempts" integer DEFAULT 0 NOT NULL,
	"last_error" text,
	"published_at" timestamp with time zone
);
--> statement-breakpoint
CREATE TABLE "webhook_inbox" (
	"source" text NOT NULL,
	"external_id" text NOT NULL,
	"received_at" timestamp with time zone DEFAULT now() NOT NULL,
	"processed_at" timestamp with time zone,
	"payload" jsonb,
	CONSTRAINT "webhook_inbox_source_external_id_pk" PRIMARY KEY("source","external_id")
);
--> statement-breakpoint
CREATE INDEX "access_records_account_idx" ON "access_records" USING btree ("account_id","at");--> statement-breakpoint
CREATE UNIQUE INDEX "carrier_claims_uq" ON "carrier_claims" USING btree ("account_id","site_id","claim_number","credit_requested");--> statement-breakpoint
CREATE INDEX "customer_sync_due_idx" ON "customer_sync" USING btree ("status","next_attempt_at");--> statement-breakpoint
CREATE INDEX "customer_sync_recompute_idx" ON "customer_sync" USING btree ("recompute_at");--> statement-breakpoint
CREATE UNIQUE INDEX "netops_tickets_ticket_uq" ON "netops_tickets" USING btree ("ticket_id");--> statement-breakpoint
CREATE INDEX "netops_tickets_account_idx" ON "netops_tickets" USING btree ("account_id","status");--> statement-breakpoint
CREATE UNIQUE INDEX "usage_reports_account_period_uq" ON "usage_reports" USING btree ("account_id","period");--> statement-breakpoint
CREATE UNIQUE INDEX "webhook_deliveries_delivery_uq" ON "webhook_deliveries" USING btree ("tenant_id","delivery_id");--> statement-breakpoint
CREATE INDEX "webhook_deliveries_due_idx" ON "webhook_deliveries" USING btree ("status","next_attempt_at");--> statement-breakpoint
CREATE INDEX "webhook_deliveries_received_idx" ON "webhook_deliveries" USING btree ("received_at");--> statement-breakpoint
CREATE INDEX "audit_log_at_idx" ON "audit_log" USING btree ("at");--> statement-breakpoint
CREATE INDEX "audit_log_entity_idx" ON "audit_log" USING btree ("entity","entity_id");--> statement-breakpoint
CREATE INDEX "outbox_pending_idx" ON "outbox" USING btree ("published_at","occurred_at");