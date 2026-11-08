CREATE TABLE "m365_changes" (
	"id" uuid PRIMARY KEY NOT NULL,
	"account_id" uuid NOT NULL,
	"client_request_id" uuid NOT NULL,
	"action" text NOT NULL,
	"status" text DEFAULT 'pendiente' NOT NULL,
	"user_principal_name" text NOT NULL,
	"display_name" text NOT NULL,
	"m365_user_id" uuid,
	"graph_user_id" text,
	"requested_by_kind" text NOT NULL,
	"requested_by_sub" text NOT NULL,
	"requested_by_name" text,
	"app" text NOT NULL,
	"ticket_id" uuid NOT NULL,
	"error_code" text,
	"error_detail" text,
	"attempts" integer DEFAULT 0 NOT NULL,
	"lease_until" timestamp with time zone,
	"applied_at" timestamp with time zone,
	"simulated" boolean NOT NULL,
	"tenant_id" text DEFAULT 'vijor' NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	"created_by" text,
	"updated_by" text
);
--> statement-breakpoint
CREATE TABLE "m365_sim_directory" (
	"ms_tenant_id" uuid NOT NULL,
	"user_id" text NOT NULL,
	"user_principal_name" text NOT NULL,
	"display_name" text NOT NULL,
	"account_enabled" boolean NOT NULL,
	"sku_ids" jsonb DEFAULT '[]'::jsonb NOT NULL,
	"directory_roles" jsonb DEFAULT '[]'::jsonb NOT NULL,
	"tenant_id" text DEFAULT 'vijor' NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "m365_sim_directory_ms_tenant_id_user_id_pk" PRIMARY KEY("ms_tenant_id","user_id")
);
--> statement-breakpoint
CREATE TABLE "m365_tenants" (
	"account_id" uuid PRIMARY KEY NOT NULL,
	"ms_tenant_id" uuid NOT NULL,
	"domain" text NOT NULL,
	"default_sku_id" uuid NOT NULL,
	"default_sku_name" text NOT NULL,
	"portal_changes_enabled" boolean DEFAULT true NOT NULL,
	"protected_upns" jsonb DEFAULT '[]'::jsonb NOT NULL,
	"licensed_users" integer DEFAULT 0 NOT NULL,
	"enabled_users" integer DEFAULT 0 NOT NULL,
	"licences_total" integer,
	"licences_consumed" integer,
	"last_sync_at" timestamp with time zone,
	"last_sync_error" text,
	"tenant_id" text DEFAULT 'vijor' NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	"created_by" text,
	"updated_by" text
);
--> statement-breakpoint
CREATE TABLE "m365_users" (
	"id" uuid PRIMARY KEY NOT NULL,
	"account_id" uuid NOT NULL,
	"graph_user_id" text NOT NULL,
	"user_principal_name" text NOT NULL,
	"upn_norm" text NOT NULL,
	"display_name" text NOT NULL,
	"enabled" boolean NOT NULL,
	"licensed" boolean NOT NULL,
	"sku_ids" jsonb DEFAULT '[]'::jsonb NOT NULL,
	"privileged" boolean DEFAULT false NOT NULL,
	"source" text NOT NULL,
	"tenant_id" text DEFAULT 'vijor' NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	"created_by" text,
	"updated_by" text
);
--> statement-breakpoint
ALTER TABLE "m365_changes" ADD CONSTRAINT "m365_changes_account_id_accounts_id_fk" FOREIGN KEY ("account_id") REFERENCES "public"."accounts"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "m365_tenants" ADD CONSTRAINT "m365_tenants_account_id_accounts_id_fk" FOREIGN KEY ("account_id") REFERENCES "public"."accounts"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "m365_users" ADD CONSTRAINT "m365_users_account_id_accounts_id_fk" FOREIGN KEY ("account_id") REFERENCES "public"."accounts"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "m365_changes_request_uq" ON "m365_changes" USING btree ("account_id","client_request_id");--> statement-breakpoint
CREATE INDEX "m365_changes_status_idx" ON "m365_changes" USING btree ("status","lease_until");--> statement-breakpoint
CREATE INDEX "m365_changes_account_idx" ON "m365_changes" USING btree ("account_id","created_at");--> statement-breakpoint
CREATE UNIQUE INDEX "m365_sim_upn_uq" ON "m365_sim_directory" USING btree ("ms_tenant_id","user_principal_name");--> statement-breakpoint
CREATE UNIQUE INDEX "m365_tenants_ms_uq" ON "m365_tenants" USING btree ("ms_tenant_id");--> statement-breakpoint
CREATE UNIQUE INDEX "m365_users_upn_uq" ON "m365_users" USING btree ("account_id","upn_norm");--> statement-breakpoint
CREATE UNIQUE INDEX "m365_users_graph_uq" ON "m365_users" USING btree ("account_id","graph_user_id");