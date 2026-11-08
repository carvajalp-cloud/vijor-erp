import { createHash } from "node:crypto";

import { Inject, Injectable } from "@nestjs/common";
import { DB, ENV, LOGGER, type Logger } from "@vijor/service-kit";
import { type SQL, and, asc, desc, eq, gte, lte, sql } from "drizzle-orm";
import { v7 as uuidv7 } from "uuid";

import { CSV_BOM, type CsvCell, ITBMS_BLOCK_LABELS, ITBMS_NOTE, csvLine, num, periodOfDate } from "../domain/index.js";
import * as schema from "../infrastructure/db/index.js";
import type { ExportKind } from "../infrastructure/db/index.js";

import { BATCH, ReportsService } from "./reports.service.js";
import { type Actor, type ContaDb, type ContaEnv, yesNo } from "./support.js";

/** The response slice an export writes to (Express `Response`, typed locally: no new dependency). */
export interface CsvSink {
  status(code: number): unknown;
  setHeader(name: string, value: string): unknown;
  write(chunk: string): boolean;
  once(event: "drain", cb: () => void): unknown;
  end(): unknown;
}

/** One export ready to stream: metadata decided before the first byte, rows produced batch by batch. */
export interface ExportSpec {
  kind: ExportKind;
  fileName: string;
  params: Record<string, string>;
  fromPeriod: string;
  toPeriod: string;
  provisional: boolean;
  header: readonly string[];
  rows: () => AsyncIterable<readonly (readonly CsvCell[])[]>;
}

/** §10 headers, verbatim. */
export const HEADERS = {
  diario: ["Fecha", "Asiento", "Período", "Tipo", "Documento", "Número fiscal", "Tercero", "RUC", "DV", "Código de cuenta", "Cuenta", "Débito", "Crédito", "Descripción", "Documento de prueba", "Registro tardío"],
  balance: ["Código de cuenta", "Cuenta", "Tipo", "Saldo inicial", "Débitos", "Créditos", "Saldo final"],
  mayor: ["Fecha", "Asiento", "Documento", "Tercero", "RUC", "DV", "Descripción", "Débito", "Crédito", "Saldo"],
  itbms: [
    "Mes de registro",
    "Bloque",
    "Mes del documento",
    "Base gravable facturada",
    "ITBMS facturado",
    "Base acreditada (notas de crédito)",
    "ITBMS acreditado",
    "Base neta",
    "ITBMS neto de ventas",
    "ITBMS retenido por tarjeta",
    "ITBMS retenido por clientes",
    "Documentos",
    "Nota",
  ],
  itbms_detalle: ["Fecha", "Tipo", "Número", "Número fiscal", "CUFE", "Cliente", "RUC", "DV", "Base gravable", "ITBMS", "Total", "ITBMS esperado", "Diferencia", "Documento de prueba", "Mes de registro", "Registro tardío"],
  cxc: ["Cliente", "RUC", "DV", "Saldo"],
} as const satisfies Record<ExportKind, readonly string[]>;

const ENTRY_KIND_LABEL = { automatico: "Automático", reverso: "Reverso" } as const;

const suffix = (provisional: boolean) => (provisional ? "-provisional" : "");

async function* once<T>(rows: T[]): AsyncGenerator<T[]> {
  yield await Promise.resolve(rows);
}

/**
 * Accountant exports (D13, F4, §10): CSV generated on demand, streamed in batches of 500 from line/document snapshots,
 * sha256 of the exact bytes computed incrementally and stored in `export_log` (no file is kept anywhere).
 */
@Injectable()
export class ExportsService {
  constructor(
    @Inject(DB) private readonly db: ContaDb,
    @Inject(ENV) private readonly env: ContaEnv,
    @Inject(LOGGER) private readonly log: Logger,
    @Inject(ReportsService) private readonly reports: ReportsService,
  ) {}

  // ---------------------------------------------------------------- specs

  async journal(from: string, to: string): Promise<ExportSpec> {
    this.reports.assertRange(from, to);
    const provisional = await this.reports.provisional("rango", from, to);
    return {
      kind: "diario",
      fileName: `vijor-diario-${from}_${to}${suffix(provisional)}.csv`,
      params: { from, to },
      fromPeriod: from,
      toPeriod: to,
      provisional,
      header: HEADERS.diario,
      rows: () => this.journalRows(from, to),
    };
  }

