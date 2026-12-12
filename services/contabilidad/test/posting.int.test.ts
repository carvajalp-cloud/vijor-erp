import "reflect-metadata";

import { readFileSync, readdirSync, statSync } from "node:fs";
import { join } from "node:path";

import { CuentaCreada } from "@vijor/events";
import { EventBus, LOGGER, type Logger, buildEnvelope } from "@vijor/service-kit";
import { and, count, eq, sql } from "drizzle-orm";
import request from "supertest";
import { v7 as uuidv7 } from "uuid";
import { afterAll, beforeAll, describe, expect, it } from "vitest";

import { ChartSeed, DEFAULT_CHART } from "../src/application/chart.seed.js";
import { ROLES } from "../src/domain/index.js";
import * as schema from "../src/infrastructure/db/index.js";

import {
  type Booted,
  PLAN_40125,
  R1,
  bootConta,
  cleanup,
  creditNotePayload,
  customer,
  docByKey,
  entryOf,
  invoicePayload,
  meta,
  outboxPayloads,
  pa,
  paymentPayload,
  refundPayload,
  shape,
  snapshotRoles,
} from "./support.js";

/** CONTRACT §17.2 contabilidad — posting rules, idempotency, pending documents and alerts. Documents dated in 2001-01/02 only. */
let b: Booted;
const customers: string[] = [];
const ASIENTO_PENDIENTE = "contabilidad.asiento.pendiente.v1";
const sorted = (xs: string[]) => [...xs].sort();

beforeAll(async () => {
  b = await bootConta();
});

afterAll(async () => {
  if (b) {
    await cleanup(b.db, customers, b.since);
    await b.app.close();
  }
});

async function cust(opts: Parameters<typeof customer>[1] = {}) {
  const c = await customer(b, opts);
  customers.push(c.accountId);
  return c;
}
const tx = <R>(fn: (t: Parameters<Parameters<Booted["db"]["transaction"]>[0]>[0]) => Promise<R>) => b.db.transaction(fn);

describe("chart seed", () => {
  it("seeds the default chart and one row per role once (counts follow DEFAULT_CHART and ROLES), and leaves no role unmapped", async () => {
    const [seeded] = await b.db.select({ n: count() }).from(schema.chartAccounts).where(and(eq(schema.chartAccounts.tenantId, b.env.TENANT_ID), eq(schema.chartAccounts.seeded, true)));
    expect(seeded?.n).toBe(DEFAULT_CHART.length);
    const [roles] = await b.db.select({ n: count() }).from(schema.accountRoles).where(eq(schema.accountRoles.tenantId, b.env.TENANT_ID));
    expect(roles?.n).toBe(ROLES.length);
    expect(await b.app.get(ChartSeed).seed()).toBe(false);
    const [again] = await b.db.select({ n: count() }).from(schema.chartAccounts).where(and(eq(schema.chartAccounts.tenantId, b.env.TENANT_ID), eq(schema.chartAccounts.seeded, true)));
    expect(again?.n).toBe(DEFAULT_CHART.length);
    expect(await b.chart.unmappedRoles()).toEqual([]);
    const res = await request(b.app.getHttpServer()).get("/api/v1/status").expect(200);
    expect(res.body).toMatchObject({ envName: "test", chartAccounts: expect.any(Number), unmappedRoles: [], itbmsRate: "0.07" });
    expect(res.body.lag).toHaveProperty("facturacion");
    expect(res.body.lag).toHaveProperty("clientes");
  });
});

