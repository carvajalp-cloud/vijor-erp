CREATE TABLE "absorbed_costs" (
	"id" uuid PRIMARY KEY NOT NULL,
	"account_id" uuid NOT NULL,
	"subscription_id" uuid NOT NULL,
	"contract_id" uuid NOT NULL,
	"site" text NOT NULL,
	"site_idx" integer NOT NULL,
	"amount" numeric(12, 2) NOT NULL,
	"penalty" numeric(12, 2) NOT NULL,
	"installation" numeric(12, 2) NOT NULL,
	"reference" text,
	"effective_at" timestamp with time zone NOT NULL,
	"tenant_id" text DEFAULT 'vijor' NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	"created_by" text,
	"updated_by" text
);
--> statement-breakpoint
CREATE TABLE "carrier_credits" (
	"id" uuid PRIMARY KEY NOT NULL,
	"account_id" uuid NOT NULL,
	"subscription_id" uuid NOT NULL,
	"component_id" uuid NOT NULL,
	"site" text NOT NULL,
	"recognized_amount" numeric(12, 2) NOT NULL,
	"amount" numeric(12, 2) NOT NULL,
	"reference" text NOT NULL,
	"recognized_on" text NOT NULL,
	"status" text DEFAULT 'pendiente' NOT NULL,
	"invoice_line_id" uuid,
	"tenant_id" text DEFAULT 'vijor' NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	"created_by" text,
	"updated_by" text
);
--> statement-breakpoint
CREATE TABLE "termination_inputs" (
	"contract_id" uuid PRIMARY KEY NOT NULL,
	"subscription_id" uuid NOT NULL,
	"component_id" uuid NOT NULL,
	"account_id" uuid NOT NULL,
	"exit_hint" text,
	"effective_date" text,
	"sites" jsonb DEFAULT '[]'::jsonb NOT NULL,
	"computed" jsonb,
	"computed_at" timestamp with time zone,
	"tenant_id" text DEFAULT 'vijor' NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	"created_by" text,
	"updated_by" text
);
--> statement-breakpoint
CREATE UNIQUE INDEX "absorbed_costs_contract_site_uq" ON "absorbed_costs" USING btree ("contract_id","site_idx");--> statement-breakpoint
CREATE INDEX "carrier_credits_account_idx" ON "carrier_credits" USING btree ("account_id","status");--> statement-breakpoint
CREATE UNIQUE INDEX "carrier_credits_reference_uq" ON "carrier_credits" USING btree ("subscription_id","site","reference");--> statement-breakpoint
CREATE INDEX "termination_inputs_subscription_idx" ON "termination_inputs" USING btree ("subscription_id");