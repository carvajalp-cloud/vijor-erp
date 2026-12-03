import { Inject, Injectable, NotFoundException } from "@nestjs/common";
import { type AuthUser, DB, type Database } from "@vijor/service-kit";
import { asc, desc, eq, sql } from "drizzle-orm";
import { v7 as uuidv7 } from "uuid";

import * as schema from "../infrastructure/db/index.js";

type Db = Database<typeof schema>;

export interface PresetInput {
  kind: "computadoras" | "impresoras" | "redes" | "camaras" | "licencias" | "proyecto";
  description: string;
  unitPrice: string;
  billing: "unico" | "mensual";
}

/** "Mis productos" (ERP quote form): saved lines, most used first. */
@Injectable()
export class PresetsService {
  constructor(@Inject(DB) private readonly db: Db) {}

  list() {
    return this.db.select().from(schema.itemPresets).orderBy(desc(schema.itemPresets.usedCount), asc(schema.itemPresets.description)).limit(300);
  }

  /** Same description = the saved line is updated (new price or billing), never duplicated. */
  async save(input: PresetInput, actor: AuthUser | undefined) {
    const by = actor?.email ?? actor?.sub ?? "erp";
    const description = input.description.trim().replace(/\s+/g, " ");
    const [row] = await this.db
      .insert(schema.itemPresets)
      .values({ id: uuidv7(), kind: input.kind, description, unitPrice: input.unitPrice, billing: input.billing, createdBy: by, updatedBy: by })
      .onConflictDoUpdate({
        target: [schema.itemPresets.tenantId, schema.itemPresets.description],
        set: { kind: input.kind, unitPrice: input.unitPrice, billing: input.billing, updatedAt: new Date(), updatedBy: by },
      })
      .returning();
    return row;
  }

  async remove(id: string) {
    const r = await this.db.delete(schema.itemPresets).where(eq(schema.itemPresets.id, id)).returning({ id: schema.itemPresets.id });
    if (r.length === 0) throw new NotFoundException(`preset ${id} not found`);
  }

  /** Counted when a quote uses it, so the most used come first. */
  async used(ids: string[]) {
    for (const id of ids) await this.db.update(schema.itemPresets).set({ usedCount: sql`${schema.itemPresets.usedCount} + 1` }).where(eq(schema.itemPresets.id, id));
  }
}
