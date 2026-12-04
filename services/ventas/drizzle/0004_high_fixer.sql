CREATE TABLE "import_batches" (
	"id" uuid PRIMARY KEY NOT NULL,
	"filename" text,
	"created" integer NOT NULL,
	"duplicates" integer NOT NULL,
	"rejected" integer NOT NULL,
	"issues" jsonb DEFAULT '[]'::jsonb NOT NULL,
	"tenant_id" text DEFAULT 'vijor' NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	"created_by" text,
	"updated_by" text
);
--> statement-breakpoint
CREATE TABLE "lead_activities" (
	"id" uuid PRIMARY KEY NOT NULL,
	"lead_id" uuid NOT NULL,
	"kind" text NOT NULL,
	"outcome" text,
	"subject" text,
	"notes" text,
	"due_at" timestamp with time zone,
	"done_at" timestamp with time zone,
	"owner_id" text NOT NULL,
	"owner_name" text,
	"auto_key" text,
	"tenant_id" text DEFAULT 'vijor' NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	"created_by" text,
	"updated_by" text
);
--> statement-breakpoint
CREATE TABLE "project_proposals" (
	"id" uuid PRIMARY KEY NOT NULL,
	"number" text NOT NULL,
	"lead_id" uuid NOT NULL,
	"title" text NOT NULL,
	"status" text DEFAULT 'borrador' NOT NULL,
	"lines" jsonb NOT NULL,
	"tax_rate" numeric(5, 4) NOT NULL,
	"subtotal" numeric(12, 2) NOT NULL,
	"tax" numeric(12, 2) NOT NULL,
	"total" numeric(12, 2) NOT NULL,
	"cost_total" numeric(12, 2) NOT NULL,
	"margin_percent" numeric(7, 2),
	"currency" text DEFAULT 'USD' NOT NULL,
	"valid_days" integer NOT NULL,
	"valid_until" timestamp with time zone,
	"payment_terms" text,
	"delivery_terms" text,
	"notes" text,
	"submitted_at" timestamp with time zone,
	"approved_by" text,
	"approved_by_name" text,
	"approved_at" timestamp with time zone,
	"review_note" text,
	"sent_at" timestamp with time zone,
	"decided_at" timestamp with time zone,
	"decision_note" text,
	"pdf_key" text,
	"tenant_id" text DEFAULT 'vijor' NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	"created_by" text,
	"updated_by" text
);
--> statement-breakpoint
CREATE TABLE "sales_team" (
	"owner_id" text PRIMARY KEY NOT NULL,
	"name" text NOT NULL,
	"profile" text,
	"active" boolean DEFAULT true NOT NULL,
	"tenant_id" text DEFAULT 'vijor' NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	"created_by" text,
	"updated_by" text
);
--> statement-breakpoint
ALTER TABLE "leads" ADD COLUMN "owner_name" text;--> statement-breakpoint
ALTER TABLE "leads" ADD COLUMN "funnel_step" text;--> statement-breakpoint
ALTER TABLE "leads" ADD COLUMN "priority" integer;--> statement-breakpoint
ALTER TABLE "leads" ADD COLUMN "prospect_source" text;--> statement-breakpoint
ALTER TABLE "leads" ADD COLUMN "signal" text;--> statement-breakpoint
ALTER TABLE "leads" ADD COLUMN "signal_at" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "leads" ADD COLUMN "sector" text;--> statement-breakpoint
ALTER TABLE "leads" ADD COLUMN "ruc" text;--> statement-breakpoint
ALTER TABLE "leads" ADD COLUMN "employees" integer;--> statement-breakpoint
ALTER TABLE "leads" ADD COLUMN "sites" integer;--> statement-breakpoint
ALTER TABLE "leads" ADD COLUMN "province" text;--> statement-breakpoint
ALTER TABLE "leads" ADD COLUMN "contact_role" text;--> statement-breakpoint
ALTER TABLE "leads" ADD COLUMN "linkedin_url" text;--> statement-breakpoint
ALTER TABLE "leads" ADD COLUMN "website" text;--> statement-breakpoint
ALTER TABLE "leads" ADD COLUMN "estimated_value" numeric(12, 2);--> statement-breakpoint
ALTER TABLE "leads" ADD COLUMN "currency" text DEFAULT 'USD' NOT NULL;--> statement-breakpoint
ALTER TABLE "leads" ADD COLUMN "next_action_at" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "leads" ADD COLUMN "last_touch_at" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "leads" ADD COLUMN "won_at" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "leads" ADD COLUMN "import_batch_id" uuid;--> statement-breakpoint
ALTER TABLE "lead_activities" ADD CONSTRAINT "lead_activities_lead_id_leads_id_fk" FOREIGN KEY ("lead_id") REFERENCES "public"."leads"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "project_proposals" ADD CONSTRAINT "project_proposals_lead_id_leads_id_fk" FOREIGN KEY ("lead_id") REFERENCES "public"."leads"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "lead_activities_lead_idx" ON "lead_activities" USING btree ("lead_id","created_at");--> statement-breakpoint
CREATE INDEX "lead_activities_pending_idx" ON "lead_activities" USING btree ("owner_id","due_at") WHERE "lead_activities"."done_at" is null;--> statement-breakpoint
CREATE INDEX "lead_activities_done_idx" ON "lead_activities" USING btree ("done_at");--> statement-breakpoint
CREATE UNIQUE INDEX "lead_activities_auto_key_uq" ON "lead_activities" USING btree ("auto_key");--> statement-breakpoint
CREATE UNIQUE INDEX "project_proposals_number_uq" ON "project_proposals" USING btree ("number");--> statement-breakpoint
CREATE INDEX "project_proposals_lead_idx" ON "project_proposals" USING btree ("lead_id");--> statement-breakpoint
CREATE INDEX "project_proposals_status_idx" ON "project_proposals" USING btree ("status","created_at");--> statement-breakpoint
CREATE INDEX "leads_owner_next_idx" ON "leads" USING btree ("owner_id","next_action_at");--> statement-breakpoint
CREATE INDEX "leads_ruc_idx" ON "leads" USING btree ("ruc");