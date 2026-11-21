import { eq } from "drizzle-orm";
import request from "supertest";
import { afterAll, beforeAll, describe, expect, it } from "vitest";

import { InvoicingService } from "../src/application/invoicing.service.js";
import { TerminationService } from "../src/application/termination.service.js";
import * as schema from "../src/infrastructure/db/index.js";

import { type Booted, type Seeded, bootFact, cleanup, cleanupLeftovers, forAccount, invoicesOf, linesOf, meta, outboxPayloads, seedSubscription, stubPdf } from "./support.js";

/** A2 (owner 2026-11-21): early-termination recalculation with resold links, the guarantee's absorbed cost, carrier credits. */
let b: Booted;
const since = new Date();
const accounts: string[] = [];
const http = () => request(b.app.getHttpServer());
const T0 = new Date("2026-11-07T15:00:00Z");
const SITE = "TEST Sede principal";
const LINKS = [{ site: SITE, monthlyPrice: "65.00", speedMbps: 200, carrier: "TEST Operador" }];

async function seeded(opts: Parameters<typeof seedSubscription>[2]): Promise<Seeded> {
  const s = await seedSubscription(b.app, b.db, opts);
  accounts.push(s.accountId);
  return s;
}

async function cancelInternet(s: Seeded, x: { cancelledAt: Date; effectiveAt: Date; withinGuarantee?: boolean; exit?: "anticipada" }) {
  return b.db.transaction((tx) =>
    b.app.get(TerminationService).onContractCancelled(
      tx,
      {
        accountId: s.accountId,
        contractId: s.internetContractId!,
        kind: "internet",
        cancelledAt: x.cancelledAt.toISOString(),
        effectiveAt: x.effectiveAt.toISOString(),
        withinGuarantee: x.withinGuarantee ?? false,
        ...(x.exit ? { exit: x.exit } : {}),
        renewedCount: 0,
      },
      meta(x.cancelledAt),
    ),
  );
}

beforeAll(async () => {
  b = await bootFact();
  stubPdf(b.app);
  await cleanupLeftovers(b.db);
});
afterAll(async () => {
  await cleanup(b.app, b.db, accounts, since);
  await b.app.close();
});

describe("A2 early termination of a resold link", () => {
  it("calc → refuses a missing penalty → saves → cancellation computes → the charge is billed once while support goes on", async () => {
    const s = await seeded({ start: T0, pt: { internetLinks: LINKS }, template: "2026-11-A2" });
    const at = "2027-02-01T15:00:00.000Z";
    const body = { exit: "anticipada", effectiveDate: "2027-03-07", at, sites: [{ site: SITE, carrierPenalty: "300.00", penaltyRef: "OP-1", installationCost: "120.00" }] };

    const calc = await http().post(`/api/v1/contracts/${s.internetContractId}/termination-calc`).send(body).expect(200);
    expect(calc.body).toMatchObject({ exit: "anticipada", templateVersion: "2026-11-A2", total: "370.00", missing: [], lastComponent: false });
    expect(calc.body.resoldSites).toEqual([{ idx: 0, site: SITE, price: "65.00" }]);
    expect(calc.body.breakdown).toEqual([
      expect.objectContaining({ kind: "enlace", site: SITE, amount: "370.00", status: "cobrado", clause: "Plazo mínimo y terminación anticipada del enlace" }),
    ]);

    const missing = await http().put(`/api/v1/contracts/${s.internetContractId}/termination-inputs`).send({ ...body, sites: [{ site: SITE, carrierPenalty: null }] }).expect(409);
    expect(missing.body.errors?.[0]?.code ?? missing.body.code ?? JSON.stringify(missing.body)).toContain("falta_penalidad");
    await http().put(`/api/v1/contracts/${s.supportContractId}/termination-inputs`).send(body).expect(409); // the support contract has no links

    const saved = await http().put(`/api/v1/contracts/${s.internetContractId}/termination-inputs`).send(body).expect(200);
    expect(saved.body).toMatchObject({ saved: true, recordedExit: null, total: "370.00" });

    // the cancellation in clientes (event) records the real exit and end → breakdown stored
    await cancelInternet(s, { cancelledAt: new Date(at), effectiveAt: new Date("2027-03-08T05:00:00Z"), exit: "anticipada" });
    const [row] = await b.db.select().from(schema.terminationInputs).where(eq(schema.terminationInputs.contractId, s.internetContractId!));
    expect(row!.computed).toMatchObject({ total: "370.00", missing: [] });

    // the first invoice after the link's service ended carries the charge (catch-up of the advance lines included)
    const inv = b.app.get(InvoicingService);
    await b.db.transaction((tx) => inv.issueForAccount(tx, s.accountId, new Date("2027-03-10T15:00:00Z")));
    await b.db.transaction((tx) => inv.issueForAccount(tx, s.accountId, new Date("2027-03-11T15:00:00Z")));
    const all = (await Promise.all((await invoicesOf(b.db, s.accountId)).map((i) => linesOf(b.db, i.id)))).flat();
    const charges = all.filter((l) => l.ref === `terminacion_enlace:${s.subscriptionId}:0`);
    expect(charges).toHaveLength(1);
    expect(charges[0]).toMatchObject({ code: "terminacion_enlace", source: "terminacion", amount: "370.00" });
    expect(charges[0]!.description).toContain("Menor entre 7 mensualidades del enlace × $65.00 = $455.00 y la penalidad del operador $300.00 (comprobante OP-1)");

    const got = await http().get(`/api/v1/contracts/${s.internetContractId}/termination-inputs`).expect(200);
    expect(got.body.sites).toEqual(body.sites);
  });

  it("inside the first-month guarantee: no charge, Vijor's absorbed cost recorded once with facturacion.costo_operador.absorbido.v1", async () => {
    const start = new Date(Date.now() - 2 * 86_400_000);
    const s = await seeded({ start, pt: { internetLinks: LINKS }, template: "2026-11-A2" });
    const today = new Date().toISOString().slice(0, 10);
    const saved = await http()
      .put(`/api/v1/contracts/${s.internetContractId}/termination-inputs`)
      .send({ exit: "anticipada", effectiveDate: today, sites: [{ site: SITE, carrierPenalty: "300.00", penaltyRef: "OP-G", installationCost: "120.00" }] })
      .expect(200);
    expect(saved.body.exit).toBe("garantia");
    expect(saved.body.total).toBe("0.00");
    const now = new Date();
    await cancelInternet(s, { cancelledAt: now, effectiveAt: now, withinGuarantee: true });
    await cancelInternet(s, { cancelledAt: now, effectiveAt: now, withinGuarantee: true }); // replay
    const costs = await b.db.select().from(schema.absorbedCosts).where(eq(schema.absorbedCosts.accountId, s.accountId));
    expect(costs).toHaveLength(1);
    expect(costs[0]).toMatchObject({ site: SITE, siteIdx: 0, penalty: "300.00", reference: "OP-G" });
    expect(Number(costs[0]!.amount)).toBeCloseTo(300 + Number(costs[0]!.installation), 2);
    const ev = await outboxPayloads(b.db, "facturacion.costo_operador.absorbido.v1", since, forAccount(s.accountId));
    expect(ev).toHaveLength(1);
    expect(ev[0]).toMatchObject({ site: SITE, penalty: { amount: "300.00", currency: "USD" }, reference: "OP-G" });
  });
});

