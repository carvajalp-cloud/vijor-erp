ALTER TABLE "visits" ADD COLUMN "signer_name" text;--> statement-breakpoint
ALTER TABLE "visits" ADD COLUMN "signer_id_number" text;--> statement-breakpoint
ALTER TABLE "visits" ADD COLUMN "signature_key" text;--> statement-breakpoint
ALTER TABLE "visits" ADD COLUMN "customer_absent" boolean DEFAULT false NOT NULL;--> statement-breakpoint
ALTER TABLE "visits" ADD COLUMN "report_attempts" integer DEFAULT 0 NOT NULL;