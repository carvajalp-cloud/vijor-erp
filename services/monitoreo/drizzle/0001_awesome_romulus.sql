ALTER TABLE "link_incidents" ADD COLUMN "carrier_claim_number" text;--> statement-breakpoint
ALTER TABLE "link_incidents" ADD COLUMN "carrier_claim_number_at" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "link_incidents" ADD COLUMN "credit_claim_requested_at" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "link_monitors" ADD COLUMN "carrier_account_ref" text;