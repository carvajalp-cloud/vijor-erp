import "reflect-metadata";

import { createHash } from "node:crypto";

import { and, desc, eq } from "drizzle-orm";
import request from "supertest";
import { v7 as uuidv7 } from "uuid";
import { afterAll, beforeAll, describe, expect, it } from "vitest";

import { HEADERS } from "../src/application/exports.service.js";
import { ITBMS_NOTE } from "../src/domain/index.js";
import * as schema from "../src/infrastructure/db/index.js";

import {
  type Booted,
  PLAN_40125,
  R1,
  bootConta,
  cleanup,
  creditNotePayload,
  customer,
  invoicePayload,
  meta,
  pa,
  paymentPayload,
} from "./support.js";

/**
 * CONTRACT §17.2 contabilidad — exports (D13, D14, §10) and reports. Periods 2001-08 … 2001-10 only:
 * 2001-08 = month A (invoice R1 + card payment + a pending-RUC invoice), 2001-09 = month B (credit note; later a late
 * invoice dated in 2001-08 once it is closed), 2001-10 open.
 */
let b: Booted;
const customers: string[] = [];
const ADMIN = { sub: "test-admin", name: "TEST Admin" };
const tx = <R>(fn: (t: Parameters<Parameters<Booted["db"]["transaction"]>[0]>[0]) => Promise<R>) => b.db.transaction(fn);

/** Downloads a CSV as raw bytes (no BOM stripping by a text decoder). */
async function csv(path: string): Promise<{ bytes: Buffer; text: string; headers: Record<string, string> }> {
  const res = await request(b.app.getHttpServer())
    .get(`/api/v1/exports/${path}`)
    .buffer(true)
    .parse((r, cb) => {
      const chunks: Buffer[] = [];
      r.on("data", (c: Buffer) => chunks.push(c));
      r.on("end", () => cb(null, Buffer.concat(chunks)));
    })
    .expect(200);
  const bytes: Buffer = res.body;
  return { bytes, text: bytes.toString("utf8"), headers: res.headers };
}
const sha = (b: Buffer) => createHash("sha256").update(b).digest("hex");
const BOM = String.fromCharCode(0xfeff);
const lines = (text: string) => (text.startsWith(BOM) ? text.slice(1) : text).split("\r\n").slice(0, -1);
/** Cells of one CSV line (quotes and doubled quotes honoured). */
function cells(line: string): string[] {
  const out: string[] = [];
  let cur = "";
  let quoted = false;
  for (let i = 0; i < line.length; i++) {
    const ch = line[i];
    if (quoted) {
      if (ch === '"' && line[i + 1] === '"') {
        cur += '"';
        i++;
      } else if (ch === '"') quoted = false;
      else cur += ch;
    } else if (ch === '"') quoted = true;
    else if (ch === ",") {
      out.push(cur);
      cur = "";
    } else cur += ch;
  }
  out.push(cur);
  return out;
}

let accountA: { accountId: string; company: string };
let pendingAccount: string;
let invA: ReturnType<typeof invoicePayload>;
let ncB: ReturnType<typeof creditNotePayload>;

beforeAll(async () => {
  b = await bootConta();
  accountA = await customer(b, { company: `TEST WP6 Pérez, S.A. ${Date.now()}`, ruc: "155586305-2-2014", dv: "47" });
  customers.push(accountA.accountId);
  invA = invoicePayload(accountA, pa(2001, 8, 5), R1);
  await tx((t) => b.posting.recordInvoice(t, invA, meta()));
  await tx((t) => b.posting.recordPayment(t, paymentPayload(invA, pa(2001, 8, 6), { amount: "488.46", fee: "14.54", withheld: "13.13" }), meta()));
  // an invoice whose customer is unknown at posting (RUC/DV resolved at export)
  pendingAccount = uuidv7();
  customers.push(pendingAccount);
  await tx((t) => b.posting.recordInvoice(t, invoicePayload({ accountId: pendingAccount, company: "TEST WP6 Sin RUC" }, pa(2001, 8, 7), PLAN_40125), meta()));
  ncB = creditNotePayload(invA, pa(2001, 9, 2), { subtotal: "375.00", itbms: "26.25", total: "401.25" });
  await tx((t) => b.posting.recordCreditNote(t, ncB, meta()));
});

afterAll(async () => {
  if (b) {
    await cleanup(b.db, customers, b.since);
    await b.app.close();
  }
});

