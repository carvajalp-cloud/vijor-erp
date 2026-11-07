CREATE TABLE "account_rm" (
	"account_id" uuid PRIMARY KEY NOT NULL,
	"company" text NOT NULL,
	"ruc" text,
	"whatsapp" text,
	"billing_email" text,
	"contacts" jsonb DEFAULT '[]'::jsonb NOT NULL,
	"sites" jsonb DEFAULT '[]'::jsonb NOT NULL,
	"status" text DEFAULT 'activo' NOT NULL,
	"last_event_at" timestamp with time zone NOT NULL,
	"tenant_id" text DEFAULT 'vijor' NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "client_commands" (
	"client_event_id" uuid PRIMARY KEY NOT NULL,
	"op" text NOT NULL,
	"target_id" uuid NOT NULL,
	"technician_id" uuid,
	"actor_sub" text,
	"device_at" timestamp with time zone,
	"received_at" timestamp with time zone DEFAULT now() NOT NULL,
	"status_code" integer DEFAULT 0 NOT NULL,
	"response" jsonb DEFAULT '{}'::jsonb NOT NULL,
	"tenant_id" text DEFAULT 'vijor' NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "contract_rm" (
	"contract_id" uuid PRIMARY KEY NOT NULL,
	"account_id" uuid NOT NULL,
	"kind" text NOT NULL,
	"number" text,
	"plan_code" text NOT NULL,
	"plan_name" text,
	"users" integer DEFAULT 0 NOT NULL,
	"visits_included" integer DEFAULT 0 NOT NULL,
	"sla_policy" jsonb NOT NULL,
	"sites" jsonb DEFAULT '[]'::jsonb NOT NULL,
	"start_at" timestamp with time zone NOT NULL,
	"end_at" timestamp with time zone NOT NULL,
	"status" text NOT NULL,
	"effective_end_at" timestamp with time zone,
	"last_event_at" timestamp with time zone NOT NULL,
	"tenant_id" text DEFAULT 'vijor' NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "counters" (
	"kind" text NOT NULL,
	"year" integer NOT NULL,
	"value" integer DEFAULT 0 NOT NULL,
	"tenant_id" text DEFAULT 'vijor' NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "counters_kind_year_pk" PRIMARY KEY("kind","year")
);
--> statement-breakpoint
CREATE TABLE "equipment" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"account_id" uuid NOT NULL,
	"site_id" uuid,
	"asset_id" text,
	"type" text NOT NULL,
	"hostname" text NOT NULL,
	"hostname_norm" text NOT NULL,
	"serial" text,
	"serial_norm" text,
	"os" text,
	"status" text DEFAULT 'activo' NOT NULL,
	"source" text NOT NULL,
	"note" text,
	"last_seen_at" timestamp with time zone,
	"tenant_id" text DEFAULT 'vijor' NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	"created_by" text,
	"updated_by" text
);
--> statement-breakpoint
CREATE TABLE "mesa_settings" (
	"key" text PRIMARY KEY NOT NULL,
	"value" jsonb NOT NULL,
	"tenant_id" text DEFAULT 'vijor' NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "sla_policies" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"code" text NOT NULL,
	"response_minutes" integer DEFAULT 120 NOT NULL,
	"onsite_next_business_day" boolean DEFAULT true NOT NULL,
	"escalate_at_minutes_1" integer DEFAULT 60 NOT NULL,
	"escalate_at_minutes_2" integer DEFAULT 90 NOT NULL,
	"tenant_id" text DEFAULT 'vijor' NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	"created_by" text,
	"updated_by" text
);
--> statement-breakpoint
CREATE TABLE "ticket_events" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"ticket_id" uuid NOT NULL,
	"kind" text NOT NULL,
	"direction" text NOT NULL,
	"body" text,
	"data" jsonb DEFAULT '{}'::jsonb NOT NULL,
	"author_kind" text NOT NULL,
	"author_id" text,
	"author_name" text,
	"dedupe_key" text,
	"at" timestamp with time zone DEFAULT now() NOT NULL,
	"tenant_id" text DEFAULT 'vijor' NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "tickets" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"number" text NOT NULL,
	"correlation_id" uuid NOT NULL,
	"account_id" uuid,
	"contract_id" uuid,
	"lead_id" uuid,
	"site_id" uuid,
	"channel" text NOT NULL,
	"kind" text NOT NULL,
	"priority" text NOT NULL,
	"status" text DEFAULT 'nuevo' NOT NULL,
	"subject" text NOT NULL,
	"description" text,
	"requester_name" text,
	"requester_phone" text,
	"requester_email" text,
	"contact_id" uuid,
	"customer_whatsapp" text,
	"conversation_id" uuid,
	"external_ref" text,
	"assignee_id" uuid,
	"notify_customer" boolean DEFAULT false NOT NULL,
	"classification" jsonb,
	"link" jsonb,
	"opened_at" timestamp with time zone NOT NULL,
	"sla_policy_code" text,
	"sla_exempt" boolean DEFAULT false NOT NULL,
	"sla_clock_starts_at" timestamp with time zone,
	"first_response_due_at" timestamp with time zone,
	"onsite_due_at" timestamp with time zone,
	"first_response_at" timestamp with time zone,
	"resolved_at" timestamp with time zone,
	"resolved_by" text,
	"closed_at" timestamp with time zone,
	"paused_minutes" integer DEFAULT 0 NOT NULL,
	"paused_since" timestamp with time zone,
	"sla_state" jsonb DEFAULT '{"plan":0,"escalated":{},"breached":{}}'::jsonb NOT NULL,
	"next_sla_check_at" timestamp with time zone,
	"resolution_code" text,
	"resolution_note" text,
	"customer_summary" text,
	"tenant_id" text DEFAULT 'vijor' NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	"created_by" text,
	"updated_by" text
);
--> statement-breakpoint
CREATE TABLE "visit_photos" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"visit_id" uuid NOT NULL,
	"client_event_id" uuid NOT NULL,
	"key" text NOT NULL,
	"content_type" text NOT NULL,
	"bytes" integer NOT NULL,
	"taken_at" timestamp with time zone,
	"tenant_id" text DEFAULT 'vijor' NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	"created_by" text,
	"updated_by" text
);
--> statement-breakpoint
CREATE TABLE "visit_quotas" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"account_id" uuid NOT NULL,
	"period" text NOT NULL,
	"contract_id" uuid,
	"included" integer NOT NULL,
	"used" integer DEFAULT 0 NOT NULL,
	"extra_used" integer DEFAULT 0 NOT NULL,
	"tenant_id" text DEFAULT 'vijor' NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
