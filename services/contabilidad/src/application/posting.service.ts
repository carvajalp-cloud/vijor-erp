import { Inject, Injectable } from "@nestjs/common";
import {
  AsientoPendiente,
  type CostoOperadorAbsorbido,
  type FacturaEmitida,
  type NotaCreditoEmitida,
  type PagoRegistrado,
  type PayloadOf,
  type PendingEntryCode,
  type ReembolsoProcesado,
} from "@vijor/events";
import { ENV, LOGGER, type Logger, OutboxWriter } from "@vijor/service-kit";
import { and, asc, eq, inArray } from "drizzle-orm";
import { v7 as uuidv7 } from "uuid";

import {
  type MappedAccount,
  ROLE_LABELS,
  ROLES,
  type Role,
  type SourceDoc,
  UnbalancedError,
  assertBalanced,
  businessKey,
  draftFor,
  entryNumber,
  normalizeAbsorbedCost,
  normalizeCreditNote,
  normalizeInvoice,
  normalizePayment,
  normalizeRefund,
  paDate,
  periodLabel,
  periodOf,
  postingTarget,
  resolveRoles,
  sumMoney,
} from "../domain/index.js";
import * as schema from "../infrastructure/db/index.js";

import { CustomersService } from "./customers.service.js";
import { type Actor, type ContaEnv, type ContaTx, type EventMeta, SYSTEM_ACTOR, clip } from "./support.js";

export type SourceRow = typeof schema.sourceDocuments.$inferSelect;
export type EntryRow = typeof schema.journalEntries.$inferSelect;
export type LineRow = typeof schema.journalLines.$inferSelect;

/** Pending codes of the event plus the two terminal ones that never alert by themselves. */
type RefusalCode = PendingEntryCode | "importe_cero";

/** `source_documents.data` = the domain `SourceDoc` as JSON (+ `parentKeys`: where payments/credit notes/refunds inherit `simulated`). */
interface StoredDoc extends Record<string, unknown> {
  at: string;
  parentKeys?: string[] | undefined;
}

export function docToJson(doc: SourceDoc, parentKeys: string[] = []): StoredDoc {
  return { ...(doc as unknown as Record<string, unknown>), at: doc.at.toISOString(), ...(parentKeys.length > 0 ? { parentKeys } : {}) };
}

export function docFromJson(data: unknown): SourceDoc {
  const { parentKeys: _p, ...rest } = data as StoredDoc;
  return { ...rest, at: new Date(rest.at) } as unknown as SourceDoc;
}

function parentKeysOf(data: unknown): string[] {
  return (data as StoredDoc).parentKeys ?? [];
}

/** A line about to be inserted: resolved account, its snapshots and the third party. */
export interface LineInput {
  role: string;
  accountId: string;
  accountCode: string;
  accountName: string;
  debit: string;
  credit: string;
  description: string;
  thirdPartyAccountId: string | null;
  thirdPartyName: string | null;
  thirdPartyRuc: string | null;
  thirdPartyDv: string | null;
}

export interface EntryInput {
  businessKey: string;
  sourceDocumentId: string | null;
  kind: "automatico" | "reverso";
  entryDate: string;
  period: string;
  documentDate: string;
  late: boolean;
  simulated: boolean;
  memo: string;
  reason: string | null;
  reversesEntryId: string | null;
}

const MAX_TARGET_TRIES = 24;

/**
 * F1 (CONTRACT §2): money event → `source_documents` (business key, `onConflictDoNothing`) → `draftFor` → `resolveRoles`
 * → period row `FOR SHARE` → `assertBalanced` → number (`entry_counters FOR UPDATE`) → entry + lines with snapshots →
 * document `contabilizado`. Refusals per D4/D7 leave the document `pendiente` (or `ignorado`) and alert once.
 * Every method runs inside the caller's transaction.
 */
@Injectable()
export class PostingService {
  constructor(
    @Inject(ENV) private readonly env: ContaEnv,
    @Inject(LOGGER) private readonly log: Logger,
    @Inject(OutboxWriter) private readonly outbox: OutboxWriter,
    @Inject(CustomersService) private readonly customers: CustomersService,
  ) {}