describe("journal export (D13, §10.1)", () => {
  it("is provisional while the month is open, then byte-identical twice once closed (sha in export_log, changedSinceLast false)", async () => {
    const open = await csv("journal.csv?from=2001-08&to=2001-08");
    expect(open.headers["content-disposition"]).toBe('attachment; filename="vijor-diario-2001-08_2001-08-provisional.csv"');
    expect(open.headers["content-type"]).toBe("text/csv; charset=utf-8");

    // the customer appears after posting: the pending RUC/DV cells are resolved through customer_rm
    await tx((t) => b.customers.upsert(t, { accountId: pendingAccount, company: "TEST WP6 Ya con RUC", ruc: "8-NT-1-2345", dv: "09" }, meta()));
    await b.periods.close("2001-08", ADMIN, pa(2001, 9, 1, 8));

    const one = await csv("journal.csv?from=2001-08&to=2001-08");
    const two = await csv("journal.csv?from=2001-08&to=2001-08");
    expect(one.headers["content-disposition"]).toBe('attachment; filename="vijor-diario-2001-08_2001-08.csv"');
    expect([...one.bytes.subarray(0, 3)]).toEqual([0xef, 0xbb, 0xbf]);
    expect(one.text.endsWith("\r\n")).toBe(true);
    expect(sha(one.bytes)).toBe(sha(two.bytes));
    const rows = lines(one.text);
    expect(rows[0]).toBe(HEADERS.diario.join(","));
    expect(rows[0]).toBe(
      "Fecha,Asiento,Período,Tipo,Documento,Número fiscal,Tercero,RUC,DV,Código de cuenta,Cuenta,Débito,Crédito,Descripción,Documento de prueba,Registro tardío",
    );
    // company with a comma is quoted; RUC and DV in separate columns
    expect(rows.some((r) => r.includes(`"${accountA.company}",155586305-2-2014,47,1201,Cuentas por cobrar — clientes,488.46,0.00`))).toBe(true);
    expect(rows.some((r) => r.includes("TEST WP6 Sin RUC,8-NT-1-2345,09,1201"))).toBe(true);
    const debit = rows.slice(1).reduce((s, r) => s + Math.round(Number(cells(r)[11]) * 100), 0);
    const credit = rows.slice(1).reduce((s, r) => s + Math.round(Number(cells(r)[12]) * 100), 0);
    expect(debit).toBeGreaterThan(0);
    expect(debit).toBe(credit);

    const logRows = await b.db.select().from(schema.exportLog).where(and(eq(schema.exportLog.kind, "diario"), eq(schema.exportLog.fromPeriod, "2001-08"), eq(schema.exportLog.provisional, false))).orderBy(desc(schema.exportLog.createdAt));
    expect(logRows[0]?.sha256).toBe(sha(two.bytes));
    expect(logRows[0]?.rows).toBe(rows.length - 1);
    const history = (await request(b.app.getHttpServer()).get("/api/v1/exports").expect(200)).body as { fileName: string; sha256: string; changedSinceLast: boolean }[];
    const mine = history.filter((h) => h.fileName === "vijor-diario-2001-08_2001-08.csv");
    expect(mine.length).toBeGreaterThanOrEqual(2);
    expect(mine.every((h) => !h.changedSinceLast)).toBe(true);
  });

  it("keeps the same sha after an account rename and a cuenta.actualizada with a new company (snapshots)", async () => {
    const before = sha((await csv("journal.csv?from=2001-08&to=2001-08")).bytes);
    const accounts = await b.chart.accounts();
    const cxc = accounts.find((a) => a.code === "1201")!;
    try {
      await request(b.app.getHttpServer()).patch(`/api/v1/accounts/${cxc.id}`).send({ name: "TEST Clientes renombrada" }).expect(200);
      await request(b.app.getHttpServer()).patch(`/api/v1/accounts/${cxc.id}`).send({ code: "1299" }).expect(409);
      await tx((t) => b.customers.upsert(t, { accountId: accountA.accountId, company: "TEST WP6 Otro nombre", ruc: "155586305-2-2014", dv: "47" }, meta()));
      expect(sha((await csv("journal.csv?from=2001-08&to=2001-08")).bytes)).toBe(before);
    } finally {
      await b.db.update(schema.chartAccounts).set({ name: cxc.name }).where(eq(schema.chartAccounts.id, cxc.id));
    }
  });
});