describe("posting rules (R1, R7, R12, R15, R16, R17) and idempotency", () => {
  it("posts R1 balanced with account and third-party snapshots; the same invoice twice (two event ids) posts once", async () => {
    const c = await cust();
    const inv = invoicePayload(c, pa(2001, 1, 10), R1);
    await tx((t) => b.posting.recordInvoice(t, inv, meta()));
    await tx((t) => b.posting.recordInvoice(t, inv, meta()));
    const key = `factura:${inv.invoiceId}`;
    const doc = await docByKey(b.db, key);
    expect(doc).toMatchObject({ status: "contabilizado", revision: 1, cufe: inv.cufe, fiscalNumber: inv.fiscalNumber, customerName: c.company, customerRuc: "155586305-2-2014", customerDv: "47", thirdPartyPending: false, simulated: true });
    const { entry, lines } = await entryOf(b.db, key);
    expect(entry).toMatchObject({ kind: "automatico", period: "2001-01", entryDate: "2001-01-10", totalDebit: "525.96", totalCredit: "525.96", late: false, simulated: true });
    expect(entry?.number).toMatch(/^AS-2001-\d{6,}$/);
    expect(sorted(shape(lines))).toEqual(
      sorted(["cxc_clientes 488.46/0.00", "ingreso_soporte 0.00/415.00", "ingreso_conecta 0.00/79.00", "descuento_combo 37.50/0.00", "itbms_por_pagar 0.00/31.96"]),
    );
    const cxc = lines.find((l) => l.role === "cxc_clientes");
    expect(cxc).toMatchObject({ accountCode: "1201", accountName: "Cuentas por cobrar — clientes", thirdPartyAccountId: c.accountId, thirdPartyName: c.company, thirdPartyRuc: "155586305-2-2014", thirdPartyDv: "47" });
    const [n] = await b.db.select({ n: count() }).from(schema.journalEntries).where(sql`${schema.journalEntries.businessKey} like ${`asiento:${key}#%`}`);
    expect(n?.n).toBe(1);
  });

  it("R7 card payment (fee + acquirer withholding aggregated), R12 credit note, R15/R16/R17 refunds", async () => {
    const c = await cust();
    const inv = invoicePayload(c, pa(2001, 1, 11), PLAN_40125);
    const pay = paymentPayload(inv, pa(2001, 1, 12), { amount: "401.25", fee: "14.54", withheld: "13.13" });
    const nc = creditNotePayload(inv, pa(2001, 1, 13), { subtotal: "375.00", itbms: "26.25", total: "401.25" });
    const ok = refundPayload(nc, pay.paymentId, pa(2001, 1, 14), { amount: "401.25", status: "aprobado" });
    const manual = refundPayload(nc, pay.paymentId, pa(2001, 1, 15), { amount: "50.00", status: "manual", channel: "manual" });
    const rejected = refundPayload(nc, pay.paymentId, pa(2001, 1, 16), { amount: "401.25", status: "rechazado" });
    await tx((t) => b.posting.recordInvoice(t, inv, meta()));
    await tx((t) => b.posting.recordPayment(t, pay, meta()));
    await tx((t) => b.posting.recordCreditNote(t, nc, meta()));
    await tx((t) => b.posting.recordRefund(t, ok, meta()));
    await tx((t) => b.posting.recordRefund(t, manual, meta()));
    await tx((t) => b.posting.recordRefund(t, rejected, meta()));

    const p = await entryOf(b.db, `pago:${pay.paymentId}`);
    expect(sorted(shape(p.lines))).toEqual(
      sorted(["por_liquidar_tarjeta 401.25/0.00", "cxc_clientes 0.00/401.25", "comisiones_cobro 14.54/0.00", "itbms_retenido_tarjeta 13.13/0.00", "por_liquidar_tarjeta 0.00/27.67"]),
    );
    expect(p.entry).toMatchObject({ simulated: true });
    expect(p.lines.every((l) => l.thirdPartyName === c.company)).toBe(true);

    const n = await entryOf(b.db, `nota_credito:${nc.creditNoteId}`);
    expect(sorted(shape(n.lines))).toEqual(sorted(["nc_garantia 375.00/0.00", "itbms_por_pagar 26.25/0.00", "cxc_clientes 0.00/401.25"]));
    expect((await docByKey(b.db, `nota_credito:${nc.creditNoteId}`))?.cufe).toBe(nc.cufe);

    expect(sorted(shape((await entryOf(b.db, `reembolso:${ok.refundId}`)).lines))).toEqual(sorted(["cxc_clientes 401.25/0.00", "por_liquidar_tarjeta 0.00/401.25"]));
    const m = await entryOf(b.db, `reembolso:${manual.refundId}`);
    expect(sorted(shape(m.lines))).toEqual(sorted(["cxc_clientes 50.00/0.00", "reembolsos_por_pagar 0.00/50.00"]));
    expect(m.entry?.memo).toContain("pendiente de pago manual");
    expect(m.lines.find((l) => l.role === "reembolsos_por_pagar")?.accountCode).toBe("2102");
    expect(sorted(shape((await entryOf(b.db, `reembolso:${rejected.refundId}`)).lines))).toEqual(sorted(["cxc_clientes 401.25/0.00", "reembolsos_por_pagar 0.00/401.25"]));
  });
});

describe("pending documents (D4, D7) and alerts", () => {
  it("an unmapped role leaves the document pendiente with ONE alert across retries; PUT /roles posts it", async () => {
    const restore = await snapshotRoles(b.db);
    const roles = await b.chart.roles();
    const original = roles.find((r) => r.role === "comisiones_cobro")?.accountId;
    expect(original).toBeTruthy();
    try {
      await b.chart.setRole("comisiones_cobro", null, { sub: "test" });
      const c = await cust();
      const inv = invoicePayload(c, pa(2001, 2, 3), PLAN_40125);
      const pay = paymentPayload(inv, pa(2001, 2, 4), { amount: "401.25", channel: "yappy", kind: "pagina", fee: "4.29" });
      await tx((t) => b.posting.recordInvoice(t, inv, meta()));
      await tx((t) => b.posting.recordPayment(t, pay, meta()));
      const key = `pago:${pay.paymentId}`;
      let doc = await docByKey(b.db, key);
      expect(doc).toMatchObject({ status: "pendiente", errorCode: "rol_sin_cuenta", missingRoles: ["comisiones_cobro"] });
      expect(doc?.alertedAt).not.toBeNull();
      for (let i = 0; i < 3; i++) {
        await tx(async (t) => {
          const [row] = await t.select().from(schema.sourceDocuments).where(eq(schema.sourceDocuments.id, doc!.id)).for("update");
          await b.posting.process(t, row!, new Date());
        });
      }
      const alerts = await outboxPayloads(b.db, ASIENTO_PENDIENTE, b.since, (p) => p["sourceDocumentId"] === doc!.id);
      expect(alerts).toHaveLength(1);
      expect(alerts[0]).toMatchObject({ code: "rol_sin_cuenta", missingRoles: ["comisiones_cobro"], kind: "pago", businessKey: key, documentDate: "2001-02-04" });
      expect(String(alerts[0]?.["detail"])).toContain("Comisiones de cobro");

      await request(b.app.getHttpServer()).put("/api/v1/roles/comisiones_cobro").send({ accountId: original }).expect(200);
      doc = await docByKey(b.db, key);
      expect(doc).toMatchObject({ status: "contabilizado", errorCode: null });
      expect(await outboxPayloads(b.db, ASIENTO_PENDIENTE, b.since, (p) => p["sourceDocumentId"] === doc!.id)).toHaveLength(1);
    } finally {
      await restore();
    }
  });

  it("a payment before its invoice waits as factura_desconocida, alerts only after the delay, then posts with the invoice's simulated flag", async () => {
    const c = await cust();
    const inv = invoicePayload(c, pa(2001, 2, 6), { ...PLAN_40125, simulated: false });
    const pay = paymentPayload(inv, pa(2001, 2, 7), { amount: "401.25", channel: "ach", fee: "0.35" });
    await tx((t) => b.posting.recordPayment(t, pay, meta()));
    const key = `pago:${pay.paymentId}`;
    const first = await docByKey(b.db, key);
    expect(first).toMatchObject({ status: "pendiente", errorCode: "factura_desconocida", alertedAt: null });
    const retryAt = async (ms: number) =>
      tx(async (t) => {
        const [row] = await t.select().from(schema.sourceDocuments).where(eq(schema.sourceDocuments.id, first!.id)).for("update");
        return b.posting.process(t, row!, new Date(first!.firstAttemptAt!.getTime() + ms));
      });
    expect(await retryAt(5 * 60_000)).toBe("pendiente");
    expect(await outboxPayloads(b.db, ASIENTO_PENDIENTE, b.since, (p) => p["sourceDocumentId"] === first!.id)).toHaveLength(0);
    expect(await retryAt(11 * 60_000)).toBe("pendiente");
    expect(await retryAt(12 * 60_000)).toBe("pendiente");
    const alerts = await outboxPayloads(b.db, ASIENTO_PENDIENTE, b.since, (p) => p["sourceDocumentId"] === first!.id);
    expect(alerts).toHaveLength(1);
    expect(alerts[0]).toMatchObject({ code: "factura_desconocida" });

    await tx((t) => b.posting.recordInvoice(t, inv, meta()));
    await request(b.app.getHttpServer()).post(`/api/v1/source-documents/${first!.id}/retry`).expect(200, { status: "contabilizado" });
    await request(b.app.getHttpServer()).post(`/api/v1/source-documents/${first!.id}/retry`).expect(409);
    const { entry } = await entryOf(b.db, key);
    expect(entry).toMatchObject({ simulated: false, period: "2001-02" });
    expect((await docByKey(b.db, key))?.customerName).toBe(c.company);
  });

  it("ENV_NAME=prod: a simulated invoice is ignorado documento_simulado (alerted) and a simulated payment is never posted as real money", async () => {
    const c = await cust();
    const inv = invoicePayload(c, pa(2001, 2, 8), PLAN_40125);
    const pay = paymentPayload(inv, pa(2001, 2, 9), { amount: "401.25" });
    const env = b.env as { ENV_NAME: string };
    env.ENV_NAME = "prod";
    try {
      await tx((t) => b.posting.recordPayment(t, pay, meta()));
      expect(await docByKey(b.db, `pago:${pay.paymentId}`)).toMatchObject({ status: "pendiente", errorCode: "factura_desconocida" });
      await tx((t) => b.posting.recordInvoice(t, inv, meta()));
      const invDoc = await docByKey(b.db, `factura:${inv.invoiceId}`);
      expect(invDoc).toMatchObject({ status: "ignorado", errorCode: "documento_simulado", entryId: null });
      expect(await outboxPayloads(b.db, ASIENTO_PENDIENTE, b.since, (p) => p["sourceDocumentId"] === invDoc!.id && p["code"] === "documento_simulado")).toHaveLength(1);
      const payDoc = await docByKey(b.db, `pago:${pay.paymentId}`);
      await tx(async (t) => {
        const [row] = await t.select().from(schema.sourceDocuments).where(eq(schema.sourceDocuments.id, payDoc!.id)).for("update");
        await b.posting.process(t, row!);
      });
      expect(await docByKey(b.db, `pago:${pay.paymentId}`)).toMatchObject({ status: "ignorado", errorCode: "documento_simulado", entryId: null });
    } finally {
      env.ENV_NAME = "test";
    }
  });

  it("an invoice before cuenta.creada keeps the name from the event and marks RUC/DV pending", async () => {
    const accountId = uuidv7();
    customers.push(accountId);
    const company = `TEST WP6 Sin cuenta ${Date.now()}`;
    const inv = invoicePayload({ accountId, company }, pa(2001, 2, 10), PLAN_40125);
    await tx((t) => b.posting.recordInvoice(t, inv, meta()));
    const doc = await docByKey(b.db, `factura:${inv.invoiceId}`);
    expect(doc).toMatchObject({ status: "contabilizado", customerName: company, thirdPartyPending: true, customerRuc: null });
    const { lines } = await entryOf(b.db, `factura:${inv.invoiceId}`);
    expect(lines.every((l) => l.thirdPartyName === company && l.thirdPartyRuc === null)).toBe(true);
  });
});

describe("clientes consumer and secrets (§18.2, minor 14)", () => {
  it("cuenta.creada with contacts[].temporaryPassword stores no password anywhere and logs none at debug level", async () => {
    const log = b.app.get<Logger>(LOGGER);
    const previous = log.level;
    log.level = "debug";
    const written: string[] = [];
    const original = process.stdout.write.bind(process.stdout);
    process.stdout.write = (chunk: unknown) => {
      written.push(String(chunk));
      return original(String(chunk));
    };
    const accountId = uuidv7();
    customers.push(accountId);
    try {
      const envelope = buildEnvelope(
        CuentaCreada,
        {
          accountId,
          company: `TEST WP6 Secreto ${Date.now()}`,
          ruc: "8-888-888",
          dv: "11",
          billingEmail: "f@vijor.test",
          whatsapp: "50760000001",
          contacts: [{ contactId: uuidv7(), name: "TEST Contacto", portalAccess: true, temporaryPassword: "NUNCA-SE-GUARDA-6" }],
          sites: [],
          keycloakUserIds: [],
        },
        b.env.TENANT_ID,
      );
      const bus: unknown = b.app.get(EventBus);
      const reg = (bus as { registrations: Map<string, { handler: (e: unknown, c: unknown) => Promise<void> }> }).registrations.get(CuentaCreada.subject);
      expect(reg).toBeTruthy();
      await b.db.transaction((t) => reg!.handler(envelope, { tx: t, log: log.child({ subject: CuentaCreada.subject }), delivery: 1 }));
    } finally {
      process.stdout.write = original;
      log.level = previous;
    }
    const [row] = await b.db.select().from(schema.customerRm).where(eq(schema.customerRm.accountId, accountId));
    expect(row).toMatchObject({ ruc: "8-888-888", dv: "11" });
    const hit = await b.db.execute(sql`select count(*)::int as n from customer_rm where row_to_json(customer_rm)::text like '%NUNCA-SE-GUARDA%'`);
    expect(hit.rows[0]?.["n"]).toBe(0);
    expect(written.join("")).not.toContain("NUNCA-SE-GUARDA");
  });

  it("an older cuenta.actualizada never overwrites a newer snapshot", async () => {
    const c = await cust();
    const snap = (company: string) => ({ accountId: c.accountId, company, ruc: "1-1-1", dv: "01" });
    await tx((t) => b.customers.upsert(t, snap("TEST WP6 nueva"), meta(new Date(Date.now() + 60_000))));
    await tx((t) => b.customers.upsert(t, snap("TEST WP6 vieja"), meta(new Date(Date.now() - 3_600_000))));
    expect((await b.customers.find(b.db, c.accountId))?.company).toBe("TEST WP6 nueva");
  });
});

describe("numbering and immutability", () => {
  it("two concurrent postings in the same year get consecutive numbers, never a duplicate", async () => {
    const c = await cust();
    const a = invoicePayload(c, pa(2001, 2, 14), PLAN_40125);
    const z = invoicePayload(c, pa(2001, 2, 14), PLAN_40125);
    await Promise.all([tx((t) => b.posting.recordInvoice(t, a, meta())), tx((t) => b.posting.recordInvoice(t, z, meta()))]);
    const ea = (await entryOf(b.db, `factura:${a.invoiceId}`)).entry;
    const ez = (await entryOf(b.db, `factura:${z.invoiceId}`)).entry;
    const seq = (n?: string) => Number(n?.split("-")[2]);
    expect(ea?.number).not.toBe(ez?.number);
    expect(Math.abs(seq(ea?.number) - seq(ez?.number))).toBe(1);
  });

  it("src/ never updates a line nor deletes an entry or a line; the only entry update sets reversed_by_entry_id", () => {
    const root = join(process.cwd(), "src"); // vitest runs in services/contabilidad
    const files: string[] = [];
    const walk = (dir: string) => {
      for (const f of readdirSync(dir)) {
        const p = join(dir, f);
        if (statSync(p).isDirectory()) walk(p);
        else if (p.endsWith(".ts")) files.push(p);
      }
    };
    walk(root);
    const all = files.map((f) => readFileSync(f, "utf8")).join("\n");
    expect(all).not.toMatch(/update\(\s*schema\.journalLines\s*\)/);
    expect(all).not.toMatch(/delete\(\s*schema\.journalEntries\s*\)/);
    expect(all).not.toMatch(/delete\(\s*schema\.journalLines\s*\)/);
    expect(all).not.toMatch(/(update|delete from)\s+journal_(lines|entries)/i);
    const updates = all.split(/update\(\s*schema\.journalEntries\s*\)/).slice(1);
    expect(updates).toHaveLength(1);
    expect(updates[0]?.slice(0, 120)).toMatch(/^\s*\.set\(\{\s*reversedByEntryId/);
  });
});

describe("A3: other products and services (written, run by the owner)", () => {
  it("productos lines post to ingreso_productos on account 4106", async () => {
    const c = await cust();
    const inv = invoicePayload(c, pa(2001, 1, 14), {
      lines: [
        { source: "plan", amount: "375.00" },
        { source: "productos", amount: "899.98" },
        { source: "productos", amount: "125.00" },
      ],
      subtotal: "1399.98",
      discount: "0.00",
      itbms: "98.00",
      total: "1497.98",
    });
    await tx((t) => b.posting.recordInvoice(t, inv, meta()));
    const key = `factura:${inv.invoiceId}`;
    expect(await docByKey(b.db, key)).toMatchObject({ status: "contabilizado" });
    const { lines } = await entryOf(b.db, key);
    expect(sorted(shape(lines))).toEqual(sorted(["cxc_clientes 1497.98/0.00", "ingreso_soporte 0.00/375.00", "ingreso_productos 0.00/1024.98", "itbms_por_pagar 0.00/98.00"]));
    expect(lines.find((l) => l.role === "ingreso_productos")).toMatchObject({ accountCode: "4106", accountName: "Venta de equipos, licencias y proyectos" });
  });
});
