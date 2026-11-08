CREATE TABLE "account_rm" (
	"account_id" uuid PRIMARY KEY NOT NULL,
	"lead_id" uuid,
	"company" text NOT NULL,
	"status" text NOT NULL,
	"whatsapp" text,
	"billing_email" text,
	"contracts" jsonb DEFAULT '[]'::jsonb NOT NULL,
	"last_event_at" timestamp with time zone NOT NULL,
	"tenant_id" text DEFAULT 'vijor' NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "campaign_messages" (
	"id" uuid PRIMARY KEY NOT NULL,
	"campaign_id" uuid NOT NULL,
	"channel" text NOT NULL,
	"subject" text,
	"body" text NOT NULL,
	"wa_template_name" text,
	"wa_template_language" text,
	"tenant_id" text DEFAULT 'vijor' NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	"created_by" text,
	"updated_by" text
);
--> statement-breakpoint
CREATE TABLE "campaign_recipients" (
	"id" uuid PRIMARY KEY NOT NULL,
	"campaign_id" uuid NOT NULL,
	"contact_point_id" uuid NOT NULL,
	"channel" text NOT NULL,
	"person_key" text NOT NULL,
	"eligible" boolean NOT NULL,
	"exclusion" text,
	"send_id" uuid,
	"tenant_id" text DEFAULT 'vijor' NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "campaigns" (
	"id" uuid PRIMARY KEY NOT NULL,
	"code" text NOT NULL,
	"name" text NOT NULL,
	"status" text NOT NULL,
	"channels" jsonb NOT NULL,
	"segment" jsonb NOT NULL,
	"scheduled_at" timestamp with time zone,
	"approved_by" text,
	"approved_at" timestamp with time zone,
	"started_at" timestamp with time zone,
	"finished_at" timestamp with time zone,
	"tenant_id" text DEFAULT 'vijor' NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	"created_by" text,
	"updated_by" text
);
--> statement-breakpoint
CREATE TABLE "consent_events" (
	"id" uuid PRIMARY KEY NOT NULL,
	"contact_point_id" uuid NOT NULL,
	"status" text NOT NULL,
	"source" text NOT NULL,
	"evidence" text,
	"actor_sub" text,
	"actor_name" text,
	"at" timestamp with time zone NOT NULL,
	"tenant_id" text DEFAULT 'vijor' NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "contact_points" (
	"id" uuid PRIMARY KEY NOT NULL,
	"channel" text NOT NULL,
	"address" text NOT NULL,
	"lead_id" uuid,
	"account_id" uuid,
	"name" text,
	"company" text,
	"status" text DEFAULT 'sin_respuesta' NOT NULL,
	"status_changed_at" timestamp with time zone,
	"public_token" text NOT NULL,
	"last_inbound_at" timestamp with time zone,
	"tenant_id" text DEFAULT 'vijor' NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	"created_by" text,
	"updated_by" text
);
--> statement-breakpoint
CREATE TABLE "contract_rm" (
	"sales_contract_id" uuid PRIMARY KEY NOT NULL,
	"lead_id" uuid NOT NULL,
	"number" text NOT NULL,
	"monthly_total" numeric(12, 2) NOT NULL,
	"currency" text DEFAULT 'USD' NOT NULL,
	"signed_at" timestamp with time zone NOT NULL,
	"tenant_id" text DEFAULT 'vijor' NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "enrollments" (
	"id" uuid PRIMARY KEY NOT NULL,
	"enroll_key" text NOT NULL,
	"sequence_id" uuid NOT NULL,
	"lead_id" uuid NOT NULL,
	"quote_id" uuid,
	"variables" jsonb DEFAULT '{}'::jsonb NOT NULL,
	"status" text NOT NULL,
	"stop_reason" text,
	"current_step" integer DEFAULT 0 NOT NULL,
	"next_at" timestamp with time zone,
	"enrolled_at" timestamp with time zone NOT NULL,
	"ends_at" timestamp with time zone NOT NULL,
	"tenant_id" text DEFAULT 'vijor' NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "lead_rm" (
	"lead_id" uuid PRIMARY KEY NOT NULL,
	"source" text NOT NULL,
	"channel" text NOT NULL,
	"need" text NOT NULL,
	"stage" text NOT NULL,
	"contact_name" text NOT NULL,
	"company" text,
	"phone" text,
	"email" text,
	"consent" boolean NOT NULL,
	"initiated_by_contact" boolean NOT NULL,
	"lead_created_at" timestamp with time zone NOT NULL,
	"first_touch" jsonb,
	"last_touch" jsonb,
	"first_channel" text NOT NULL,
	"last_channel" text NOT NULL,
	"first_campaign" text,
	"last_campaign" text,
	"visit_requested_at" timestamp with time zone,
	"quote_sent_at" timestamp with time zone,
	"account_id" uuid,
	"last_event_at" timestamp with time zone NOT NULL,
	"tenant_id" text DEFAULT 'vijor' NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "revenue_rm" (
	"doc_key" text PRIMARY KEY NOT NULL,
	"account_id" uuid NOT NULL,
	"kind" text NOT NULL,
	"net" numeric(12, 2) NOT NULL,
	"collected" numeric(12, 2) NOT NULL,
	"currency" text DEFAULT 'USD' NOT NULL,
	"at" timestamp with time zone NOT NULL,
	"tenant_id" text DEFAULT 'vijor' NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "sends" (
	"id" uuid PRIMARY KEY NOT NULL,
	"dedupe_key" text NOT NULL,
	"kind" text NOT NULL,
	"purpose" text NOT NULL,
	"campaign_id" uuid,
	"enrollment_id" uuid,
	"step_ordinal" integer,
	"contact_point_id" uuid NOT NULL,
	"channel" text NOT NULL,
	"person_key" text NOT NULL,
	"to_addr" text NOT NULL,
	"status" text NOT NULL,
	"skip_reason" text,
	"error" text,
	"logical_at" timestamp with time zone NOT NULL,
	"sent_at" timestamp with time zone,
	"tenant_id" text DEFAULT 'vijor' NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "sequences" (
	"id" uuid PRIMARY KEY NOT NULL,
	"code" text NOT NULL,
	"name" text NOT NULL,
	"trigger" text NOT NULL,
	"active" boolean DEFAULT false NOT NULL,
	"max_days" integer NOT NULL,
	"steps" jsonb NOT NULL,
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
ALTER TABLE "campaign_messages" ADD CONSTRAINT "campaign_messages_campaign_id_campaigns_id_fk" FOREIGN KEY ("campaign_id") REFERENCES "public"."campaigns"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "campaign_recipients" ADD CONSTRAINT "campaign_recipients_campaign_id_campaigns_id_fk" FOREIGN KEY ("campaign_id") REFERENCES "public"."campaigns"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "campaign_recipients" ADD CONSTRAINT "campaign_recipients_contact_point_id_contact_points_id_fk" FOREIGN KEY ("contact_point_id") REFERENCES "public"."contact_points"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "consent_events" ADD CONSTRAINT "consent_events_contact_point_id_contact_points_id_fk" FOREIGN KEY ("contact_point_id") REFERENCES "public"."contact_points"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "enrollments" ADD CONSTRAINT "enrollments_sequence_id_sequences_id_fk" FOREIGN KEY ("sequence_id") REFERENCES "public"."sequences"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "sends" ADD CONSTRAINT "sends_contact_point_id_contact_points_id_fk" FOREIGN KEY ("contact_point_id") REFERENCES "public"."contact_points"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "account_rm_lead_idx" ON "account_rm" USING btree ("lead_id");--> statement-breakpoint
CREATE UNIQUE INDEX "campaign_messages_uq" ON "campaign_messages" USING btree ("campaign_id","channel");--> statement-breakpoint
CREATE UNIQUE INDEX "campaign_recipients_uq" ON "campaign_recipients" USING btree ("campaign_id","contact_point_id","channel");--> statement-breakpoint
CREATE UNIQUE INDEX "campaigns_code_uq" ON "campaigns" USING btree ("tenant_id","code");--> statement-breakpoint
CREATE INDEX "campaigns_status_idx" ON "campaigns" USING btree ("tenant_id","status","scheduled_at");--> statement-breakpoint
CREATE INDEX "consent_events_cp_idx" ON "consent_events" USING btree ("contact_point_id","at");--> statement-breakpoint
CREATE UNIQUE INDEX "contact_points_address_uq" ON "contact_points" USING btree ("tenant_id","channel","address");--> statement-breakpoint
CREATE UNIQUE INDEX "contact_points_token_uq" ON "contact_points" USING btree ("public_token");--> statement-breakpoint
CREATE INDEX "contact_points_lead_idx" ON "contact_points" USING btree ("lead_id");--> statement-breakpoint
CREATE INDEX "contact_points_account_idx" ON "contact_points" USING btree ("account_id");--> statement-breakpoint
CREATE INDEX "contract_rm_lead_idx" ON "contract_rm" USING btree ("lead_id");--> statement-breakpoint
CREATE UNIQUE INDEX "enrollments_key_uq" ON "enrollments" USING btree ("tenant_id","enroll_key");--> statement-breakpoint
CREATE INDEX "enrollments_due_idx" ON "enrollments" USING btree ("status","next_at");--> statement-breakpoint
CREATE INDEX "enrollments_lead_idx" ON "enrollments" USING btree ("lead_id");--> statement-breakpoint
CREATE INDEX "lead_rm_created_idx" ON "lead_rm" USING btree ("tenant_id","lead_created_at");--> statement-breakpoint
CREATE INDEX "lead_rm_account_idx" ON "lead_rm" USING btree ("account_id");--> statement-breakpoint
CREATE INDEX "revenue_rm_account_idx" ON "revenue_rm" USING btree ("tenant_id","account_id");--> statement-breakpoint
CREATE UNIQUE INDEX "sends_dedupe_uq" ON "sends" USING btree ("tenant_id","dedupe_key");--> statement-breakpoint
CREATE INDEX "sends_cp_idx" ON "sends" USING btree ("contact_point_id","logical_at");--> statement-breakpoint
CREATE INDEX "sends_person_idx" ON "sends" USING btree ("tenant_id","person_key","logical_at");--> statement-breakpoint
CREATE UNIQUE INDEX "sequences_code_uq" ON "sequences" USING btree ("tenant_id","code");--> statement-breakpoint
CREATE INDEX "audit_log_at_idx" ON "audit_log" USING btree ("at");--> statement-breakpoint
CREATE INDEX "audit_log_entity_idx" ON "audit_log" USING btree ("entity","entity_id");--> statement-breakpoint
CREATE INDEX "outbox_pending_idx" ON "outbox" USING btree ("published_at","occurred_at");