describe("ITBMS summary and detail (D14, M12)", () => {
  it("lists invoices and credit notes per document with fiscal number, CUFE, RUC and DV apart", async () => {
    const d = await csv("itbms-detalle.csv?from=2001-08&to=2001-09");
    const rows = lines(d.text);
    expect(rows[0]).toBe(HEADERS.itbms_detalle.join(","));
    expect(rows).toHaveLength(1 + 3); // two invoices in August + the credit note in September
    const inv = rows.find((r) => r.includes(invA.number))!;
    expect(inv).toContain(`${invA.fiscalNumber},${invA.cufe},"${accountA.company}",155586305-2-2014,47,456.50,31.96,488.46`);
    const nc = rows.find((r) => r.includes(ncB.number))!;
    expect(nc).toContain("Nota de crédito");
    expect(nc).toContain("-375.00,-26.25,-401.25");
  });

  it("puts a late document in the posting month's 'Documentos tardíos' block and never changes the closed month's file", async () => {
    const closedBefore = sha((await csv("itbms.csv?from=2001-08&to=2001-08")).bytes);
    // a document dated in the closed August arrives now → posted late in September
    const late = invoicePayload(accountA, pa(2001, 8, 28), { lines: [{ source: "instalacion", amount: "200.00" }], subtotal: "200.00", discount: "0.00", itbms: "14.00", total: "214.00" });
    await tx((t) => b.posting.recordInvoice(t, late, meta()));
    expect(sha((await csv("itbms.csv?from=2001-08&to=2001-08")).bytes)).toBe(closedBefore);

    const sep = await csv("itbms.csv?from=2001-09&to=2001-09");
    expect(sep.headers["content-disposition"]).toBe('attachment; filename="vijor-itbms-2001-09_2001-09-provisional.csv"');
    const rows = lines(sep.text);
    expect(rows[0]).toBe(HEADERS.itbms.join(","));
    const tardios = rows.find((r) => r.includes("Documentos tardíos"))!;
    expect(tardios.startsWith("2001-09,Documentos tardíos,2001-08,200.00,14.00,0.00,0.00,200.00,14.00,0.00,0.00,1,")).toBe(true);
    expect(rows.slice(1).every((r) => r.endsWith(ITBMS_NOTE))).toBe(true);
    const json = (await request(b.app.getHttpServer()).get("/api/v1/reports/itbms?from=2001-09&to=2001-09").expect(200)).body as { months: { block: string; creditedBase: string }[]; note: string };
    expect(json.note).toBe(ITBMS_NOTE);
    expect(json.months.find((m) => m.block === "mes")?.creditedBase).toBe("375.00");
    const detail = lines((await csv("itbms-detalle.csv?from=2001-09&to=2001-09")).text);
    expect(detail.find((r) => r.includes(late.number))?.endsWith(",2001-09,sí")).toBe(true);
  });
});

describe("trial balance and ledger (§8.1.5)", () => {
  it("balances, carries opening balances and is provisional while an earlier month is open", async () => {
    const tb = (await request(b.app.getHttpServer()).get("/api/v1/reports/trial-balance?from=2001-09&to=2001-09").expect(200)).body as {
      provisional: boolean;
      rows: { code: string; opening: string; debit: string; credit: string; closing: string }[];
      totals: { debit: string; credit: string };
    };
    expect(tb.totals.debit).toBe(tb.totals.credit);
    const cxc = tb.rows.find((r) => r.code === "1201")!;
    // August: 488.46 − 488.46 + 401.25 (pending-RUC invoice) = 401.25 opening; September: −401.25 (credit note) + 214.00 (late invoice)
    expect(cxc).toMatchObject({ opening: "401.25", debit: "214.00", credit: "401.25", closing: "214.00" });
    expect(tb.provisional).toBe(true); // 2001-09 itself is open

    const csvTb = await csv("trial-balance.csv?from=2001-08&to=2001-08");
    // August closed and it is the first month with documents → not provisional
    expect(csvTb.headers["content-disposition"]).toBe('attachment; filename="vijor-balance-2001-08_2001-08.csv"');
    const tbRows = lines(csvTb.text);
    expect(tbRows[0]).toBe(HEADERS.balance.join(","));
    expect(tbRows.at(-1)?.startsWith(",TOTAL,,")).toBe(true);

    // close September while… a month before the first one stays irrelevant; reopen August → September's TB is provisional again
    await b.periods.close("2001-09", ADMIN, pa(2001, 10, 1, 8));
    expect((await b.reports.trialBalance("2001-09", "2001-09")).provisional).toBe(false);
    await b.periods.reopen("2001-08", "TEST reabrir agosto para la prueba", ADMIN);
    expect((await b.reports.trialBalance("2001-09", "2001-09")).provisional).toBe(true);
    expect((await b.reports.itbms("2001-09", "2001-09")).provisional).toBe(false);
    await b.periods.close("2001-08", ADMIN, pa(2001, 9, 1, 8));

    const ledger = await csv("ledger.csv?account=1201&from=2001-09&to=2001-09");
    expect(ledger.headers["content-disposition"]).toBe('attachment; filename="vijor-mayor-1201-2001-09_2001-09.csv"');
    const lr = lines(ledger.text);
    expect(lr[0]).toBe(HEADERS.mayor.join(","));
    expect(lr[1]).toBe(",,,,,,Saldo inicial,,,401.25");
    expect(lr.at(-1)?.endsWith(",214.00")).toBe(true);
    const json = (await request(b.app.getHttpServer()).get("/api/v1/reports/ledger?account=1201&from=2001-09&to=2001-09").expect(200)).body as { opening: string; closing: string; rows: unknown[] };
    expect(json).toMatchObject({ opening: "401.25", closing: "214.00" });
    expect(json.rows).toHaveLength(2);
    await request(b.app.getHttpServer()).get("/api/v1/reports/ledger?account=9999&from=2001-09&to=2001-09").expect(404);
    await request(b.app.getHttpServer()).get("/api/v1/reports/trial-balance?from=2001-10&to=2001-09").expect(400);
    await request(b.app.getHttpServer()).get("/api/v1/reports/trial-balance?from=2001-1&to=2001-09").expect(400);
  });
});