  private async *journalRows(from: string, to: string): AsyncGenerator<CsvCell[][]> {
    const l = schema.journalLines;
    const e = schema.journalEntries;
    const sd = schema.sourceDocuments;
    const cr = schema.customerRm;
    let cursor: { entryDate: string; number: string; lineNo: number } | null = null;
    for (;;) {
      const conds: SQL[] = [eq(l.tenantId, this.env.TENANT_ID), gte(e.period, from), lte(e.period, to)];
      if (cursor) conds.push(sql`(${e.entryDate}, ${e.number}, ${l.lineNo}) > (${cursor.entryDate}, ${cursor.number}, ${cursor.lineNo})`);
      const rows = await this.db
        .select({
          entryDate: e.entryDate,
          number: e.number,
          period: e.period,
          kind: e.kind,
          late: e.late,
          simulated: e.simulated,
          lineNo: l.lineNo,
          documentNumber: sd.documentNumber,
          fiscalNumber: sd.fiscalNumber,
          thirdPartyName: l.thirdPartyName,
          ruc: sql<string | null>`case when ${sd.thirdPartyPending} then ${cr.ruc} else ${l.thirdPartyRuc} end`,
          dv: sql<string | null>`case when ${sd.thirdPartyPending} then ${cr.dv} else ${l.thirdPartyDv} end`,
          accountCode: l.accountCode,
          accountName: l.accountName,
          debit: l.debit,
          credit: l.credit,
          description: l.description,
        })
        .from(l)
        .innerJoin(e, eq(e.id, l.entryId))
        .leftJoin(sd, eq(sd.id, e.sourceDocumentId))
        .leftJoin(cr, eq(cr.accountId, l.thirdPartyAccountId))
        .where(and(...conds))
        .orderBy(asc(e.entryDate), asc(e.number), asc(l.lineNo))
        .limit(BATCH);
      if (rows.length === 0) return;
      yield rows.map((r) => [
        r.entryDate,
        r.number,
        r.period,
        ENTRY_KIND_LABEL[r.kind],
        r.documentNumber,
        r.fiscalNumber,
        r.thirdPartyName,
        r.ruc,
        r.dv,
        r.accountCode,
        r.accountName,
        num(r.debit),
        num(r.credit),
        r.description,
        yesNo(r.simulated),
        yesNo(r.late),
      ]);
      const last = rows[rows.length - 1];
      if (!last || rows.length < BATCH) return;
      cursor = { entryDate: last.entryDate, number: last.number, lineNo: last.lineNo };
    }
  }

  async trialBalance(from: string, to: string): Promise<ExportSpec> {
    const tb = await this.reports.trialBalance(from, to);
    const rows: CsvCell[][] = tb.rows.map((r) => [r.code, r.name, r.kind, num(r.opening), num(r.debit), num(r.credit), num(r.closing)]);
    rows.push(["", "TOTAL", "", num(tb.totals.opening), num(tb.totals.debit), num(tb.totals.credit), num(tb.totals.closing)]);
    return {
      kind: "balance",
      fileName: `vijor-balance-${from}_${to}${suffix(tb.provisional)}.csv`,
      params: { from, to },
      fromPeriod: from,
      toPeriod: to,
      provisional: tb.provisional,
      header: HEADERS.balance,
      rows: () => once(rows),
    };
  }

  async ledger(code: string, from: string, to: string): Promise<ExportSpec> {
    this.reports.assertRange(from, to);
    const account = await this.reports.ledgerAccount(code);
    const opening = await this.reports.ledgerOpening(account, from);
    const provisional = await this.reports.provisional("saldos", from, to);
    const reports = this.reports;
    return {
      kind: "mayor",
      fileName: `vijor-mayor-${account.code}-${from}_${to}${suffix(provisional)}.csv`,
      params: { account: account.code, from, to },
      fromPeriod: from,
      toPeriod: to,
      provisional,
      header: HEADERS.mayor,
      rows: async function* () {
        yield [["", "", "", "", "", "", "Saldo inicial", "", "", num(opening)]];
        for await (const batch of reports.ledgerBatches(account, from, to, opening)) {
          yield batch.map((r) => [r.entryDate, r.number, r.documentNumber, r.thirdPartyName, r.thirdPartyRuc, r.thirdPartyDv, r.description, num(r.debit), num(r.credit), num(r.balance)]);
        }
      },
    };
  }

  async itbms(from: string, to: string): Promise<ExportSpec> {
    const summary = await this.reports.itbms(from, to);
    const rows: CsvCell[][] = summary.months.map((m) => [
      m.period,
      ITBMS_BLOCK_LABELS[m.block],
      m.documentPeriod,
      num(m.invoicedBase),
      num(m.invoicedItbms),
      num(m.creditedBase),
      num(m.creditedItbms),
      num(m.netBase),
      num(m.netItbms),
      num(m.withheldByCard),
      num(m.withheldByCustomers),
      m.documents,
      ITBMS_NOTE,
    ]);
    return {
      kind: "itbms",
      fileName: `vijor-itbms-${from}_${to}${suffix(summary.provisional)}.csv`,
      params: { from, to },
      fromPeriod: from,
      toPeriod: to,
      provisional: summary.provisional,
      header: HEADERS.itbms,
      rows: () => once(rows),
    };
  }

