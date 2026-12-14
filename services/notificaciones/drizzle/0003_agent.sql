CREATE TABLE "agent_handoffs" (
	"wa_id" text PRIMARY KEY NOT NULL,
	"until" timestamp with time zone NOT NULL,
	"reason" text NOT NULL,
	"at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "agent_jobs" (
	"id" uuid PRIMARY KEY NOT NULL,
	"message_id" text NOT NULL,
	"wa_id" text NOT NULL,
	"conversation_id" uuid NOT NULL,
	"text" text,
	"status" text DEFAULT 'pending' NOT NULL,
	"outcome" text,
	"attempts" integer DEFAULT 0 NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "agent_turns" (
	"id" uuid PRIMARY KEY NOT NULL,
	"wa_id" text NOT NULL,
	"message_id" text NOT NULL,
	"action" text NOT NULL,
	"input_tokens" integer DEFAULT 0 NOT NULL,
	"output_tokens" integer DEFAULT 0 NOT NULL,
	"cost_micros" integer DEFAULT 0 NOT NULL,
	"at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE UNIQUE INDEX "agent_jobs_message_uq" ON "agent_jobs" USING btree ("message_id");--> statement-breakpoint
CREATE INDEX "agent_jobs_status_idx" ON "agent_jobs" USING btree ("status","created_at");--> statement-breakpoint
CREATE INDEX "agent_turns_wa_idx" ON "agent_turns" USING btree ("wa_id","at");--> statement-breakpoint
CREATE INDEX "agent_turns_at_idx" ON "agent_turns" USING btree ("at");