  // ------------------------------------------------------------------ consumers (tx, payload, meta)

  async recordInvoice(tx: ContaTx, p: PayloadOf<typeof FacturaEmitida>, meta: EventMeta): Promise<void> {
    const doc = normalizeInvoice(p, { simulated: p.pacSimulated });
    await this.store(tx, doc, { meta, customerName: p.company, fiscalNumber: p.fiscalNumber ?? null, cufe: p.cufe, parentKeys: [] });
  }

  async recordPayment(tx: ContaTx, p: PayloadOf<typeof PagoRegistrado>, meta: EventMeta): Promise<void> {
    const doc = normalizePayment(p, { simulated: false });
    await this.store(tx, doc, { meta, customerName: null, fiscalNumber: null, cufe: null, parentKeys: [businessKey.factura(p.invoiceId)] });
  }

  async recordCreditNote(tx: ContaTx, p: PayloadOf<typeof NotaCreditoEmitida>, meta: EventMeta): Promise<void> {
    const doc = normalizeCreditNote(p, { simulated: false });
    await this.store(tx, doc, { meta, customerName: null, fiscalNumber: p.fiscalNumber ?? null, cufe: p.cufe, parentKeys: [businessKey.factura(p.invoiceId)] });
  }

  async recordRefund(tx: ContaTx, p: PayloadOf<typeof ReembolsoProcesado>, meta: EventMeta): Promise<void> {
    const doc = normalizeRefund(p, { simulated: false });
    await this.store(tx, doc, {
      meta,
      customerName: p.company ?? null,
      fiscalNumber: null,
      cufe: null,
      parentKeys: [businessKey.nota_credito(p.creditNoteId), businessKey.pago(p.paymentId)],
    });
  }

  /** A2: `facturacion.costo_operador.absorbido.v1` → cost vs payable to the carrier (business key per contract × site). */
  async recordAbsorbedCost(tx: ContaTx, p: PayloadOf<typeof CostoOperadorAbsorbido>, meta: EventMeta): Promise<void> {
    const doc = normalizeAbsorbedCost(p);
    await this.store(tx, doc, { meta, customerName: p.company ?? null, fiscalNumber: null, cufe: null, parentKeys: [] });
  }

  /**
   * Gastos: a purchase recorded by hand in the ERP (no event). Same path as the money events: source document →
   * draft → roles → entry. The supplier is the entry's third party. Returns the stored row (status contabilizado or
   * pendiente with the reason, e.g. a closed period).
   */
  async recordExpense(tx: ContaTx, doc: Extract<SourceDoc, { kind: "gasto" }>): Promise<SourceRow | null> {
    return this.store(tx, doc, { meta: { eventId: uuidv7() } as EventMeta, customerName: doc.supplierName, fiscalNumber: null, cufe: null, parentKeys: [] });
  }

  // ------------------------------------------------------------------ source document

  private async store(
    tx: ContaTx,
    doc: SourceDoc,
    o: { meta: EventMeta; customerName: string | null; fiscalNumber: string | null; cufe: string | null; parentKeys: string[] },
  ): Promise<SourceRow | null> {
    const now = new Date();
    // Gastos: the third party is the supplier the ERP sent (name, RUC, DV), never a customer of customer_rm
    const supplier = doc.kind === "gasto" ? { ruc: doc.supplierRuc ?? null, dv: doc.supplierDv ?? null } : null;
    const tp = doc.accountId ? await this.customers.find(tx, doc.accountId) : supplier;
    const [row] = await tx
      .insert(schema.sourceDocuments)
      .values({
        id: uuidv7(),
        tenantId: this.env.TENANT_ID,
        businessKey: doc.key,
        kind: doc.kind,
        sourceId: doc.sourceId,
        customerAccountId: doc.accountId ?? null,
        customerName: o.customerName,
        customerRuc: tp?.ruc ?? null,
        customerDv: tp?.dv ?? null,
        thirdPartyPending: doc.kind === "gasto" ? false : !tp?.ruc,
        documentNumber: doc.number,
        fiscalNumber: o.fiscalNumber,
        cufe: o.cufe,
        documentAt: doc.at,
        documentDate: paDate(doc.at),
        period: periodOf(doc.at),
        simulated: doc.simulated,
        data: docToJson(doc, o.parentKeys),
        status: "pendiente",
        eventId: o.meta.eventId,
        firstAttemptAt: now,
      })
      .onConflictDoNothing({ target: [schema.sourceDocuments.tenantId, schema.sourceDocuments.businessKey] })
      .returning();
    if (!row) {
      this.log.debug({ businessKey: doc.key }, "source document already recorded (business key)");
      return null;
    }
    await this.process(tx, row, now);
    return row;
  }