  async itbmsDetail(from: string, to: string): Promise<ExportSpec> {
    this.reports.assertRange(from, to);
    const provisional = await this.reports.provisional("rango", from, to);
    const reports = this.reports;
    return {
      kind: "itbms_detalle",
      fileName: `vijor-itbms-detalle-${from}_${to}${suffix(provisional)}.csv`,
      params: { from, to },
      fromPeriod: from,
      toPeriod: to,
      provisional,
      header: HEADERS.itbms_detalle,
      rows: async function* () {
        for await (const batch of reports.itbmsDetailBatches(from, to)) {
          yield batch.map((r) => [
            r.date,
            r.kindLabel,
            r.number,
            r.fiscalNumber,
            r.cufe,
            r.company,
            r.ruc,
            r.dv,
            num(r.base),
            num(r.itbms),
            num(r.total),
            r.expectedItbms === null ? null : num(r.expectedItbms),
            r.difference === null ? null : num(r.difference),
            yesNo(r.simulated),
            r.postingPeriod,
            yesNo(r.late),
          ]);
        }
      },
    };
  }

  async receivables(at?: string): Promise<ExportSpec> {
    const r = await this.reports.receivables(at);
    const rows: CsvCell[][] = r.rows.map((x) => [x.company, x.ruc, x.dv, num(x.balance)]);
    rows.push(["TOTAL", "", "", num(r.total)]);
    const period = periodOfDate(r.at);
    return {
      kind: "cxc",
      fileName: `vijor-cxc-${r.at}${suffix(r.provisional)}.csv`,
      params: { at: r.at },
      fromPeriod: period,
      toPeriod: period,
      provisional: r.provisional,
      header: HEADERS.cxc,
      rows: () => once(rows),
    };
  }

  // ---------------------------------------------------------------- streaming + export_log

  /** Streams the CSV (BOM + header + rows, CRLF) and records `export_log` with the sha256 of the exact bytes. */
  async stream(spec: ExportSpec, sink: CsvSink, actor: Actor): Promise<{ sha256: string; rows: number }> {
    const hash = createHash("sha256");
    let count = 0;
    const write = async (chunk: string) => {
      if (chunk === "") return;
      hash.update(chunk, "utf8");
      if (!sink.write(chunk)) await new Promise<void>((resolve) => sink.once("drain", resolve));
    };
    sink.status(200);
    sink.setHeader("content-type", "text/csv; charset=utf-8");
    sink.setHeader("content-disposition", `attachment; filename="${spec.fileName}"`);
    sink.setHeader("cache-control", "no-store");
    await write(CSV_BOM + csvLine(spec.header));
    for await (const batch of spec.rows()) {
      count += batch.length;
      await write(batch.map(csvLine).join(""));
    }
    const sha256 = hash.digest("hex");
    await this.db.insert(schema.exportLog).values({
      id: uuidv7(),
      tenantId: this.env.TENANT_ID,
      kind: spec.kind,
      params: spec.params,
      fromPeriod: spec.fromPeriod,
      toPeriod: spec.toPeriod,
      provisional: spec.provisional,
      rows: count,
      sha256,
      fileName: spec.fileName,
      createdBy: actor.name ? `${actor.name} (${actor.sub})` : actor.sub,
      updatedBy: actor.sub,
    });
    sink.end();
    this.log.info({ kind: spec.kind, rows: count, provisional: spec.provisional }, "accounting export streamed");
    return { sha256, rows: count };
  }

  /** `GET /exports`: the last 100 rows; `changedSinceLast` = the previous row of the same kind and params has another sha. */
  async history() {
    const t = this.env.TENANT_ID;
    const x = schema.exportLog;
    const rows = await this.db
      .select({
        row: x,
        previousSha: sql<string | null>`(select p.sha256 from export_log p where p.tenant_id = ${t} and p.kind = ${x.kind} and p.params = ${x.params} and (p.created_at, p.id) < (${x.createdAt}, ${x.id}) order by p.created_at desc, p.id desc limit 1)`,
      })
      .from(x)
      .where(eq(x.tenantId, t))
      .orderBy(desc(x.createdAt), desc(x.id))
      .limit(100);
    return rows.map(({ row: r, previousSha }) => ({
      id: r.id,
      kind: r.kind,
      fileName: r.fileName,
      params: r.params,
      fromPeriod: r.fromPeriod,
      toPeriod: r.toPeriod,
      provisional: r.provisional,
      rows: r.rows,
      sha256: r.sha256,
      createdBy: r.createdBy,
      createdAt: r.createdAt.toISOString(),
      changedSinceLast: previousSha !== null && previousSha !== r.sha256,
    }));
  }
}
