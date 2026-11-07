CREATE TABLE "account_rm" (
	"account_id" uuid PRIMARY KEY NOT NULL,
	"company" text NOT NULL,
	"whatsapp" text,
	"sites" jsonb DEFAULT '[]'::jsonb NOT NULL,
	"status" text DEFAULT 'activo' NOT NULL,
	"rmm_client_id" text,
	"inventory_hash" text,
	"last_event_at" timestamp with time zone NOT NULL,
	"tenant_id" text DEFAULT 'vijor' NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "agents" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"rmm_agent_id" text NOT NULL,
	"account_id" uuid,
	"hostname" text NOT NULL,
	"os" text,
	"monitoring_type" text,
	"serial" text,
	"client_rmm_id" text,
	"site_name" text,
	"last_seen_at" timestamp with time zone,
	"counted_for_billing" boolean DEFAULT true NOT NULL,
	"simulated" boolean DEFAULT false NOT NULL,
	"retired_at" timestamp with time zone,
	"tenant_id" text DEFAULT 'vijor' NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	"created_by" text,
	"updated_by" text
);
--> statement-breakpoint
CREATE TABLE "alerts" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"rmm_alert_id" text NOT NULL,
	"agent_id" uuid,
	"account_id" uuid,
	"severity" text NOT NULL,
	"kind" text NOT NULL,
	"message" text NOT NULL,
	"at" timestamp with time zone NOT NULL,
	"resolved_at" timestamp with time zone,
	"ticket_ref" uuid,
	"resolved_emitted_at" timestamp with time zone,
	"simulated" boolean DEFAULT false NOT NULL,
	"raw" jsonb,
	"tenant_id" text DEFAULT 'vijor' NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	"created_by" text,
	"updated_by" text
);
--> statement-breakpoint
CREATE TABLE "backup_status" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"agent_id" uuid NOT NULL,
	"account_id" uuid,
	"ok" boolean NOT NULL,
	"last_ok_at" timestamp with time zone,
	"last_check_at" timestamp with time zone NOT NULL,
	"detail" text,
	"consecutive_failures" integer DEFAULT 0 NOT NULL,
	"failure_ticket_ref" uuid,
	"simulated" boolean DEFAULT false NOT NULL,
	"tenant_id" text DEFAULT 'vijor' NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	"created_by" text,
	"updated_by" text
);
--> statement-breakpoint
CREATE TABLE "contract_rm" (
	"contract_id" uuid PRIMARY KEY NOT NULL,
	"account_id" uuid NOT NULL,
	"kind" text NOT NULL,
	"sites" jsonb DEFAULT '[]'::jsonb NOT NULL,
	"status" text NOT NULL,
	"effective_end_at" timestamp with time zone,
	"last_event_at" timestamp with time zone NOT NULL,
	"tenant_id" text DEFAULT 'vijor' NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "device_counts" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"account_id" uuid NOT NULL,
	"period" text NOT NULL,
	"count" integer NOT NULL,
	"agents" jsonb NOT NULL,
	"window_end" timestamp with time zone NOT NULL,
	"computed_at" timestamp with time zone NOT NULL,
	"payload_hash" text NOT NULL,
	"tenant_id" text DEFAULT 'vijor' NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "job_runs" (
	"job" text NOT NULL,
	"run_key" text NOT NULL,
	"started_at" timestamp with time zone DEFAULT now() NOT NULL,
	"finished_at" timestamp with time zone,
	"result" jsonb,
	"tenant_id" text DEFAULT 'vijor' NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "job_runs_job_run_key_pk" PRIMARY KEY("job","run_key")
);
--> statement-breakpoint
CREATE TABLE "link_incidents" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"monitor_id" uuid NOT NULL,
	"account_id" uuid NOT NULL,
	"site_id" uuid NOT NULL,
	"down_at" timestamp with time zone NOT NULL,
	"detected_at" timestamp with time zone NOT NULL,
	"up_at" timestamp with time zone,
	"downtime_min" integer,
	"ticket_ref" uuid NOT NULL,
	"carrier_claim_sent" boolean DEFAULT false NOT NULL,
	"reopened_count" integer DEFAULT 0 NOT NULL,
	"tenant_id" text DEFAULT 'vijor' NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	"created_by" text,
	"updated_by" text
);
--> statement-breakpoint
CREATE TABLE "link_monitors" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"account_id" uuid NOT NULL,
	"site_id" uuid NOT NULL,
	"site_name" text NOT NULL,
	"site_address" text,
	"target" text NOT NULL,
	"method" text NOT NULL,
	"interval_sec" integer DEFAULT 60 NOT NULL,
	"failure_threshold" integer DEFAULT 3 NOT NULL,
	"recovery_threshold" integer DEFAULT 2 NOT NULL,
	"consecutive_failures" integer DEFAULT 0 NOT NULL,
	"consecutive_successes" integer DEFAULT 0 NOT NULL,
	"first_failure_at" timestamp with time zone,
	"status" text DEFAULT 'unknown' NOT NULL,
	"last_probe_at" timestamp with time zone,
	"last_change_at" timestamp with time zone,
	"last_error" text,
	"last_latency_ms" integer,
	"carrier_name" text,
	"carrier_email" text,
	"carrier_phone" text,
	"circuit_id" text,
	"active" boolean DEFAULT true NOT NULL,
	"tenant_id" text DEFAULT 'vijor' NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	"created_by" text,
	"updated_by" text
);
--> statement-breakpoint
CREATE TABLE "monitoreo_settings" (
	"key" text PRIMARY KEY NOT NULL,
	"value" jsonb NOT NULL,
	"tenant_id" text DEFAULT 'vijor' NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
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
ALTER TABLE "alerts" ADD CONSTRAINT "alerts_agent_id_agents_id_fk" FOREIGN KEY ("agent_id") REFERENCES "public"."agents"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "backup_status" ADD CONSTRAINT "backup_status_agent_id_agents_id_fk" FOREIGN KEY ("agent_id") REFERENCES "public"."agents"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "link_incidents" ADD CONSTRAINT "link_incidents_monitor_id_link_monitors_id_fk" FOREIGN KEY ("monitor_id") REFERENCES "public"."link_monitors"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "account_rm_rmm_client_uq" ON "account_rm" USING btree ("rmm_client_id");--> statement-breakpoint
CREATE UNIQUE INDEX "agents_rmm_agent_uq" ON "agents" USING btree ("rmm_agent_id");--> statement-breakpoint
CREATE INDEX "agents_account_idx" ON "agents" USING btree ("account_id");--> statement-breakpoint
CREATE UNIQUE INDEX "alerts_rmm_alert_uq" ON "alerts" USING btree ("rmm_alert_id");--> statement-breakpoint
CREATE INDEX "alerts_account_open_idx" ON "alerts" USING btree ("account_id","resolved_at");--> statement-breakpoint
CREATE INDEX "alerts_ticket_idx" ON "alerts" USING btree ("ticket_ref");--> statement-breakpoint
CREATE UNIQUE INDEX "backup_status_agent_uq" ON "backup_status" USING btree ("agent_id");--> statement-breakpoint
CREATE INDEX "contract_rm_account_idx" ON "contract_rm" USING btree ("account_id","kind");--> statement-breakpoint
CREATE UNIQUE INDEX "device_counts_account_period_uq" ON "device_counts" USING btree ("account_id","period");--> statement-breakpoint
CREATE UNIQUE INDEX "link_incidents_open_uq" ON "link_incidents" USING btree ("monitor_id") WHERE up_at is null;--> statement-breakpoint
CREATE INDEX "link_incidents_account_idx" ON "link_incidents" USING btree ("account_id","down_at");--> statement-breakpoint
CREATE INDEX "link_incidents_ticket_idx" ON "link_incidents" USING btree ("ticket_ref");--> statement-breakpoint
CREATE INDEX "link_monitors_account_idx" ON "link_monitors" USING btree ("account_id");--> statement-breakpoint
CREATE UNIQUE INDEX "link_monitors_site_target_uq" ON "link_monitors" USING btree ("site_id","target") WHERE active;--> statement-breakpoint
CREATE INDEX "audit_log_at_idx" ON "audit_log" USING btree ("at");--> statement-breakpoint
CREATE INDEX "audit_log_entity_idx" ON "audit_log" USING btree ("entity","entity_id");--> statement-breakpoint
CREATE INDEX "outbox_pending_idx" ON "outbox" USING btree ("published_at","occurred_at");