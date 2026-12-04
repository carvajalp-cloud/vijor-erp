CREATE TABLE "renewals" (
	"id" uuid PRIMARY KEY NOT NULL,
	"account_id" uuid NOT NULL,
	"kind" text NOT NULL,
	"description" text NOT NULL,
	"vendor" text,
	"reference" text,
	"quantity" integer,
	"expires_at" timestamp with time zone NOT NULL,
	"notice_days" integer DEFAULT 60 NOT NULL,
	"cost_amount" numeric(12, 2),
	"price_amount" numeric(12, 2),
	"currency" text DEFAULT 'USD' NOT NULL,
	"status" text DEFAULT 'vigente' NOT NULL,
	"previous_id" uuid,
	"closed_at" timestamp with time zone,
	"closed_note" text,
	"last_contact_at" timestamp with time zone,
	"notes" text,
	"tenant_id" text DEFAULT 'vijor' NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	"created_by" text,
	"updated_by" text
);
--> statement-breakpoint
ALTER TABLE "renewals" ADD CONSTRAINT "renewals_account_id_accounts_id_fk" FOREIGN KEY ("account_id") REFERENCES "public"."accounts"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "renewals_status_expires_idx" ON "renewals" USING btree ("status","expires_at");--> statement-breakpoint
CREATE INDEX "renewals_account_idx" ON "renewals" USING btree ("account_id");