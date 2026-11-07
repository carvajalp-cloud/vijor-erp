ALTER TABLE "addon_rm" ADD COLUMN "billing" text DEFAULT 'mensual' NOT NULL;--> statement-breakpoint
ALTER TABLE "contracts" ADD COLUMN "template_version" text;--> statement-breakpoint
ALTER TABLE "contracts" ADD COLUMN "price_terms" jsonb;--> statement-breakpoint
ALTER TABLE "contracts" ADD COLUMN "pdf_sha256" text;--> statement-breakpoint
ALTER TABLE "contracts" ADD COLUMN "allow_email_otp" boolean DEFAULT false NOT NULL;--> statement-breakpoint
ALTER TABLE "contracts" ADD COLUMN "email_otp_allowed_by" text;--> statement-breakpoint
ALTER TABLE "contracts" ADD COLUMN "email_otp_allowed_at" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "contracts" ADD COLUMN "email_otp_reason" text;--> statement-breakpoint
ALTER TABLE "quotes" ADD COLUMN "kind" text DEFAULT 'plan' NOT NULL;--> statement-breakpoint
ALTER TABLE "quotes" ADD COLUMN "visit_id" uuid;--> statement-breakpoint
ALTER TABLE "quotes" ADD COLUMN "price_terms" jsonb;--> statement-breakpoint
ALTER TABLE "quotes" ADD COLUMN "rejected_at" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "quotes" ADD COLUMN "rejected_from" jsonb;--> statement-breakpoint
ALTER TABLE "quotes" ADD COLUMN "voided_at" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "quotes" ADD COLUMN "void_reason" text;--> statement-breakpoint
ALTER TABLE "signature_events" ADD COLUMN "signer_id_type" text;--> statement-breakpoint
ALTER TABLE "signature_events" ADD COLUMN "signer_id_number" text;--> statement-breakpoint
ALTER TABLE "signature_events" ADD COLUMN "signer_role" text;--> statement-breakpoint
ALTER TABLE "signature_events" ADD COLUMN "authority_declared" boolean DEFAULT false NOT NULL;--> statement-breakpoint
ALTER TABLE "signature_events" ADD COLUMN "remote_access_authorized" boolean DEFAULT false NOT NULL;--> statement-breakpoint
ALTER TABLE "signature_events" ADD COLUMN "verified_phone" text;--> statement-breakpoint
ALTER TABLE "signature_events" ADD COLUMN "otp_code" text;--> statement-breakpoint
ALTER TABLE "signature_events" ADD COLUMN "signed_pdf_sha256" text;--> statement-breakpoint
ALTER TABLE "signature_events" ADD COLUMN "declarations" jsonb DEFAULT '[]'::jsonb NOT NULL;--> statement-breakpoint
CREATE UNIQUE INDEX "quotes_visit_uq" ON "quotes" USING btree ("visit_id") WHERE visit_id is not null;