describe("A2 carrier credits", () => {
  it("registered (capped at the site's monthly fee), refused twice or for a site without a link, applied once on the next invoice", async () => {
    const s = await seeded({ start: T0, pt: { internetLinks: LINKS }, template: "2026-11-A2" });
    const ok = await http().post(`/api/v1/accounts/${s.accountId}/carrier-credits`).send({ site: SITE, amount: "90.00", reference: "NC-OP-1", recognizedOn: "2026-11-20" }).expect(201);
    expect(ok.body).toMatchObject({ site: SITE, recognizedAmount: "90.00", amount: "65.00", capped: true, status: "pendiente" });
    await http().post(`/api/v1/accounts/${s.accountId}/carrier-credits`).send({ site: SITE, amount: "90.00", reference: "NC-OP-1", recognizedOn: "2026-11-20" }).expect(409);
    await http().post(`/api/v1/accounts/${s.accountId}/carrier-credits`).send({ site: "TEST Otra", amount: "10.00", reference: "NC-OP-2", recognizedOn: "2026-11-20" }).expect(400);

    const inv = b.app.get(InvoicingService);
    const first = await b.db.transaction((tx) => inv.issueForAccount(tx, s.accountId, new Date("2026-11-07T15:01:00Z")));
    expect(first).not.toBeNull();
    const lines = await linesOf(b.db, first!.id);
    const credit = lines.find((l) => l.code === "credito_operador");
    expect(credit).toMatchObject({ source: "conecta", amount: "-65.00", description: `Crédito del operador por fallas del enlace — ${SITE} (ref. NC-OP-1)` });
    const listed = await http().get(`/api/v1/accounts/${s.accountId}/carrier-credits`).expect(200);
    expect(listed.body[0]).toMatchObject({ status: "aplicado", invoiceLineId: credit!.id });
    await b.db.transaction((tx) => inv.issueForAccount(tx, s.accountId, new Date("2026-12-01T15:00:00Z")));
    const all = (await Promise.all((await invoicesOf(b.db, s.accountId)).map((i) => linesOf(b.db, i.id)))).flat();
    expect(all.filter((l) => l.code === "credito_operador")).toHaveLength(1);
  });
});