  /**
   * One posting attempt of a `pendiente` document (first time, retry loop, `PUT /roles`, `POST …/retry`). The caller
   * holds the row (`FOR UPDATE` on retries). Returns the resulting status.
   */
  async process(tx: ContaTx, row: SourceRow, now = new Date()): Promise<SourceRow["status"]> {
    let doc = docFromJson(row.data);
    const patch: Partial<typeof schema.sourceDocuments.$inferInsert> = { attempts: row.attempts + 1, updatedAt: now };
    let current: SourceRow = row;

    const parents = parentKeysOf(row.data);
    if (parents.length > 0) {
      const parent = await this.parentOf(tx, parents);
      if (!parent) {
        return this.refuse(tx, current, patch, "factura_desconocida", `Todavía no llegó la factura de este documento (${doc.number}).`, now);
      }
      doc = { ...doc, simulated: parent.simulated };
      patch.simulated = parent.simulated;
      patch.customerName = row.customerName ?? parent.customerName;
      patch.data = docToJson(doc, parents);
      current = { ...current, simulated: parent.simulated, customerName: row.customerName ?? parent.customerName };
    }

    // RUC/DV snapshot refreshed from customer_rm before posting (§11, M9)
    const tp = doc.accountId ? await this.customers.find(tx, doc.accountId) : null;
    if (tp?.ruc) {
      patch.customerRuc = tp.ruc;
      patch.customerDv = tp.dv;
      patch.thirdPartyPending = false;
      current = { ...current, customerRuc: tp.ruc, customerDv: tp.dv, thirdPartyPending: false };
    }

    if (doc.simulated && this.env.ENV_NAME === "prod") {
      return this.refuse(tx, current, patch, "documento_simulado", "Documento de prueba (simulado) recibido en producción: no se contabiliza.", now);
    }

    const draft = draftFor(doc);
    if (!draft.ok) return this.refuse(tx, current, patch, draft.code, draft.detail, now);

    const mapping = await this.mapping(tx);
    const resolved = resolveRoles(draft.draft, mapping.roles);
    if (!resolved.ok) {
      const labels = resolved.missing.map((r) => ROLE_LABELS[r]).join(", ");
      return this.refuse(tx, current, patch, "rol_sin_cuenta", `Conceptos sin cuenta: ${labels}.`, now, resolved.missing);
    }
    try {
      assertBalanced(resolved.lines);
    } catch (err) {
      if (err instanceof UnbalancedError) return this.refuse(tx, current, patch, "descuadre", err.message, now);
      throw err;
    }

    const target = await this.lockTarget(tx, row.documentDate);
    const memo = target.late ? `${draft.draft.memo} · documento de ${periodLabel(row.period)} (período cerrado)` : draft.draft.memo;
    const third = this.thirdParty(current);
    const entry = await this.insertEntry(
      tx,
      {
        businessKey: `asiento:${row.businessKey}#${row.revision + 1}`,
        sourceDocumentId: row.id,
        kind: "automatico",
        entryDate: target.entryDate,
        period: target.period,
        documentDate: row.documentDate,
        late: target.late,
        simulated: doc.simulated,
        memo,
        reason: null,
        reversesEntryId: null,
      },
      resolved.lines.map((l) => ({
        role: l.role,
        accountId: l.accountId,
        accountCode: l.accountCode,
        accountName: mapping.names.get(l.accountId) ?? l.accountCode,
        debit: l.debit,
        credit: l.credit,
        description: l.description,
        ...third,
      })),
      SYSTEM_ACTOR,
    );
    await tx
      .update(schema.sourceDocuments)
      .set({ ...patch, status: "contabilizado", entryId: entry.id, revision: row.revision + 1, errorCode: null, errorDetail: null, missingRoles: null })
      .where(eq(schema.sourceDocuments.id, row.id));
    return "contabilizado";
  }

