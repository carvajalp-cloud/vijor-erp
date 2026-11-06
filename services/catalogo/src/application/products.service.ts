import { Inject, Injectable, NotFoundException } from "@nestjs/common";
import { ProductoActualizado } from "@vijor/events";
import { type AuthUser, DB, type Database, OutboxWriter } from "@vijor/service-kit";
import { and, asc, eq } from "drizzle-orm";

import * as schema from "../infrastructure/db/schema.js";

type Db = Database<typeof schema>;

export interface UpsertProductInput {
  category: (typeof schema.PRODUCT_CATEGORIES)[number];
  name: string;
  summary: string;
  description?: string;
  specs?: Record<string, string>;
  imageKey?: string;
  sortOrder?: number;
  active: boolean;
}

@Injectable()
export class ProductsService {
  constructor(
    @Inject(DB) private readonly db: Db,
    @Inject(OutboxWriter) private readonly outbox: OutboxWriter,
  ) {}

  list(category?: string) {
    const where = category
      ? and(eq(schema.products.active, true), eq(schema.products.category, category as (typeof schema.PRODUCT_CATEGORIES)[number]))
      : eq(schema.products.active, true);
    return this.db.select().from(schema.products).where(where).orderBy(asc(schema.products.category), asc(schema.products.sortOrder), asc(schema.products.name));
  }

  async get(slug: string) {
    const [p] = await this.db.select().from(schema.products).where(eq(schema.products.slug, slug)).limit(1);
    if (!p) throw new NotFoundException(`product ${slug} not found`);
    return p;
  }

  /** Creates or updates an item and emits catalogo.producto.actualizado so the site revalidates. */
  async upsert(slug: string, input: UpsertProductInput, actor: AuthUser | undefined) {
    const by = actor?.sub ?? "system";
    return this.db.transaction(async (tx) => {
      const values = {
        category: input.category,
        name: input.name,
        summary: input.summary,
        description: input.description ?? null,
        specs: input.specs ?? {},
        imageKey: input.imageKey ?? null,
        sortOrder: input.sortOrder ?? 0,
        active: input.active,
        updatedAt: new Date(),
        updatedBy: by,
      };
      const [row] = await tx
        .insert(schema.products)
        .values({ slug, ...values, createdBy: by })
        .onConflictDoUpdate({ target: [schema.products.tenantId, schema.products.slug], set: values })
        .returning();
      await this.outbox.enqueue(tx, ProductoActualizado, { slug, category: row!.category, name: row!.name, active: row!.active }, {
        actor: actor ? { kind: "user", id: actor.sub } : { kind: "system" },
      });
      return row!;
    });
  }
}
