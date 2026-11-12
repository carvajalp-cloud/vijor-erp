CREATE TABLE "technical_report_rm" (
	"account_id" uuid NOT NULL,
	"period" text NOT NULL,
	"url" text NOT NULL,
	"published_at" timestamp with time zone NOT NULL,
	"last_event_at" timestamp with time zone NOT NULL,
	"tenant_id" text DEFAULT 'vijor' NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "technical_report_rm_account_id_period_pk" PRIMARY KEY("account_id","period")
);
--> statement-breakpoint
DROP TABLE "alert_rm" CASCADE;--> statement-breakpoint
DROP TABLE "backup_day_rm" CASCADE;--> statement-breakpoint
DROP TABLE "device_count_rm" CASCADE;--> statement-breakpoint
DROP TABLE "link_incident_rm" CASCADE;