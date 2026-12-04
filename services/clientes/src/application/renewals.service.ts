import { BadRequestException, ConflictException, Inject, Injectable, NotFoundException } from "@nestjs/common";
import { type AuthUser, DB, type Database } from "@vijor/service-kit";
import { and, asc, eq, inArray, lte, type SQL } from "drizzle-orm";
import { v7 as uuidv7 } from "uuid";
import { z } from "zod";

import { checkRenewal, daysLeft, DEFAULT_NOTICE_DAYS, expiryInstant, panamaDate, RENEWAL_KINDS, RenewalError, renewalState, suggestNextExpiry, summarize } from "../domain/renewals.js";
import * as schema from "../infrastructure/db/index.js";

type Db = Database<typeof schema>;
type Row = typeof schema.renewals.$inferSelect;

const date = z.string().regex(/^\d{4}-\d{2}-\d{2}$/);
const money = z.string().regex(/^\d{1,10}(\.\d{1,2})?$/);

export const renewalBody = z
  .object({
    kind: z.enum(RENEWAL_KINDS),
    description: z.string().trim().min(2).max(200),
    vendor: z.string().trim().max(120).optional(),
    reference: z.string().trim().max(120).optional(),
    quantity: z.number().int().min(1).max(100_000).optional(),
    expiresOn: date,
    noticeDays: z.number().int().min(1).max(365).optional(),
    costAmount: money.optional(),
    priceAmount: money.optional(),
    notes: z.string().trim().max(2000).optional(),
  })
  .strict();
export type RenewalBody = z.infer<typeof renewalBody>;
export const renewalPatch = renewalBody.partial().extend({ contacted: z.literal(true).optional() }).strict();
export const renewBody = z.object({ expiresOn: date, costAmount: money.optional(), priceAmount: money.optional(), reference: z.string().trim().max(120).optional(), note: z.string().trim().max(500).optional() }).strict();
export const closeBody = z.object({ status: z.enum(["no_renovar", "cancelado"]), note: z.string().trim().min(2).max(500) }).strict();
export const listRenewalsQuery = z
  .object({
    state: z.enum(["al_dia", "por_vencer", "vencido", "cerrado", "abiertos"]).optional(),
    /** Only open rows expiring within N days (expired included). */
    within: z.coerce.number().int().min(0).max(3650).optional(),
    accountId: z.string().uuid().optional(),
    limit: z.coerce.number().int().min(1).max(500).default(200),
  })
  .strict();

const toDate = (on: string, path = "expiresOn") => {
  try {
    return expiryInstant(on);
  } catch {
    throw new BadRequestException({ message: "validation failed", errors: [{ path, code: "fecha_invalida", message: "Fecha no válida." }] });
  }
};

/** Phase 8: renewals per account — the supervisora's 60-day calls and the vendedora's upsell list. */
@Injectable()
export class RenewalsService {
  constructor(@Inject(DB) private readonly db: Db) {}

  private view(r: Row & { account?: { id: string; company: string; status: string } | undefined }, now: Date) {
    return { ...r, expiresOn: panamaDate(r.expiresAt), daysLeft: daysLeft(r.expiresAt, now), state: renewalState(r, now), suggestedNext: suggestNextExpiry(r.expiresAt) };
  }

  async list(q: z.infer<typeof listRenewalsQuery>, now = new Date()) {
    const conds: SQL[] = [];
    if (q.accountId) conds.push(eq(schema.renewals.accountId, q.accountId));
    if (q.state && q.state !== "cerrado") conds.push(eq(schema.renewals.status, "vigente"));
    if (q.state === "cerrado") conds.push(inArray(schema.renewals.status, ["renovado", "no_renovar", "cancelado"]));
    if (q.within !== undefined) {
      conds.push(eq(schema.renewals.status, "vigente"));
      conds.push(lte(schema.renewals.expiresAt, new Date(now.getTime() + (q.within + 1) * 86_400_000)));
    }
    const rows = await this.db.query.renewals.findMany({
      where: conds.length ? and(...conds) : undefined,
      orderBy: [asc(schema.renewals.expiresAt)],
      limit: q.limit,
      with: { account: { columns: { id: true, company: true, status: true } } },
    });
    const views = rows.map((r) => this.view(r, now));
    return q.state && q.state !== "abiertos" ? views.filter((v) => v.state === q.state) : views;
  }

  async summary(now = new Date()) {
    const rows = await this.db.select({ status: schema.renewals.status, expiresAt: schema.renewals.expiresAt, noticeDays: schema.renewals.noticeDays }).from(schema.renewals).where(eq(schema.renewals.status, "vigente"));
    return summarize(rows, now);
  }

