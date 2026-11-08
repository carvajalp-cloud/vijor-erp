import { Inject, Injectable } from "@nestjs/common";
import { DB, ENV } from "@vijor/service-kit";
import { type SQL, and, desc, eq, exists, inArray, lt, or, sql } from "drizzle-orm";

import { ROLE_LABELS, type Role, draftFor, paDate, resolveRoles, reversalOf, reversalTarget } from "../domain/index.js";
import * as schema from "../infrastructure/db/index.js";

import { type EntryRow, type LineInput, type LineRow, PostingService, docFromJson } from "./posting.service.js";
import { type Actor, type ContaDb, type ContaEnv, type ContaTx, fail } from "./support.js";

export interface EntriesQuery {
  period?: string | undefined;
  account?: string | undefined;
  thirdParty?: string | undefined;
  kind?: "automatico" | "reverso" | undefined;
  late?: boolean | undefined;
  limit: number;
  cursor?: string | undefined;
}

export function entryView(e: EntryRow, documentNumber?: string | null) {
  return {
    id: e.id,
    number: e.number,
    /** `asiento:<docKey>#<n>` or `reverso:<id>` (additive to §5.1, so the demo can check the entry keys). */
    businessKey: e.businessKey,
    entryDate: e.entryDate,
    period: e.period,
    kind: e.kind,
    memo: e.memo,
    late: e.late,
    simulated: e.simulated,
    totalDebit: e.totalDebit,
    totalCredit: e.totalCredit,
    ...(documentNumber ? { documentNumber } : {}),
    ...(e.reversedByEntryId ? { reversedBy: e.reversedByEntryId } : {}),
    ...(e.reversesEntryId ? { reverses: e.reversesEntryId } : {}),
    ...(e.reason ? { reason: e.reason } : {}),
  };
}

export function lineView(l: LineRow) {
  return {
    lineNo: l.lineNo,
    accountCode: l.accountCode,
    accountName: l.accountName,
    role: l.role,
    debit: l.debit,
    credit: l.credit,
    ...(l.thirdPartyName ? { thirdPartyName: l.thirdPartyName } : {}),
    ...(l.thirdPartyRuc ? { thirdPartyRuc: l.thirdPartyRuc } : {}),
    ...(l.thirdPartyDv ? { thirdPartyDv: l.thirdPartyDv } : {}),
    description: l.description,
  };
}

/**
 * Entries (read) and the only correction path, D12 / F2: `reverse` creates the mirror entry (`reverso:<id>`) in the
 * original period while it is open (else the first open period ≥ today's), marks the original `reversed_by_entry_id`
 * (the only update ever made to an entry) and, with `repost`, re-runs the posting rule with the current mapping.
 */
@Injectable()
export class EntriesService {
  constructor(
    @Inject(DB) private readonly db: ContaDb,
    @Inject(ENV) private readonly env: ContaEnv,
    @Inject(PostingService) private readonly posting: PostingService,
  ) {}

  async list(q: EntriesQuery) {
    const e = schema.journalEntries;
    const l = schema.journalLines;
    const conds: SQL[] = [eq(e.tenantId, this.env.TENANT_ID)];
    if (q.period) conds.push(eq(e.period, q.period));
    if (q.kind) conds.push(eq(e.kind, q.kind));
    if (q.late !== undefined) conds.push(eq(e.late, q.late));
    if (q.account) conds.push(exists(this.db.select({ x: sql`1` }).from(l).where(and(eq(l.entryId, e.id), eq(l.accountCode, q.account)))));
    if (q.thirdParty) conds.push(exists(this.db.select({ x: sql`1` }).from(l).where(and(eq(l.entryId, e.id), eq(l.thirdPartyAccountId, q.thirdParty)))));
    if (q.cursor) {
      const [date, number] = q.cursor.split("|");
      if (date && number) conds.push(or(lt(e.entryDate, date), and(eq(e.entryDate, date), lt(e.number, number))) as SQL);
    }
    const rows = await this.db
      .select({ entry: e, documentNumber: schema.sourceDocuments.documentNumber })
      .from(e)
      .leftJoin(schema.sourceDocuments, eq(schema.sourceDocuments.id, e.sourceDocumentId))
      .where(and(...conds))
      .orderBy(desc(e.entryDate), desc(e.number))
      .limit(q.limit + 1);
    const page = rows.slice(0, q.limit);
    const last = page[page.length - 1];
    return {
      items: page.map((r) => entryView(r.entry, r.documentNumber)),
      ...(rows.length > q.limit && last ? { next: `${last.entry.entryDate}|${last.entry.number}` } : {}),
    };
  }

  async get(id: string) {
    const [row] = await this.db
      .select({ entry: schema.journalEntries, doc: schema.sourceDocuments })
      .from(schema.journalEntries)
      .leftJoin(schema.sourceDocuments, eq(schema.sourceDocuments.id, schema.journalEntries.sourceDocumentId))
      .where(and(eq(schema.journalEntries.tenantId, this.env.TENANT_ID), eq(schema.journalEntries.id, id)));
    if (!row) throw fail.notFound("No encontramos ese asiento.");
    const lines = await this.db.select().from(schema.journalLines).where(eq(schema.journalLines.entryId, id)).orderBy(schema.journalLines.lineNo);
    return {
      ...entryView(row.entry, row.doc?.documentNumber),
      documentDate: row.entry.documentDate,
      lines: lines.map(lineView),
      ...(row.doc
        ? {
            sourceDocument: {
              id: row.doc.id,
              kind: row.doc.kind,
              businessKey: row.doc.businessKey,
              documentNumber: row.doc.documentNumber,
              ...(row.doc.fiscalNumber ? { fiscalNumber: row.doc.fiscalNumber } : {}),
              ...(row.doc.cufe ? { cufe: row.doc.cufe } : {}),
            },
          }
        : {}),
    };
  }

