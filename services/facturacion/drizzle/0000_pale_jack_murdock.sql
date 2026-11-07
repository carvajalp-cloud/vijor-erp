CREATE TABLE "account_rm" (
	"account_id" uuid PRIMARY KEY NOT NULL,
	"company" text NOT NULL,
	"ruc" text NOT NULL,
	"dv" text NOT NULL,
	"billing_email" text NOT NULL,
	"whatsapp" text NOT NULL,
	"status" text DEFAULT 'activo' NOT NULL,
	"last_event_at" timestamp with time zone NOT NULL,
	"tenant_id" text DEFAULT 'vijor' NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	"created_by" text,
	"updated_by" text
);
--> statement-breakpoint
CREATE TABLE "credit_note_lines" (
	"id" uuid PRIMARY KEY NOT NULL,
	"credit_note_id" uuid NOT NULL,
	"invoice_line_id" uuid,
	"ref" text NOT NULL,
	"description" text NOT NULL,
	"amount" numeric(12, 2) DEFAULT '0.00' NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "credit_notes" (
	"id" uuid PRIMARY KEY NOT NULL,
	"number" text NOT NULL,
	"invoice_id" uuid NOT NULL,
	"account_id" uuid NOT NULL,
	"reason" text NOT NULL,
	"status" text NOT NULL,
	"subtotal" numeric(12, 2) DEFAULT '0.00' NOT NULL,
	"discount" numeric(12, 2) DEFAULT '0.00' NOT NULL,
	"taxable" numeric(12, 2) DEFAULT '0.00' NOT NULL,
	"itbms" numeric(12, 2) DEFAULT '0.00' NOT NULL,
	"total" numeric(12, 2) DEFAULT '0.00' NOT NULL,
	"pac_status" text DEFAULT 'pendiente' NOT NULL,
	"pac_attempts" integer DEFAULT 0 NOT NULL,
	"next_pac_at" timestamp with time zone,
	"pac_simulated" boolean,
	"cufe" text,
	"fiscal_number" text,
	"pac_protocol" text,
	"qr_url" text,
	"pac_error" jsonb,
	"xml_key" text,
	"cafe_key" text,
	"pdf_key" text,
	"lease_until" timestamp with time zone,
	"issued_at" timestamp with time zone NOT NULL,
	"correlation_id" uuid NOT NULL,
	"tenant_id" text DEFAULT 'vijor' NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	"created_by" text,
	"updated_by" text
);
--> statement-breakpoint
CREATE TABLE "discount_rule_rm" (
	"code" text PRIMARY KEY NOT NULL,
	"kind" text NOT NULL,
	"percent" numeric(5, 2) NOT NULL,
	"cap_percent" numeric(5, 2),
	"active" boolean NOT NULL,
	"last_event_at" timestamp with time zone NOT NULL,
	"tenant_id" text DEFAULT 'vijor' NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	"created_by" text,
	"updated_by" text
);
--> statement-breakpoint
CREATE TABLE "dunning_steps" (
	"id" uuid PRIMARY KEY NOT NULL,
	"invoice_id" uuid NOT NULL,
	"step" text NOT NULL,
	"due_at" timestamp with time zone NOT NULL,
	"done_at" timestamp with time zone NOT NULL,
	"notice_channels" jsonb DEFAULT '{}'::jsonb NOT NULL,
	"notice_sent_at" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "extra_visits" (
	"visit_id" uuid PRIMARY KEY NOT NULL,
	"account_id" uuid NOT NULL,
	"contract_id" uuid,
	"quote_id" uuid,
	"ticket_number" text,
	"accepted_at" timestamp with time zone,
	"checked_out_at" timestamp with time zone,
	"billable_extra" boolean,
	"voided_at" timestamp with time zone,
	"void_reason" text,
	"period" text,
	"ignored_reason" text,
	"unit_price" numeric(12, 2),
	"invoice_line_id" uuid,
	"tenant_id" text DEFAULT 'vijor' NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	"created_by" text,
	"updated_by" text
);
--> statement-breakpoint
CREATE TABLE "fiscal_counters" (
	"series" text PRIMARY KEY NOT NULL,
	"next_value" integer DEFAULT 1 NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "invoice_lines" (
	"id" uuid PRIMARY KEY NOT NULL,
	"invoice_id" uuid NOT NULL,
	"subscription_id" uuid,
	"component_id" uuid,
	"ref" text NOT NULL,
	"code" text NOT NULL,
	"description" text NOT NULL,
	"qty" numeric(12, 4) NOT NULL,
	"unit_price" numeric(12, 2) DEFAULT '0.00' NOT NULL,
	"amount" numeric(12, 2) DEFAULT '0.00' NOT NULL,
	"source" text NOT NULL,
	"period" text,
	"taxable" boolean DEFAULT true NOT NULL,
	"credited_amount" numeric(12, 2) DEFAULT '0.00' NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "invoices" (
	"id" uuid PRIMARY KEY NOT NULL,
	"number" text NOT NULL,
	"account_id" uuid NOT NULL,
	"kind" text NOT NULL,
	"period" text,
	"status" text NOT NULL,
	"currency" text DEFAULT 'USD' NOT NULL,
	"itbms_rate" numeric(5, 4) NOT NULL,
	"subtotal" numeric(12, 2) DEFAULT '0.00' NOT NULL,
	"discount" numeric(12, 2) DEFAULT '0.00' NOT NULL,
	"taxable" numeric(12, 2) DEFAULT '0.00' NOT NULL,
	"itbms" numeric(12, 2) DEFAULT '0.00' NOT NULL,
	"total" numeric(12, 2) DEFAULT '0.00' NOT NULL,
	"balance" numeric(12, 2) DEFAULT '0.00' NOT NULL,
	"issued_at" timestamp with time zone NOT NULL,
	"due_at" timestamp with time zone NOT NULL,
	"first_invoice" boolean DEFAULT false NOT NULL,
	"guarantee_until" timestamp with time zone,
	"pac_status" text DEFAULT 'pendiente' NOT NULL,
	"pac_attempts" integer DEFAULT 0 NOT NULL,
	"next_pac_at" timestamp with time zone,
	"pac_simulated" boolean,
	"cufe" text,
	"fiscal_number" text,
	"pac_protocol" text,
	"qr_url" text,
	"pac_error" jsonb,
	"xml_key" text,
	"cafe_key" text,
	"pdf_key" text,
	"public_token" text NOT NULL,
	"charge_attempts" integer DEFAULT 0 NOT NULL,
	"first_charge_at" timestamp with time zone,
	"next_charge_at" timestamp with time zone,
	"dunning_paused" boolean DEFAULT false NOT NULL,
	"dunning_pause_reason" text,
	"lease_until" timestamp with time zone,
	"correlation_id" uuid NOT NULL,
	"tenant_id" text DEFAULT 'vijor' NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	"created_by" text,
	"updated_by" text
);
--> statement-breakpoint
CREATE TABLE "pac_attempts" (
	"id" uuid PRIMARY KEY NOT NULL,
	"doc_kind" text NOT NULL,
	"doc_id" uuid NOT NULL,
	"attempt" integer NOT NULL,
	"outcome" text NOT NULL,
	"code" text,
	"message" text,
	"simulated" boolean NOT NULL,
	"at" timestamp with time zone NOT NULL
);
--> statement-breakpoint
CREATE TABLE "payment_methods" (
	"id" uuid PRIMARY KEY NOT NULL,
	"account_id" uuid NOT NULL,
	"gateway" text NOT NULL,
	"token_ref" text NOT NULL,
	"label" text NOT NULL,
	"status" text DEFAULT 'activo' NOT NULL,
	"is_default" boolean DEFAULT false NOT NULL,
	"simulated" boolean NOT NULL,
	"consent" jsonb NOT NULL,
	"tenant_id" text DEFAULT 'vijor' NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	"created_by" text,
	"updated_by" text
);
--> statement-breakpoint
CREATE TABLE "payment_setups" (
	"id" uuid PRIMARY KEY NOT NULL,
	"account_id" uuid NOT NULL,
	"public_token" text NOT NULL,
	"reason" text NOT NULL,
	"status" text DEFAULT 'pendiente' NOT NULL,
	"gateway" text,
	"session_ref" text,
	"consent" jsonb,
	"expires_at" timestamp with time zone NOT NULL,
	"completed_at" timestamp with time zone,
	"method_id" uuid,
	"tenant_id" text DEFAULT 'vijor' NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	"created_by" text,
	"updated_by" text
);
--> statement-breakpoint
CREATE TABLE "payments" (
	"id" uuid PRIMARY KEY NOT NULL,
	"invoice_id" uuid NOT NULL,
	"account_id" uuid NOT NULL,
	"method_id" uuid,
	"channel" text NOT NULL,
	"kind" text NOT NULL,
	"attempt" integer DEFAULT 0 NOT NULL,
	"idempotency_key" text NOT NULL,
	"status" text NOT NULL,
	"amount" numeric(12, 2) DEFAULT '0.00' NOT NULL,
	"gateway_ref" text,
	"session_ref" text,
	"error_code" text,
	"error_message" text,
	"method_invalid" boolean DEFAULT false NOT NULL,
	"fee_estimated" numeric(12, 2) DEFAULT '0.00' NOT NULL,
	"itbms_withheld" numeric(12, 2) DEFAULT '0.00' NOT NULL,
	"reference" text,
	"requested_at" timestamp with time zone NOT NULL,
	"settled_at" timestamp with time zone,
	"tenant_id" text DEFAULT 'vijor' NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	"created_by" text,
	"updated_by" text
);
--> statement-breakpoint
CREATE TABLE "refunds" (
	"id" uuid PRIMARY KEY NOT NULL,
	"credit_note_id" uuid NOT NULL,
	"payment_id" uuid NOT NULL,
	"idempotency_key" text NOT NULL,
	"amount" numeric(12, 2) DEFAULT '0.00' NOT NULL,
	"status" text NOT NULL,
	"gateway_ref" text,
	"error" text,
	"lease_until" timestamp with time zone,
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
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "sla_breach_kinds" (
	"ticket_id" uuid NOT NULL,
	"kind" text NOT NULL,
	"account_id" uuid NOT NULL,
	"contract_id" uuid NOT NULL,
	"component_id" uuid,
	"breached_at" timestamp with time zone NOT NULL,
	"ignored_reason" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "sla_breach_kinds_ticket_id_kind_pk" PRIMARY KEY("ticket_id","kind")
);
--> statement-breakpoint
CREATE TABLE "sla_breaches" (
	"ticket_id" uuid PRIMARY KEY NOT NULL,
	"number" text NOT NULL,
	"account_id" uuid NOT NULL,
	"contract_id" uuid NOT NULL,
	"component_id" uuid,
	"kinds" jsonb DEFAULT '[]'::jsonb NOT NULL,
	"period" text NOT NULL,
	"breached_at" timestamp with time zone NOT NULL,
	"ignored_reason" text,
	"credit_amount" numeric(12, 2),
	"credit_applied" numeric(12, 2) DEFAULT '0.00' NOT NULL,
	"tenant_id" text DEFAULT 'vijor' NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	"created_by" text,
	"updated_by" text
);
--> statement-breakpoint
CREATE TABLE "subscription_components" (
	"id" uuid PRIMARY KEY NOT NULL,
	"subscription_id" uuid NOT NULL,
	"account_id" uuid NOT NULL,
	"contract_id" uuid NOT NULL,
	"kind" text NOT NULL,
	"plan_code" text NOT NULL,
	"plan_name" text NOT NULL,
	"contract_users" integer DEFAULT 0 NOT NULL,
	"sites" jsonb DEFAULT '[]'::jsonb NOT NULL,
	"start_at" timestamp with time zone NOT NULL,
	"effective_end_at" timestamp with time zone,
	"status" text DEFAULT 'activo' NOT NULL,
	"exit" text,
	"cancelled_at" timestamp with time zone,
	"tenant_id" text DEFAULT 'vijor' NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	"created_by" text,
	"updated_by" text
);
--> statement-breakpoint
CREATE TABLE "subscriptions" (
	"id" uuid PRIMARY KEY NOT NULL,
	"account_id" uuid NOT NULL,
	"sales_contract_id" uuid NOT NULL,
	"contract_number" text,
	"template_version" text,
	"price_terms" jsonb,
	"itbms_rate" numeric(5, 4),
	"combo_percent" numeric(5, 2),
	"signed_monthly_total" numeric(12, 2),
	"warning" text,
	"sla_credit_percent" numeric(5, 2),
	"sla_credit_cap_percent" numeric(5, 2),
	"installation_value" numeric(12, 2),
	"installation_waived" boolean DEFAULT false NOT NULL,
	"term_months" integer DEFAULT 12 NOT NULL,
	"start_at" timestamp with time zone NOT NULL,
	"initial_end_at" timestamp with time zone NOT NULL,
	"end_at" timestamp with time zone NOT NULL,
	"renewed_count" integer DEFAULT 0 NOT NULL,
	"status" text NOT NULL,
	"ended_at" timestamp with time zone,
	"termination" jsonb,
	"correlation_id" uuid NOT NULL,
	"tenant_id" text DEFAULT 'vijor' NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	"created_by" text,
	"updated_by" text
);
--> statement-breakpoint
CREATE TABLE "suspensions" (
	"id" uuid PRIMARY KEY NOT NULL,
	"account_id" uuid NOT NULL,
	"reason" text DEFAULT 'mora' NOT NULL,
	"invoice_ids" jsonb NOT NULL,
	"suspended_at" timestamp with time zone NOT NULL,
	"lifted_at" timestamp with time zone,
	"lifted_reason" text,
	"lifted_by" text,
	"correlation_id" uuid NOT NULL,
	"tenant_id" text DEFAULT 'vijor' NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	"created_by" text,
	"updated_by" text
);
--> statement-breakpoint
CREATE TABLE "usage_user_counts" (
	"id" uuid PRIMARY KEY NOT NULL,
	"component_id" uuid NOT NULL,
	"period" text NOT NULL,
	"counted" integer NOT NULL,
	"contracted_users" integer NOT NULL,
	"billed_amount" numeric(12, 2),
	"version" integer DEFAULT 0 NOT NULL,
	"waived" boolean DEFAULT false NOT NULL,
	"last_event_at" timestamp with time zone NOT NULL,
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
ALTER TABLE "credit_note_lines" ADD CONSTRAINT "credit_note_lines_credit_note_id_credit_notes_id_fk" FOREIGN KEY ("credit_note_id") REFERENCES "public"."credit_notes"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "credit_note_lines" ADD CONSTRAINT "credit_note_lines_invoice_line_id_invoice_lines_id_fk" FOREIGN KEY ("invoice_line_id") REFERENCES "public"."invoice_lines"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "credit_notes" ADD CONSTRAINT "credit_notes_invoice_id_invoices_id_fk" FOREIGN KEY ("invoice_id") REFERENCES "public"."invoices"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "dunning_steps" ADD CONSTRAINT "dunning_steps_invoice_id_invoices_id_fk" FOREIGN KEY ("invoice_id") REFERENCES "public"."invoices"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "invoice_lines" ADD CONSTRAINT "invoice_lines_invoice_id_invoices_id_fk" FOREIGN KEY ("invoice_id") REFERENCES "public"."invoices"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "payments" ADD CONSTRAINT "payments_invoice_id_invoices_id_fk" FOREIGN KEY ("invoice_id") REFERENCES "public"."invoices"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "refunds" ADD CONSTRAINT "refunds_credit_note_id_credit_notes_id_fk" FOREIGN KEY ("credit_note_id") REFERENCES "public"."credit_notes"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "refunds" ADD CONSTRAINT "refunds_payment_id_payments_id_fk" FOREIGN KEY ("payment_id") REFERENCES "public"."payments"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "subscription_components" ADD CONSTRAINT "subscription_components_subscription_id_subscriptions_id_fk" FOREIGN KEY ("subscription_id") REFERENCES "public"."subscriptions"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "usage_user_counts" ADD CONSTRAINT "usage_user_counts_component_id_subscription_components_id_fk" FOREIGN KEY ("component_id") REFERENCES "public"."subscription_components"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "credit_note_lines_ref_uq" ON "credit_note_lines" USING btree ("ref");--> statement-breakpoint
CREATE UNIQUE INDEX "credit_notes_number_uq" ON "credit_notes" USING btree ("number");--> statement-breakpoint
CREATE UNIQUE INDEX "credit_notes_cufe_uq" ON "credit_notes" USING btree ("cufe");--> statement-breakpoint
CREATE INDEX "credit_notes_invoice_idx" ON "credit_notes" USING btree ("invoice_id");--> statement-breakpoint
CREATE UNIQUE INDEX "dunning_steps_uq" ON "dunning_steps" USING btree ("invoice_id","step");--> statement-breakpoint
CREATE INDEX "extra_visits_account_idx" ON "extra_visits" USING btree ("account_id");--> statement-breakpoint
CREATE UNIQUE INDEX "invoice_lines_ref_uq" ON "invoice_lines" USING btree ("ref");--> statement-breakpoint
CREATE INDEX "invoice_lines_invoice_idx" ON "invoice_lines" USING btree ("invoice_id");--> statement-breakpoint
CREATE UNIQUE INDEX "invoices_number_uq" ON "invoices" USING btree ("number");--> statement-breakpoint
CREATE UNIQUE INDEX "invoices_cufe_uq" ON "invoices" USING btree ("cufe");--> statement-breakpoint
CREATE UNIQUE INDEX "invoices_mensual_uq" ON "invoices" USING btree ("account_id","period") WHERE kind = 'mensual';--> statement-breakpoint
CREATE INDEX "invoices_status_idx" ON "invoices" USING btree ("status","next_charge_at");--> statement-breakpoint
CREATE INDEX "invoices_account_idx" ON "invoices" USING btree ("account_id","issued_at");--> statement-breakpoint
CREATE INDEX "pac_attempts_doc_idx" ON "pac_attempts" USING btree ("doc_kind","doc_id");--> statement-breakpoint
CREATE INDEX "payment_methods_account_idx" ON "payment_methods" USING btree ("account_id");--> statement-breakpoint
CREATE UNIQUE INDEX "payment_methods_default_uq" ON "payment_methods" USING btree ("account_id") WHERE is_default and status = 'activo';--> statement-breakpoint
CREATE INDEX "payment_setups_account_idx" ON "payment_setups" USING btree ("account_id","status");--> statement-breakpoint
CREATE INDEX "payment_setups_session_idx" ON "payment_setups" USING btree ("session_ref");--> statement-breakpoint
CREATE UNIQUE INDEX "payments_idem_uq" ON "payments" USING btree ("idempotency_key");--> statement-breakpoint
CREATE UNIQUE INDEX "payments_gateway_ref_uq" ON "payments" USING btree ("channel","gateway_ref");--> statement-breakpoint
CREATE INDEX "payments_invoice_idx" ON "payments" USING btree ("invoice_id");--> statement-breakpoint
CREATE INDEX "payments_session_idx" ON "payments" USING btree ("session_ref");--> statement-breakpoint
CREATE UNIQUE INDEX "refunds_idem_uq" ON "refunds" USING btree ("idempotency_key");--> statement-breakpoint
CREATE INDEX "sla_breach_kinds_account_idx" ON "sla_breach_kinds" USING btree ("account_id","breached_at");--> statement-breakpoint
CREATE INDEX "sla_breaches_account_idx" ON "sla_breaches" USING btree ("account_id","breached_at");--> statement-breakpoint
CREATE UNIQUE INDEX "components_contract_uq" ON "subscription_components" USING btree ("contract_id");--> statement-breakpoint
CREATE INDEX "components_account_idx" ON "subscription_components" USING btree ("account_id");--> statement-breakpoint
CREATE UNIQUE INDEX "subscriptions_sales_uq" ON "subscriptions" USING btree ("sales_contract_id");--> statement-breakpoint
CREATE INDEX "subscriptions_account_idx" ON "subscriptions" USING btree ("account_id","status");--> statement-breakpoint
CREATE UNIQUE INDEX "suspensions_open_uq" ON "suspensions" USING btree ("account_id") WHERE lifted_at is null;--> statement-breakpoint
CREATE INDEX "suspensions_account_idx" ON "suspensions" USING btree ("account_id","suspended_at");--> statement-breakpoint
CREATE UNIQUE INDEX "usage_counts_uq" ON "usage_user_counts" USING btree ("component_id","period");--> statement-breakpoint
CREATE INDEX "audit_log_at_idx" ON "audit_log" USING btree ("at");--> statement-breakpoint
CREATE INDEX "audit_log_entity_idx" ON "audit_log" USING btree ("entity","entity_id");--> statement-breakpoint
CREATE INDEX "outbox_pending_idx" ON "outbox" USING btree ("published_at","occurred_at");