  /** The first known parent (invoice for payments/credit notes; credit note, else payment, for refunds). */
  private async parentOf(tx: ContaTx, keys: string[]): Promise<SourceRow | null> {
    const rows = await tx
      .select()
      .from(schema.sourceDocuments)
      .where(and(eq(schema.sourceDocuments.tenantId, this.env.TENANT_ID), inArray(schema.sourceDocuments.businessKey, keys)));
    for (const key of keys) {
      const r = rows.find((x) => x.businessKey === key);
      // a parent still waiting for its own invoice does not know whether it is simulated
      if (r && !(r.status === "pendiente" && r.errorCode === "factura_desconocida")) return r;
    }
    return null;
  }

  /** D4/D7 refusals: `pendiente` (or `ignorado` for `documento_simulado` / `importe_cero`) and one alert per document. */
  private async refuse(
    tx: ContaTx,
    row: SourceRow,
    patch: Partial<typeof schema.sourceDocuments.$inferInsert>,
    code: RefusalCode,
    detail: string,
    now: Date,
    missing?: Role[],
  ): Promise<SourceRow["status"]> {
    const status = code === "documento_simulado" || code === "importe_cero" ? "ignorado" : "pendiente";
    const text = clip(detail);
    const firstAttempt = row.firstAttemptAt ?? now;
    const due = code !== "factura_desconocida" || now.getTime() - firstAttempt.getTime() >= this.env.ACCOUNTING_ALERT_DELAY_MS;
    // Gastos are recorded by a person in the ERP, who sees the refusal right away: no alert for them
    const alert = code !== "importe_cero" && row.alertedAt === null && due;
    if (alert && row.kind !== "gasto") {
      await this.outbox.enqueue(
        tx,
        AsientoPendiente,
        {
          sourceDocumentId: row.id,
          businessKey: row.businessKey,
          kind: row.kind,
          ...(row.documentNumber ? { documentNumber: row.documentNumber.slice(0, 40) } : {}),
          documentDate: row.documentDate,
          code,
          ...(missing && missing.length > 0 ? { missingRoles: missing } : {}),
          detail: text,
          at: now.toISOString(),
        },
        { actor: { kind: "system" } },
      );
    }
    await tx
      .update(schema.sourceDocuments)
      .set({
        ...patch,
        status,
        errorCode: code,
        errorDetail: text,
        missingRoles: missing && missing.length > 0 ? missing : null,
        firstAttemptAt: firstAttempt,
        ...(alert ? { alertedAt: now } : {}),
      })
      .where(eq(schema.sourceDocuments.id, row.id));
    if (status === "pendiente") this.log.info({ businessKey: row.businessKey, code }, "document left pending");
    return status;
  }

  // ------------------------------------------------------------------ mapping, periods, numbering, insert

  /** Role → active account map (null = unmapped) and account names for the line snapshots. */
  async mapping(tx: ContaTx): Promise<{ roles: Map<Role, MappedAccount | null>; names: Map<string, string> }> {
    const rows = await tx
      .select({ role: schema.accountRoles.role, accountId: schema.chartAccounts.id, code: schema.chartAccounts.code, name: schema.chartAccounts.name, active: schema.chartAccounts.active })
      .from(schema.accountRoles)
      .leftJoin(schema.chartAccounts, eq(schema.chartAccounts.id, schema.accountRoles.accountId))
      .where(eq(schema.accountRoles.tenantId, this.env.TENANT_ID));
    const roles = new Map<Role, MappedAccount | null>(ROLES.map((r) => [r, null]));
    const names = new Map<string, string>();
    for (const r of rows) {
      if (!(ROLES as readonly string[]).includes(r.role)) continue;
      if (r.accountId && r.code !== null && r.active !== null) {
        roles.set(r.role as Role, { accountId: r.accountId, code: r.code, active: r.active });
        if (r.name !== null) names.set(r.accountId, r.name);
      }
    }
    return { roles, names };
  }

