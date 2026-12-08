CREATE TABLE "carrier_rm" (
	"code" text PRIMARY KEY NOT NULL,
	"name" text NOT NULL,
	"resale_agreement_in_force" boolean NOT NULL,
	"agreement_ref" text,
	"expires_on" text,
	"active" boolean NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "commissions" (
	"id" uuid PRIMARY KEY NOT NULL,
	"contract_id" uuid NOT NULL,
	"service_proposal_id" uuid,
	"lead_id" uuid NOT NULL,
	"owner_id" text NOT NULL,
	"owner_name" text,
	"eligible" boolean NOT NULL,
	"mrc_part" numeric(12, 2) NOT NULL,
	"nrc_part" numeric(12, 2) NOT NULL,
	"total" numeric(12, 2) NOT NULL,
	"status" text DEFAULT 'por_pagar' NOT NULL,
	"signed_at" timestamp with time zone NOT NULL,
	"paid_invoices" integer DEFAULT 0 NOT NULL,
	"released_at" timestamp with time zone,
	"paid_at" timestamp with time zone,
	"paid_by" text,
	"note" text,
	"tenant_id" text DEFAULT 'vijor' NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	"created_by" text,
	"updated_by" text
);
--> statement-breakpoint
CREATE TABLE "invoice_rm" (
	"invoice_id" uuid PRIMARY KEY NOT NULL,
	"account_id" uuid NOT NULL,
	"number" text,
	"issued_at" timestamp with time zone,
	"paid_at" timestamp with time zone,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "service_proposals" (
	"id" uuid PRIMARY KEY NOT NULL,
	"number" text NOT NULL,
	"lead_id" uuid NOT NULL,
	"status" text DEFAULT 'borrador' NOT NULL,
	"input" jsonb NOT NULL,
	"result" jsonb NOT NULL,
	"price_terms" jsonb NOT NULL,
	"needs_approval" boolean NOT NULL,
	"mrc_total" numeric(12, 2) NOT NULL,
	"nrc_total" numeric(12, 2) NOT NULL,
	"valid_until" timestamp with time zone,
	"quote_id" uuid,
	"owner_id" text NOT NULL,
	"owner_name" text,
	"owner_email" text,
	"submitted_at" timestamp with time zone,
	"approved_by" text,
	"approved_by_name" text,
	"approved_at" timestamp with time zone,
	"review_note" text,
	"sent_at" timestamp with time zone,
	"sent_channel" text,
	"pdf_key" text,
	"tenant_id" text DEFAULT 'vijor' NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	"created_by" text,
	"updated_by" text
);
--> statement-breakpoint
CREATE TABLE "service_rm" (
	"code" text PRIMARY KEY NOT NULL,
	"name" text NOT NULL,
	"summary" text NOT NULL,
	"unit" text NOT NULL,
	"charge_type" text NOT NULL,
	"pricing" text NOT NULL,
	"price" numeric(12, 2) NOT NULL,
	"internal_cost" numeric(12, 2) NOT NULL,
	"min_qty" integer NOT NULL,
	"params" jsonb DEFAULT '{}'::jsonb NOT NULL,
	"sort_order" integer NOT NULL,
	"active" boolean NOT NULL,
	"itbms_rate" numeric(5, 4) NOT NULL,
	"effective_from" timestamp with time zone NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
ALTER TABLE "sales_team" ADD COLUMN "commission_eligible" boolean DEFAULT true NOT NULL;--> statement-breakpoint
ALTER TABLE "sales_team" ADD COLUMN "phone" text;--> statement-breakpoint
ALTER TABLE "sales_team" ADD COLUMN "email" text;--> statement-breakpoint
ALTER TABLE "commissions" ADD CONSTRAINT "commissions_contract_id_contracts_id_fk" FOREIGN KEY ("contract_id") REFERENCES "public"."contracts"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "service_proposals" ADD CONSTRAINT "service_proposals_lead_id_leads_id_fk" FOREIGN KEY ("lead_id") REFERENCES "public"."leads"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "service_proposals" ADD CONSTRAINT "service_proposals_quote_id_quotes_id_fk" FOREIGN KEY ("quote_id") REFERENCES "public"."quotes"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "commissions_contract_uq" ON "commissions" USING btree ("contract_id");--> statement-breakpoint
CREATE INDEX "commissions_status_idx" ON "commissions" USING btree ("status");--> statement-breakpoint
CREATE INDEX "commissions_lead_idx" ON "commissions" USING btree ("lead_id");--> statement-breakpoint
CREATE INDEX "invoice_rm_account_idx" ON "invoice_rm" USING btree ("account_id");--> statement-breakpoint
CREATE UNIQUE INDEX "service_proposals_number_uq" ON "service_proposals" USING btree ("number");--> statement-breakpoint
CREATE INDEX "service_proposals_lead_idx" ON "service_proposals" USING btree ("lead_id");--> statement-breakpoint
CREATE INDEX "service_proposals_status_idx" ON "service_proposals" USING btree ("status","created_at");--> statement-breakpoint
CREATE UNIQUE INDEX "service_proposals_quote_uq" ON "service_proposals" USING btree ("quote_id");