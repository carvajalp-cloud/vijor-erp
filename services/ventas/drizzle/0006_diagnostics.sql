CREATE TABLE "diagnostics" (
	"id" uuid PRIMARY KEY NOT NULL,
	"lead_id" uuid NOT NULL,
	"outcome" text NOT NULL,
	"step" text NOT NULL,
	"answers" jsonb,
	"connection" jsonb,
	"bill_key" text,
	"bill_type" text,
	"client" jsonb DEFAULT '{}'::jsonb NOT NULL,
	"tenant_id" text DEFAULT 'vijor' NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	"created_by" text,
	"updated_by" text
);
--> statement-breakpoint
ALTER TABLE "diagnostics" ADD CONSTRAINT "diagnostics_lead_id_leads_id_fk" FOREIGN KEY ("lead_id") REFERENCES "public"."leads"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "diagnostics_lead_idx" ON "diagnostics" USING btree ("lead_id","created_at");