  async closedPeriods(tx: ContaTx): Promise<Set<string>> {
    const rows = await tx
      .select({ period: schema.periods.period })
      .from(schema.periods)
      .where(and(eq(schema.periods.tenantId, this.env.TENANT_ID), eq(schema.periods.status, "cerrado")));
    return new Set(rows.map((r) => r.period));
  }

  /** Inserts the period row `abierto` when missing (lazy, D9) and takes it `FOR SHARE`; returns its status. */
  async sharePeriod(tx: ContaTx, period: string): Promise<"abierto" | "cerrado"> {
    await tx.insert(schema.periods).values({ period, tenantId: this.env.TENANT_ID }).onConflictDoNothing();
    const [p] = await tx
      .select({ status: schema.periods.status })
      .from(schema.periods)
      .where(and(eq(schema.periods.tenantId, this.env.TENANT_ID), eq(schema.periods.period, period)))
      .for("share");
    return p?.status ?? "abierto";
  }

  /** D11: the first open period ≥ the document's, held `FOR SHARE` so a close never interleaves with this posting. */
  private async lockTarget(tx: ContaTx, documentDate: string): Promise<{ period: string; entryDate: string; late: boolean }> {
    for (let i = 0; i < MAX_TARGET_TRIES; i++) {
      const target = postingTarget(documentDate, await this.closedPeriods(tx));
      if ((await this.sharePeriod(tx, target.period)) === "abierto") return target;
    }
    throw new Error(`no open period found for ${documentDate}`);
  }

  /** `AS-YYYY-NNNNNN` from `entry_counters` (`FOR UPDATE`: two concurrent postings get consecutive numbers). */
  private async nextNumber(tx: ContaTx, year: number): Promise<string> {
    await tx.insert(schema.entryCounters).values({ year, tenantId: this.env.TENANT_ID }).onConflictDoNothing();
    const [c] = await tx
      .select({ next: schema.entryCounters.next })
      .from(schema.entryCounters)
      .where(and(eq(schema.entryCounters.tenantId, this.env.TENANT_ID), eq(schema.entryCounters.year, year)))
      .for("update");
    const seq = c?.next ?? 1;
    await tx
      .update(schema.entryCounters)
      .set({ next: seq + 1, updatedAt: new Date() })
      .where(and(eq(schema.entryCounters.tenantId, this.env.TENANT_ID), eq(schema.entryCounters.year, year)));
    return entryNumber(year, seq);
  }

  /** Inserts one balanced entry and its lines (the DB CHECKs back `assertBalanced`). */
  async insertEntry(tx: ContaTx, e: EntryInput, lines: LineInput[], actor: Actor): Promise<EntryRow> {
    assertBalanced(lines);
    const number = await this.nextNumber(tx, Number(e.entryDate.slice(0, 4)));
    const id = uuidv7();
    const [entry] = await tx
      .insert(schema.journalEntries)
      .values({
        id,
        tenantId: this.env.TENANT_ID,
        number,
        ...e,
        totalDebit: sumMoney(lines.map((l) => l.debit)),
        totalCredit: sumMoney(lines.map((l) => l.credit)),
        createdBy: actor.sub,
        updatedBy: actor.sub,
      })
      .returning();
    await tx.insert(schema.journalLines).values(lines.map((l, i) => ({ id: uuidv7(), tenantId: this.env.TENANT_ID, entryId: id, lineNo: i + 1, ...l })));
    return entry as EntryRow;
  }

  thirdParty(row: Pick<SourceRow, "customerAccountId" | "customerName" | "customerRuc" | "customerDv" | "thirdPartyPending">) {
    return {
      thirdPartyAccountId: row.customerAccountId,
      thirdPartyName: row.customerName,
      thirdPartyRuc: row.thirdPartyPending ? null : row.customerRuc,
      thirdPartyDv: row.thirdPartyPending ? null : row.customerDv,
    };
  }

  async linesOf(tx: ContaTx, entryId: string): Promise<LineRow[]> {
    return tx.select().from(schema.journalLines).where(eq(schema.journalLines.entryId, entryId)).orderBy(asc(schema.journalLines.lineNo));
  }
}
