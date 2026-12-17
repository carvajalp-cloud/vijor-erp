CREATE TABLE "agent_permissions" (
	"account_id" uuid PRIMARY KEY NOT NULL,
	"allowed" boolean NOT NULL,
	"by_name" text,
	"at" timestamp with time zone DEFAULT now() NOT NULL
);