ALTER TABLE "technicians" ADD COLUMN "email" text;--> statement-breakpoint
ALTER TABLE "visits" ADD COLUMN "technician_id" uuid;--> statement-breakpoint
ALTER TABLE "visits" ADD COLUMN "site_id" uuid;--> statement-breakpoint
ALTER TABLE "visits" ADD COLUMN "period" text;--> statement-breakpoint
ALTER TABLE "visits" ADD COLUMN "checkin_device_at" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "visits" ADD COLUMN "checkin_received_at" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "visits" ADD COLUMN "checkout_geo" jsonb;--> statement-breakpoint
ALTER TABLE "visits" ADD COLUMN "checkout_device_at" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "visits" ADD COLUMN "checkout_received_at" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "visits" ADD COLUMN "summary" text;--> statement-breakpoint
ALTER TABLE "visits" ADD COLUMN "notes" text;--> statement-breakpoint
ALTER TABLE "visits" ADD COLUMN "sin_checkin_alerted_at" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "visits" ADD COLUMN "cancel_reason" text;--> statement-breakpoint
ALTER TABLE "ticket_events" ADD CONSTRAINT "ticket_events_ticket_id_tickets_id_fk" FOREIGN KEY ("ticket_id") REFERENCES "public"."tickets"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "tickets" ADD CONSTRAINT "tickets_assignee_id_technicians_id_fk" FOREIGN KEY ("assignee_id") REFERENCES "public"."technicians"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "visit_photos" ADD CONSTRAINT "visit_photos_visit_id_visits_id_fk" FOREIGN KEY ("visit_id") REFERENCES "public"."visits"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "client_commands_target_idx" ON "client_commands" USING btree ("target_id");--> statement-breakpoint
CREATE INDEX "contract_rm_account_idx" ON "contract_rm" USING btree ("account_id","kind");--> statement-breakpoint
CREATE UNIQUE INDEX "equipment_asset_uq" ON "equipment" USING btree ("account_id","asset_id") WHERE asset_id is not null;--> statement-breakpoint
CREATE UNIQUE INDEX "equipment_serial_uq" ON "equipment" USING btree ("account_id","serial_norm") WHERE serial_norm is not null;--> statement-breakpoint
CREATE INDEX "equipment_account_idx" ON "equipment" USING btree ("account_id","status");--> statement-breakpoint
CREATE UNIQUE INDEX "sla_policies_code_uq" ON "sla_policies" USING btree ("tenant_id","code");--> statement-breakpoint
CREATE UNIQUE INDEX "ticket_events_dedupe_uq" ON "ticket_events" USING btree ("dedupe_key");--> statement-breakpoint
CREATE INDEX "ticket_events_ticket_idx" ON "ticket_events" USING btree ("ticket_id","at");--> statement-breakpoint
CREATE UNIQUE INDEX "tickets_number_uq" ON "tickets" USING btree ("number");--> statement-breakpoint
CREATE UNIQUE INDEX "tickets_open_ref_uq" ON "tickets" USING btree ("external_ref") WHERE external_ref is not null and status not in ('resuelto', 'cerrado');--> statement-breakpoint
CREATE INDEX "tickets_ref_idx" ON "tickets" USING btree ("external_ref","opened_at");--> statement-breakpoint
CREATE INDEX "tickets_status_idx" ON "tickets" USING btree ("status","opened_at");--> statement-breakpoint
CREATE INDEX "tickets_account_idx" ON "tickets" USING btree ("account_id","opened_at");--> statement-breakpoint
CREATE INDEX "tickets_assignee_idx" ON "tickets" USING btree ("assignee_id","status");--> statement-breakpoint
CREATE INDEX "tickets_sla_check_idx" ON "tickets" USING btree ("next_sla_check_at");--> statement-breakpoint
CREATE UNIQUE INDEX "visit_photos_client_event_uq" ON "visit_photos" USING btree ("client_event_id");--> statement-breakpoint
CREATE INDEX "visit_photos_visit_idx" ON "visit_photos" USING btree ("visit_id");--> statement-breakpoint
CREATE UNIQUE INDEX "visit_quotas_account_period_uq" ON "visit_quotas" USING btree ("account_id","period");--> statement-breakpoint
ALTER TABLE "visits" ADD CONSTRAINT "visits_ticket_id_tickets_id_fk" FOREIGN KEY ("ticket_id") REFERENCES "public"."tickets"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "visits" ADD CONSTRAINT "visits_technician_id_technicians_id_fk" FOREIGN KEY ("technician_id") REFERENCES "public"."technicians"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "visits_ticket_idx" ON "visits" USING btree ("ticket_id");--> statement-breakpoint
CREATE INDEX "visits_technician_idx" ON "visits" USING btree ("technician_id","scheduled_at");--> statement-breakpoint
CREATE INDEX "visits_account_period_idx" ON "visits" USING btree ("account_id","period");--> statement-breakpoint
ALTER TABLE "technicians" ADD CONSTRAINT "technicians_email_unique" UNIQUE("email");