  async get(id: string, now = new Date()) {
    const r = await this.db.query.renewals.findFirst({ where: eq(schema.renewals.id, id), with: { account: { columns: { id: true, company: true, status: true } } } });
    if (!r) throw new NotFoundException(`renewal ${id} not found`);
    return this.view(r, now);
  }

  async create(accountId: string, body: RenewalBody, actor: AuthUser | undefined) {
    const acc = await this.db.query.accounts.findFirst({ where: eq(schema.accounts.id, accountId), columns: { id: true } });
    if (!acc) throw new NotFoundException(`account ${accountId} not found`);
    const by = actor?.sub ?? "system";
    const [row] = await this.db
      .insert(schema.renewals)
      .values({
        id: uuidv7(),
        accountId,
        kind: body.kind,
        description: body.description,
        vendor: body.vendor ?? null,
        reference: body.reference ?? null,
        quantity: body.quantity ?? null,
        expiresAt: toDate(body.expiresOn),
        noticeDays: body.noticeDays ?? DEFAULT_NOTICE_DAYS,
        costAmount: body.costAmount ?? null,
        priceAmount: body.priceAmount ?? null,
        notes: body.notes ?? null,
        createdBy: by,
        updatedBy: by,
      })
      .returning();
    return this.view(row!, new Date());
  }

  async update(id: string, body: z.infer<typeof renewalPatch>, actor: AuthUser | undefined) {
    const now = new Date();
    const patch: Partial<typeof schema.renewals.$inferInsert> = { updatedAt: now, updatedBy: actor?.sub ?? "system" };
    for (const k of ["kind", "description", "vendor", "reference", "quantity", "noticeDays", "costAmount", "priceAmount", "notes"] as const) {
      if (body[k] !== undefined) (patch as Record<string, unknown>)[k] = body[k];
    }
    if (body.expiresOn) patch.expiresAt = toDate(body.expiresOn);
    if (body.contacted) patch.lastContactAt = now;
    const [row] = await this.db.update(schema.renewals).set(patch).where(and(eq(schema.renewals.id, id), eq(schema.renewals.status, "vigente"))).returning();
    if (!row) throw new ConflictException({ message: "closed", errors: [{ path: "id", code: "renovacion_cerrada", message: "Solo se edita un vencimiento vigente." }] });
    return this.view(row, now);
  }

  async renew(id: string, body: z.infer<typeof renewBody>, actor: AuthUser | undefined) {
    const by = actor?.sub ?? "system";
    const now = new Date();
    return this.db.transaction(async (tx) => {
      const [cur] = await tx.select().from(schema.renewals).where(eq(schema.renewals.id, id)).for("update");
      if (!cur) throw new NotFoundException(`renewal ${id} not found`);
      const next = toDate(body.expiresOn);
      try {
        checkRenewal(cur, next);
      } catch (e) {
        if (e instanceof RenewalError) throw new ConflictException({ message: e.message, errors: [{ path: "expiresOn", code: e.code, message: e.message }] });
        throw e;
      }
      await tx.update(schema.renewals).set({ status: "renovado", closedAt: now, closedNote: body.note ?? null, updatedAt: now, updatedBy: by }).where(eq(schema.renewals.id, id));
      const [row] = await tx
        .insert(schema.renewals)
        .values({
          id: uuidv7(),
          accountId: cur.accountId,
          kind: cur.kind,
          description: cur.description,
          vendor: cur.vendor,
          reference: body.reference ?? cur.reference,
          quantity: cur.quantity,
          expiresAt: next,
          noticeDays: cur.noticeDays,
          costAmount: body.costAmount ?? cur.costAmount,
          priceAmount: body.priceAmount ?? cur.priceAmount,
          currency: cur.currency,
          previousId: cur.id,
          notes: cur.notes,
          createdBy: by,
          updatedBy: by,
        })
        .returning();
      return this.view(row!, now);
    });
  }

  async close(id: string, body: z.infer<typeof closeBody>, actor: AuthUser | undefined) {
    const now = new Date();
    const [row] = await this.db
      .update(schema.renewals)
      .set({ status: body.status, closedAt: now, closedNote: body.note, updatedAt: now, updatedBy: actor?.sub ?? "system" })
      .where(and(eq(schema.renewals.id, id), eq(schema.renewals.status, "vigente")))
      .returning();
    if (!row) throw new ConflictException({ message: "closed", errors: [{ path: "id", code: "renovacion_cerrada", message: "Este vencimiento ya estaba cerrado." }] });
    return this.view(row, now);
  }
}