  /** Entries of a set of ids with their document numbers (tests, demo). */
  async byIds(ids: string[]) {
    if (ids.length === 0) return [];
    return this.db.select().from(schema.journalEntries).where(inArray(schema.journalEntries.id, ids));
  }

  async reverse(id: string, body: { reason: string; repost: boolean }, actor: Actor, now = new Date()) {
    return this.db.transaction(async (tx) => {
      const [orig] = await tx
        .select()
        .from(schema.journalEntries)
        .where(and(eq(schema.journalEntries.tenantId, this.env.TENANT_ID), eq(schema.journalEntries.id, id)))
        .for("update");
      if (!orig) throw fail.notFound("No encontramos ese asiento.");
      if (orig.kind === "reverso") throw fail.conflict("es_reverso");
      if (orig.reversedByEntryId) throw fail.conflict("ya_revertido");

      const target = await this.reversalPeriod(tx, orig, paDate(now));
      const lines = await this.posting.linesOf(tx, orig.id);
      const mirrored: LineInput[] = reversalOf(
        lines.map((l) => ({
          role: l.role,
          accountId: l.accountId,
          accountCode: l.accountCode,
          accountName: l.accountName,
          debit: l.debit,
          credit: l.credit,
          description: l.description,
          thirdPartyAccountId: l.thirdPartyAccountId,
          thirdPartyName: l.thirdPartyName,
          thirdPartyRuc: l.thirdPartyRuc,
          thirdPartyDv: l.thirdPartyDv,
        })),
      );
      const reversal = await this.posting.insertEntry(
        tx,
        {
          businessKey: `reverso:${orig.id}`,
          sourceDocumentId: orig.sourceDocumentId,
          kind: "reverso",
          entryDate: target.entryDate,
          period: target.period,
          documentDate: orig.documentDate,
          late: false,
          simulated: orig.simulated,
          memo: `Reverso de ${orig.number}: ${orig.memo}`.slice(0, 500),
          reason: body.reason,
          reversesEntryId: orig.id,
        },
        mirrored,
        actor,
      );
      // the only update ever made to an entry (D12)
      await tx
        .update(schema.journalEntries)
        .set({ reversedByEntryId: reversal.id, updatedAt: now, updatedBy: actor.sub })
        .where(eq(schema.journalEntries.id, orig.id));

      let repost: EntryRow | undefined;
      if (body.repost && orig.sourceDocumentId) repost = await this.repost(tx, orig, target, actor);
      return { reversal: entryView(reversal), ...(repost ? { repost: entryView(repost) } : {}) };
    });
  }

  private async reversalPeriod(tx: ContaTx, orig: EntryRow, today: string): Promise<{ period: string; entryDate: string }> {
    for (let i = 0; i < 24; i++) {
      const target = reversalTarget(orig.period, orig.entryDate, await this.posting.closedPeriods(tx), today);
      if (!target) throw fail.conflict("sin_periodo_abierto");
      if ((await this.posting.sharePeriod(tx, target.period)) === "abierto") return target;
    }
    throw fail.conflict("sin_periodo_abierto");
  }

  /** F2 repost: the same source document with the CURRENT mapping, key `asiento:<docKey>#<n+1>`, reversal's period and date. */
  private async repost(tx: ContaTx, orig: EntryRow, target: { period: string; entryDate: string }, actor: Actor): Promise<EntryRow> {
    const [doc] = await tx
      .select()
      .from(schema.sourceDocuments)
      .where(eq(schema.sourceDocuments.id, orig.sourceDocumentId as string))
      .for("update");
    if (!doc) throw fail.notFound("No encontramos el documento de ese asiento.");
    const source = docFromJson(doc.data);
    const draft = draftFor(source);
    if (!draft.ok) throw fail.conflict("rol_sin_cuenta", draft.detail);
    const mapping = await this.posting.mapping(tx);
    const resolved = resolveRoles(draft.draft, mapping.roles);
    if (!resolved.ok) {
      const labels = resolved.missing.map((r: Role) => ROLE_LABELS[r]).join(", ");
      throw fail.conflict("rol_sin_cuenta", `Hay conceptos sin cuenta: ${labels}. Asígnales una cuenta antes de volver a contabilizar.`);
    }
    const third = this.posting.thirdParty(doc);
    const late = target.period !== doc.period;
    const entry = await this.posting.insertEntry(
      tx,
      {
        businessKey: `asiento:${doc.businessKey}#${doc.revision + 1}`,
        sourceDocumentId: doc.id,
        kind: "automatico",
        entryDate: target.entryDate,
        period: target.period,
        documentDate: doc.documentDate,
        late,
        simulated: source.simulated,
        memo: draft.draft.memo,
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
      actor,
    );
    await tx
      .update(schema.sourceDocuments)
      .set({ entryId: entry.id, revision: doc.revision + 1, status: "contabilizado", updatedAt: new Date() })
      .where(eq(schema.sourceDocuments.id, doc.id));
    return entry;
  }
}
