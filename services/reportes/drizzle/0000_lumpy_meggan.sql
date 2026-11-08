CREATE TABLE "access_log" (
	"id" text PRIMARY KEY NOT NULL,
	"tenant_id" text DEFAULT 'vijor' NOT NULL,
	"account_id" uuid NOT NULL,
	"at" timestamp with time zone NOT NULL,
	"source" text NOT NULL,
	"producer" text NOT NULL,
	"actor_kind" text NOT NULL,
	"actor_sub" text NOT NULL,
	"actor_name" text,
	"actor_email" text,
	"app" text NOT NULL,
	"resource" text NOT NULL,
	"resource_id" text,
	"resource_label" text,
	"action" text NOT NULL,
	"detail" jsonb DEFAULT '{}'::jsonb NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "account_rm" (
	"account_id" uuid PRIMARY KEY NOT NULL,
	"company" text NOT NULL,
	"ruc" text,
	"dv" text,
	"whatsapp" text,
	"billing_email" text,
	"status" text DEFAULT 'activo' NOT NULL,
	"last_event_at" timestamp with time zone NOT NULL,
	"tenant_id" text DEFAULT 'vijor' NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "alert_rm" (
	"alert_id" text PRIMARY KEY NOT NULL,
	"account_id" uuid NOT NULL,
	"hostname" text NOT NULL,
	"kind" text NOT NULL,
	"at" timestamp with time zone NOT NULL,
	"resolved_at" timestamp with time zone,
	"resolved_by" text,
	"simulated" boolean NOT NULL,
	"tenant_id" text DEFAULT 'vijor' NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "backup_day_rm" (
	"account_id" uuid NOT NULL,
	"day" date NOT NULL,
	"agent_id" uuid NOT NULL,
	"hostname" text NOT NULL,
	"ok" boolean NOT NULL,
	"last_ok_at" timestamp with time zone,
	"tenant_id" text DEFAULT 'vijor' NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "backup_day_rm_account_id_day_agent_id_pk" PRIMARY KEY("account_id","day","agent_id")
);
--> statement-breakpoint
CREATE TABLE "contract_rm" (
	"contract_id" uuid PRIMARY KEY NOT NULL,
	"account_id" uuid NOT NULL,
	"number" text,
	"kind" text NOT NULL,
	"plan_name" text,
	"users" integer DEFAULT 0 NOT NULL,
	"visits_included" integer DEFAULT 0 NOT NULL,
	"start_at" timestamp with time zone NOT NULL,
	"end_at" timestamp with time zone NOT NULL,
	"effective_end_at" timestamp with time zone,
	"status" text NOT NULL,
	"last_event_at" timestamp with time zone NOT NULL,
	"tenant_id" text DEFAULT 'vijor' NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "credit_note_rm" (
	"credit_note_id" uuid PRIMARY KEY NOT NULL,
	"account_id" uuid NOT NULL,
	"invoice_id" uuid NOT NULL,
	"number" text NOT NULL,
	"issued_at" timestamp with time zone NOT NULL,
	"total" numeric(12, 2) NOT NULL,
	"currency" text DEFAULT 'USD' NOT NULL,
	"tenant_id" text DEFAULT 'vijor' NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "device_count_rm" (
	"account_id" uuid NOT NULL,
	"period" text NOT NULL,
	"count" integer NOT NULL,
	"computed_at" timestamp with time zone NOT NULL,
	"tenant_id" text DEFAULT 'vijor' NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "device_count_rm_account_id_period_pk" PRIMARY KEY("account_id","period")
);
--> statement-breakpoint
CREATE TABLE "equipment_rm" (
	"equipment_id" uuid PRIMARY KEY NOT NULL,
	"account_id" uuid NOT NULL,
	"type" text NOT NULL,
	"hostname" text NOT NULL,
	"status" text NOT NULL,
	"source" text NOT NULL,
	"last_event_at" timestamp with time zone NOT NULL,
	"tenant_id" text DEFAULT 'vijor' NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "invoice_rm" (
	"invoice_id" uuid PRIMARY KEY NOT NULL,
	"account_id" uuid NOT NULL,
	"number" text NOT NULL,
	"kind" text NOT NULL,
	"period" text,
	"issued_at" timestamp with time zone NOT NULL,
	"due_date" date NOT NULL,
	"currency" text DEFAULT 'USD' NOT NULL,
	"total" numeric(12, 2) NOT NULL,
	"balance" numeric(12, 2) NOT NULL,
	"status" text NOT NULL,
	"pac_simulated" boolean NOT NULL,
	"last_event_at" timestamp with time zone NOT NULL,
	"tenant_id" text DEFAULT 'vijor' NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "link_incident_rm" (
	"incident_id" uuid PRIMARY KEY NOT NULL,
	"account_id" uuid NOT NULL,
	"site_name" text NOT NULL,
	"down_at" timestamp with time zone NOT NULL,
	"up_at" timestamp with time zone,
	"downtime_min" integer,
	"tenant_id" text DEFAULT 'vijor' NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "m365_change_rm" (
	"change_id" uuid PRIMARY KEY NOT NULL,
	"account_id" uuid NOT NULL,
	"action" text NOT NULL,
	"status" text NOT NULL,
	"user_principal_name" text NOT NULL,
	"licensed_users" integer NOT NULL,
	"at" timestamp with time zone NOT NULL,
	"tenant_id" text DEFAULT 'vijor' NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "monthly_reports" (
	"id" uuid PRIMARY KEY NOT NULL,
	"account_id" uuid NOT NULL,
	"period" text NOT NULL,
	"status" text DEFAULT 'pendiente' NOT NULL,
	"due_at" timestamp with time zone NOT NULL,
	"late" boolean DEFAULT false NOT NULL,
	"attempts" integer DEFAULT 0 NOT NULL,
	"next_attempt_at" timestamp with time zone NOT NULL,
	"lease_until" timestamp with time zone,
	"last_error" text,
	"generated_at" timestamp with time zone,
	"pdf_key" text,
	"sha256" text,
	"bytes" integer,
	"summary" jsonb,
	"data" jsonb,
	"public_token" text NOT NULL,
	"token_expires_at" timestamp with time zone NOT NULL,
	"delivered_whatsapp_at" timestamp with time zone,
	"delivered_email_at" timestamp with time zone,
	"delivery_errors" jsonb DEFAULT '{}'::jsonb NOT NULL,
	"correlation_id" uuid NOT NULL,
	"tenant_id" text DEFAULT 'vijor' NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	"created_by" text,
	"updated_by" text
);
--> statement-breakpoint
CREATE TABLE "settings" (
	"key" text PRIMARY KEY NOT NULL,
	"value" jsonb NOT NULL,
	"tenant_id" text DEFAULT 'vijor' NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "ticket_rm" (
	"ticket_id" uuid PRIMARY KEY NOT NULL,
	"account_id" uuid NOT NULL,
	"number" text NOT NULL,
	"channel" text NOT NULL,
	"kind" text NOT NULL,
	"priority" text NOT NULL,
	"subject" text NOT NULL,
	"status" text NOT NULL,
	"opened_at" timestamp with time zone NOT NULL,
	"first_response_at" timestamp with time zone,
	"resolved_at" timestamp with time zone,
	"closed_at" timestamp with time zone,
	"sla_exempt" boolean DEFAULT false NOT NULL,
	"response_business_min" integer,
	"breached_respuesta_at" timestamp with time zone,
	"breached_sitio_at" timestamp with time zone,
	"last_event_at" timestamp with time zone NOT NULL,
	"tenant_id" text DEFAULT 'vijor' NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "visit_rm" (
	"visit_id" uuid PRIMARY KEY NOT NULL,
	"account_id" uuid NOT NULL,
	"ticket_id" uuid,
	"kind" text NOT NULL,
	"checkin_at" timestamp with time zone,
	"checkout_at" timestamp with time zone,
	"duration_min" integer,
	"onsite_due_at" timestamp with time zone,
	"onsite_ok" boolean,
	"billable_extra" boolean DEFAULT false NOT NULL,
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
CREATE INDEX "access_log_account_at_idx" ON "access_log" USING btree ("tenant_id","account_id","at");--> statement-breakpoint
CREATE INDEX "access_log_at_idx" ON "access_log" USING btree ("at");--> statement-breakpoint
CREATE INDEX "alert_rm_account_idx" ON "alert_rm" USING btree ("account_id","at");--> statement-breakpoint
CREATE INDEX "contract_rm_account_idx" ON "contract_rm" USING btree ("account_id");--> statement-breakpoint
CREATE INDEX "credit_note_rm_account_idx" ON "credit_note_rm" USING btree ("account_id","issued_at");--> statement-breakpoint
CREATE INDEX "equipment_rm_account_idx" ON "equipment_rm" USING btree ("account_id","status");--> statement-breakpoint
CREATE INDEX "invoice_rm_account_idx" ON "invoice_rm" USING btree ("account_id","issued_at");--> statement-breakpoint
CREATE INDEX "link_incident_rm_account_idx" ON "link_incident_rm" USING btree ("account_id","down_at");--> statement-breakpoint
CREATE INDEX "m365_change_rm_account_idx" ON "m365_change_rm" USING btree ("account_id","at");--> statement-breakpoint
CREATE UNIQUE INDEX "monthly_reports_account_period_uq" ON "monthly_reports" USING btree ("tenant_id","account_id","period");--> statement-breakpoint
CREATE INDEX "monthly_reports_status_idx" ON "monthly_reports" USING btree ("status","next_attempt_at");--> statement-breakpoint
CREATE INDEX "ticket_rm_account_opened_idx" ON "ticket_rm" USING btree ("account_id","opened_at");--> statement-breakpoint
CREATE INDEX "ticket_rm_account_resolved_idx" ON "ticket_rm" USING btree ("account_id","resolved_at");--> statement-breakpoint
CREATE INDEX "visit_rm_account_idx" ON "visit_rm" USING btree ("account_id","checkout_at");--> statement-breakpoint
CREATE INDEX "visit_rm_account_checkin_idx" ON "visit_rm" USING btree ("account_id","checkin_at");--> statement-breakpoint
CREATE INDEX "audit_log_at_idx" ON "audit_log" USING btree ("at");--> statement-breakpoint
CREATE INDEX "audit_log_entity_idx" ON "audit_log" USING btree ("entity","entity_id");--> statement-breakpoint
CREATE INDEX "outbox_pending_idx" ON "outbox" USING btree ("published_at","occurred_at");