CREATE TABLE "csat_responses" (
	"ticket_id" uuid PRIMARY KEY NOT NULL,
	"account_id" uuid,
	"wa_id" text NOT NULL,
	"score" integer NOT NULL,
	"at" timestamp with time zone DEFAULT now() NOT NULL
);
