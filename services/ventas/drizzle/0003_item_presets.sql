CREATE TABLE "item_presets" (
	"id" uuid PRIMARY KEY NOT NULL,
	"kind" text NOT NULL,
	"description" text NOT NULL,
	"unit_price" numeric(12, 2) NOT NULL,
	"billing" text NOT NULL,
	"used_count" integer DEFAULT 0 NOT NULL,
	"tenant_id" text DEFAULT 'vijor' NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	"created_by" text,
	"updated_by" text
);
--> statement-breakpoint
CREATE UNIQUE INDEX "item_presets_description_uq" ON "item_presets" USING btree ("tenant_id","description");