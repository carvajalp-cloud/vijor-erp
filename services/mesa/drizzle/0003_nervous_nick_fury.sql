CREATE TABLE "kpi_snapshots" (
	"period" text PRIMARY KEY NOT NULL,
	"computed_at" timestamp with time zone NOT NULL,
	"report" jsonb NOT NULL,
	"tenant_id" text DEFAULT 'vijor' NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "security_incidents" (
	"ticket_id" uuid PRIMARY KEY NOT NULL,
	"account_id" uuid NOT NULL,
	"known_at" timestamp with time zone NOT NULL,
	"deadline_at" timestamp with time zone NOT NULL,
	"status" text DEFAULT 'abierto' NOT NULL,
	"detected_by" text NOT NULL,
	"personal_data" text DEFAULT 'por_determinar' NOT NULL,
	"summary" text,
	"measures" text,
	"data_categories" jsonb DEFAULT '[]'::jsonb NOT NULL,
	"affected_estimate" integer,
	"confirmed_by" text NOT NULL,
	"confirmed_at" timestamp with time zone NOT NULL,
	"customer_reported_at" timestamp with time zone,
	"closed_reason" text,
	"close_note" text,
	"closed_at" timestamp with time zone,
	"closed_by" text,
	"state" jsonb DEFAULT '{"sent":{},"skipped":[]}'::jsonb NOT NULL,
	"next_check_at" timestamp with time zone,
	"tenant_id" text DEFAULT 'vijor' NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	"created_by" text,
	"updated_by" text
);
--> statement-breakpoint
ALTER TABLE "visits" ADD COLUMN "extra_quote_status" text;--> statement-breakpoint
ALTER TABLE "visits" ADD COLUMN "extra_quote_id" uuid;--> statement-breakpoint
ALTER TABLE "visits" ADD COLUMN "extra_quote_number" text;--> statement-breakpoint
ALTER TABLE "visits" ADD COLUMN "extra_quote_valid_until" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "security_incidents" ADD CONSTRAINT "security_incidents_ticket_id_tickets_id_fk" FOREIGN KEY ("ticket_id") REFERENCES "public"."tickets"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "security_incidents_check_idx" ON "security_incidents" USING btree ("next_check_at");--> statement-breakpoint
CREATE INDEX "security_incidents_account_idx" ON "security_incidents" USING btree ("account_id","known_at");--> statement-breakpoint
CREATE INDEX "visits_extra_quote_idx" ON "visits" USING btree ("extra_quote_status","extra_quote_valid_until");