ALTER TABLE "visits" DROP CONSTRAINT "visits_slot_id_tech_slots_id_fk";
--> statement-breakpoint
ALTER TABLE "visits" ALTER COLUMN "slot_id" DROP NOT NULL;--> statement-breakpoint
ALTER TABLE "visits" ADD COLUMN "scheduled_at" timestamp with time zone NOT NULL;--> statement-breakpoint
ALTER TABLE "visits" ADD CONSTRAINT "visits_slot_id_tech_slots_id_fk" FOREIGN KEY ("slot_id") REFERENCES "public"."tech_slots"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "visits_scheduled_idx" ON "visits" USING btree ("scheduled_at");