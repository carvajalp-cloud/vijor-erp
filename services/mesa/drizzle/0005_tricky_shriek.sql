CREATE TABLE "customer_claims" (
	"ticket_id" uuid PRIMARY KEY NOT NULL,
	"account_id" uuid,
	"number" text NOT NULL,
	"channel" text NOT NULL,
	"category" text DEFAULT 'otro' NOT NULL,
	"received_at" timestamp with time zone NOT NULL,
	"due_at" timestamp with time zone NOT NULL,
	"status" text DEFAULT 'abierto' NOT NULL,
	"responded_at" timestamp with time zone,
	"response_text" text,
	"response_url" text,
	"responded_by" text,
	"escalated_at" timestamp with time zone,
	"escalation_note" text,
	"closed_at" timestamp with time zone,
	"registered_by" text NOT NULL,
	"state" jsonb DEFAULT '{"sent":{}}'::jsonb NOT NULL,
	"next_check_at" timestamp with time zone,
	"tenant_id" text DEFAULT 'vijor' NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	"created_by" text,
	"updated_by" text
);
--> statement-breakpoint
ALTER TABLE "customer_claims" ADD CONSTRAINT "customer_claims_ticket_id_tickets_id_fk" FOREIGN KEY ("ticket_id") REFERENCES "public"."tickets"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "customer_claims_number_uq" ON "customer_claims" USING btree ("number");--> statement-breakpoint
CREATE INDEX "customer_claims_check_idx" ON "customer_claims" USING btree ("next_check_at");--> statement-breakpoint
CREATE INDEX "customer_claims_status_idx" ON "customer_claims" USING btree ("status","due_at");