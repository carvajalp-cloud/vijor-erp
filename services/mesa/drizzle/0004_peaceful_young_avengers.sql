-- Phase 8 (ADR-0016, CONTRACT D13 / §5.2): the technical inventory moves to Vijor NetOps. Hand-ordered after
-- db:generate: the data statement first, then the serial index (a retired row never holds its serial, B3), then the
-- generated drops of the RMM columns.
UPDATE equipment SET status = 'retirado', note = trim(both from coalesce(note, '') || ' Inventario técnico trasladado a Vijor NetOps (Fase 8).'), updated_at = now(), updated_by = 'fase8'
 WHERE source = 'rmm' AND status <> 'retirado';--> statement-breakpoint
DROP INDEX IF EXISTS "equipment_serial_uq";--> statement-breakpoint
CREATE UNIQUE INDEX "equipment_serial_uq" ON "equipment" USING btree ("account_id","serial_norm") WHERE serial_norm is not null and status <> 'retirado';--> statement-breakpoint
DROP INDEX "equipment_asset_uq";--> statement-breakpoint
ALTER TABLE "equipment" DROP COLUMN "asset_id";--> statement-breakpoint
ALTER TABLE "equipment" DROP COLUMN "last_seen_at";
