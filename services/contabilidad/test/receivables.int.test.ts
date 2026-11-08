import "reflect-metadata";

import request from "supertest";
import { afterAll, beforeAll, describe, expect, it } from "vitest";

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
  refundPayload,
} from "./support.js";

/** CONTRACT §17.2 contabilidad — receivables per customer (M11, T-CXC shapes) and `cxc.csv`. Dates 2001-11/12 only. */
let b: Booted;
const customers: string[] = [];
const tx = <R>(fn: (t: Parameters<Parameters<Booted["db"]["transaction"]>[0]>[0]) => Promise<R>) => b.db.transaction(fn);

beforeAll(async () => {
  b = await bootConta();
});

afterAll(async () => {
  if (b) {
    await cleanup(b.db, customers, b.since);
    await b.app.close();
  }
});

describe("receivables (M11)", () => {
  it("nets invoice and payment to no row; credit note + rejected refund net to 0.00; a date before the payment shows the balance", async () => {
    const paid = await customer(b, { company: `TEST WP6 CxC Pagado ${Date.now()}` });
    const refunded = await customer(b, { company: `TEST WP6 CxC Reembolso ${Date.now()}`, ruc: "8-123-456", dv: "02" });
    customers.push(paid.accountId, refunded.accountId);

    const inv = invoicePayload(paid, pa(2001, 11, 3), R1);
    await tx((t) => b.posting.recordInvoice(t, inv, meta()));
    await tx((t) => b.posting.recordPayment(t, paymentPayload(inv, pa(2001, 11, 9), { amount: "488.46", fee: "14.54", withheld: "13.13" }), meta()));

    const inv2 = invoicePayload(refunded, pa(2001, 11, 4), PLAN_40125);
    const pay2 = paymentPayload(inv2, pa(2001, 11, 5), { amount: "401.25" });
    const nc = creditNotePayload(inv2, pa(2001, 11, 20), { subtotal: "375.00", itbms: "26.25", total: "401.25" });
    await tx((t) => b.posting.recordInvoice(t, inv2, meta()));
    await tx((t) => b.posting.recordPayment(t, pay2, meta()));
    await tx((t) => b.posting.recordCreditNote(t, nc, meta()));

    const at = async (day: string) =>
      (await request(b.app.getHttpServer()).get(`/api/v1/reports/receivables?at=${day}`).expect(200)).body as {
        at: string;
        provisional: boolean;
        rows: { accountId: string; company: string; ruc: string | null; dv: string | null; balance: string }[];
        total: string;
      };

    const beforePayment = await at("2001-11-08");
    expect(beforePayment.rows.find((r) => r.accountId === paid.accountId)?.balance).toBe("488.46");
    expect(beforePayment.provisional).toBe(true);

    // credit note on a paid invoice: the customer is owed 401.25 until the refund
    const owed = await at("2001-11-25");
    expect(owed.rows.find((r) => r.accountId === paid.accountId)).toBeUndefined();
    expect(owed.rows.find((r) => r.accountId === refunded.accountId)).toMatchObject({ balance: "-401.25", ruc: "8-123-456", dv: "02", company: refunded.company });

    await tx((t) => b.posting.recordRefund(t, refundPayload(nc, pay2.paymentId, pa(2001, 11, 26), { amount: "401.25", status: "rechazado" }), meta()));
    const after = await at("2001-11-30");
    expect(after.rows.find((r) => r.accountId === refunded.accountId)).toBeUndefined();
    expect(after.rows.find((r) => r.accountId === paid.accountId)).toBeUndefined();

    const file = await request(b.app.getHttpServer())
      .get("/api/v1/exports/cxc.csv?at=2001-11-25")
      .buffer(true)
      .parse((r, cb) => {
        const chunks: Buffer[] = [];
        r.on("data", (c: Buffer) => chunks.push(c));
        r.on("end", () => cb(null, Buffer.concat(chunks)));
      })
      .expect(200);
    expect(file.headers["content-disposition"]).toBe('attachment; filename="vijor-cxc-2001-11-25-provisional.csv"');
    const text = (file.body as Buffer).toString("utf8");
    expect(text.startsWith("﻿Cliente,RUC,DV,Saldo\r\n")).toBe(true);
    // the refund dated 2001-11-26 is after the cut: the balance at 2001-11-25 is still −401.25
    expect(text).toContain(`${refunded.company},8-123-456,02,-401.25\r\n`);
    expect(text.endsWith("TOTAL,,,-401.25\r\n")).toBe(true);
  });
});
