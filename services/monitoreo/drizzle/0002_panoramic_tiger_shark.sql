CREATE TABLE "remote_access_log" (
	"id" uuid PRIMARY KEY NOT NULL,
	"rmm_session_id" text NOT NULL,
	"account_id" uuid,
	"agent_id" uuid,
	"rmm_agent_id" text NOT NULL,
	"hostname" text NOT NULL,
	"technician_id" text NOT NULL,
	"technician_name" text,
	"action" text NOT NULL,
	"at" timestamp with time zone NOT NULL,
	"source" text NOT NULL,
	"published" boolean DEFAULT false NOT NULL,
	"tenant_id" text DEFAULT 'vijor' NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	"created_by" text,
	"updated_by" text
);
--> statement-breakpoint
CREATE UNIQUE INDEX "remote_access_log_session_uq" ON "remote_access_log" USING btree ("rmm_session_id");--> statement-breakpoint
CREATE INDEX "remote_access_log_account_idx" ON "remote_access_log" USING btree ("account_id","at");