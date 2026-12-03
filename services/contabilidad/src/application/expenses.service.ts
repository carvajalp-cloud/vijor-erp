import { Inject, Injectable } from "@nestjs/common";
import { DB, ENV, LOGGER, type Logger } from "@vijor/service-kit";
import { and, desc, eq, inArray } from "drizzle-orm";
import { v7 as uuidv7 } from "uuid";

import { EXPENSE_CATEGORIES, EXPENSE_LABELS, EXPENSE_PAID_WITH, type ExpenseCategory, type ExpensePaidWith, ROLE_LABELS, businessKey, d, money } from "../domain/index.js";
import * as schema from "../infrastructure/db/index.js";

import { PostingService } from "./posting.service.js";
import { type Actor, type ContaDb, type ContaEnv, fail } from "./support.js";

export interface ExpenseInput {
  date: string; // YYYY-MM-DD (Panamá)
  supplierName: string;
  supplierRuc?: string | undefined;
  supplierDv?: string | undefined;
  documentNumber?: string | undefined;
  description: string;
  category: ExpenseCategory;
  paidWith: ExpensePaidWith;
  total: string;
  itbms: string;
}

export const RECEIPT_TYPES: Readonly<Record<string, true>> = { "image/jpeg": true, "image/png": true, "image/webp": true, "application/pdf": true };
export const RECEIPT_MAX_BYTES = 4 * 1024 * 1024;

/** Gastos (owner 2026-12-03): purchases recorded from the ERP, each with its automatic entry and the invoice photo. */
@Injectable()
export class ExpensesService {
  constructor(
    @Inject(DB) private readonly db: ContaDb,
    @Inject(ENV) private readonly env: ContaEnv,
    @Inject(LOGGER) private readonly log: Logger,
    @Inject(PostingService) private readonly posting: PostingService,
  ) {}

  options() {
    return {
      categories: EXPENSE_CATEGORIES.map((role) => ({ role, label: EXPENSE_LABELS[role], account: ROLE_LABELS[role] })),
      paidWith: EXPENSE_PAID_WITH.map((role) => ({ role, label: EXPENSE_LABELS[role], account: ROLE_LABELS[role] })),
    };
  }

  async create(input: ExpenseInput, actor: Actor) {
    const total = d(input.total);
    const itbms = d(input.itbms);
    if (total.lte(0)) throw fail.badRequest("datos_invalidos", "El total debe ser mayor que 0.");
    if (itbms.lt(0) || itbms.gt(total)) throw fail.badRequest("datos_invalidos", "El ITBMS no puede ser negativo ni mayor que el total.");
    // the Panamá calendar day at noon (UTC−5): never shifts to the day before or after
    const at = new Date(`${input.date}T12:00:00-05:00`);
    if (Number.isNaN(at.getTime())) throw fail.badRequest("datos_invalidos", "La fecha no es válida.");
    if (at.getTime() > Date.now() + 86_400_000) throw fail.badRequest("datos_invalidos", "La fecha no puede ser futura.");
    const id = uuidv7();
    const supplierRuc = input.supplierRuc?.trim() || undefined;
    const supplierDv = input.supplierDv?.trim() || undefined;
    const row = await this.db.transaction((tx) =>
      this.posting.recordExpense(tx, {
        kind: "gasto",
        key: businessKey.gasto(id),
        sourceId: id,
        number: input.documentNumber?.trim() || "S/N",
        supplierName: input.supplierName.trim(),
        ...(supplierRuc ? { supplierRuc } : {}),
        ...(supplierDv ? { supplierDv } : {}),
        at,
        simulated: false,
        category: input.category,
        paidWith: input.paidWith,
        description: input.description.trim(),
        subtotal: money(total.sub(itbms)),
        itbms: money(itbms),
        total: money(total),
      }),
    );
    if (!row) throw fail.internal();
    const [fresh] = await this.db.select().from(schema.sourceDocuments).where(eq(schema.sourceDocuments.id, row.id));
    this.log.info({ sourceDocumentId: row.id, status: fresh?.status, by: actor.sub }, "expense recorded");
    return { id: row.id, status: fresh?.status ?? row.status, entryId: fresh?.entryId ?? null, detail: fresh?.errorDetail ?? null };
  }

  async attachReceipt(id: string, contentType: string, bytes: Buffer, actor: Actor): Promise<void> {
    const [doc] = await this.db
      .select({ id: schema.sourceDocuments.id })
      .from(schema.sourceDocuments)
      .where(and(eq(schema.sourceDocuments.tenantId, this.env.TENANT_ID), eq(schema.sourceDocuments.id, id), eq(schema.sourceDocuments.kind, "gasto")));
    if (!doc) throw fail.notFound("No encontramos ese gasto.");
    const by = actor.name ? `${actor.name} (${actor.sub})` : actor.sub;
    await this.db
      .insert(schema.expenseReceipts)
      .values({ sourceDocumentId: id, contentType, size: bytes.length, bytes, tenantId: this.env.TENANT_ID, createdBy: by, updatedBy: by })
      .onConflictDoUpdate({ target: schema.expenseReceipts.sourceDocumentId, set: { contentType, size: bytes.length, bytes, updatedAt: new Date(), updatedBy: by } });
  }

  async receipt(id: string): Promise<{ contentType: string; bytes: Buffer }> {
    const [r] = await this.db
      .select({ contentType: schema.expenseReceipts.contentType, bytes: schema.expenseReceipts.bytes })
      .from(schema.expenseReceipts)
      .where(and(eq(schema.expenseReceipts.tenantId, this.env.TENANT_ID), eq(schema.expenseReceipts.sourceDocumentId, id)));
    if (!r) throw fail.notFound("Este gasto no tiene foto.");
    return r;
  }

  /** Newest first, with the amounts, the entry state and whether it has a photo. */
  async list(limit: number) {
    const t = schema.sourceDocuments;
    const rows = await this.db
      .select()
      .from(t)
      .where(and(eq(t.tenantId, this.env.TENANT_ID), eq(t.kind, "gasto")))
      .orderBy(desc(t.documentDate), desc(t.id))
      .limit(limit);
    const ids = rows.map((r) => r.id);
    const withPhoto = new Set(
      ids.length === 0
        ? []
        : (await this.db.select({ id: schema.expenseReceipts.sourceDocumentId }).from(schema.expenseReceipts).where(inArray(schema.expenseReceipts.sourceDocumentId, ids))).map((r) => r.id),
    );
    return rows.map((r) => {
      const data = r.data as { category?: string; paidWith?: string; description?: string; subtotal?: string; itbms?: string; total?: string };
      return {
        id: r.id,
        date: r.documentDate,
        period: r.period,
        supplierName: r.customerName,
        supplierRuc: r.customerRuc,
        documentNumber: r.documentNumber,
        description: data.description ?? "",
        category: data.category ?? "",
        categoryLabel: EXPENSE_LABELS[data.category as ExpenseCategory] ?? data.category ?? "",
        paidWith: data.paidWith ?? "",
        paidWithLabel: EXPENSE_LABELS[data.paidWith as ExpensePaidWith] ?? data.paidWith ?? "",
        subtotal: data.subtotal ?? "0.00",
        itbms: data.itbms ?? "0.00",
        total: data.total ?? "0.00",
        status: r.status,
        detail: r.errorDetail,
        entryId: r.entryId,
        hasReceipt: withPhoto.has(r.id),
      };
    });
  }
}
