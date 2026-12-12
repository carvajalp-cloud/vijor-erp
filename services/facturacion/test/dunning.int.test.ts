import { and, eq } from "drizzle-orm";
import request from "supertest";
import { v7 as uuidv7 } from "uuid";
import { afterAll, beforeAll, describe, expect, it } from "vitest";

import { DunningService } from "../src/application/dunning.service.js";
import { TerminationService } from "../src/application/termination.service.js";
import { dunningSchedule } from "../src/domain/dunning.js";
import * as schema from "../src/infrastructure/db/index.js";

import { type Booted, bootFact, cleanup, cleanupLeftovers, forAccount, invoicesOf, meta, outboxPayloads, seedSubscription, stubPdf } from "./support.js";

/** §14.2 dunning: steps 3/7/15 once, the notice on both channels (M7), 48 h, paused invoices, reactivation, H7. */
let b: Booted;
const since = new Date();
const accounts: string[] = [];
// always in the future: the staff notice evidence is stamped with the real clock and allows suspension 48 h later
const T0 = new Date(`${new Date().getUTCFullYear() + 1}-11-07T15:00:00Z`);
const http = () => request(b.app.getHttpServer());
const H = 3_600_000;

async function emitted() {
  const s = await seedSubscription(b.app, b.db, { start: T0 });
  accounts.push(s.accountId);
  await b.sweep.run(new Date(T0.getTime() + 60_000), { accountId: s.accountId });
  const [inv] = await invoicesOf(b.db, s.accountId);
  if (!inv) throw new Error("no invoice");
  const sched = Object.fromEntries(dunningSchedule(inv.dueAt, b.env.DUNNING_SUSPEND_DAY).map((x) => [x.step, x.at])) as Record<"recordatorio_3" | "recordatorio_7" | "aviso_15" | "suspension", Date>;
  return { s, inv, sched };
}

const sent = (invoiceId: string, accountId: string, channel: "whatsapp" | "email", at: Date) =>
  b.db.transaction((tx) =>
    b.app.get(DunningService).onMessageSent(tx, { messageId: uuidv7(), channel, to: "x", templateCode: "aviso_suspension", correlation: { accountId, invoiceId } }, meta(at)),
  );

beforeAll(async () => {
  b = await bootFact();
  stubPdf(b.app);
  await cleanupLeftovers(b.db);
});
afterAll(async () => {
  await cleanup(b.app, b.db, accounts, since);
  await b.app.close();
});

describe("dunning (F5)", () => {
  it("steps 3, 7 and 15 exactly once each; day 15 carries the suspension date while a service is in force", async () => {
    const { s, inv, sched } = await emitted();
    for (const step of ["recordatorio_3", "recordatorio_7", "aviso_15"] as const) {
      await b.sweep.run(sched[step], { accountId: s.accountId });
      await b.sweep.run(new Date(sched[step].getTime() + H), { accountId: s.accountId });
    }
    const v = await outboxPayloads(b.db, "facturacion.factura.vencida.v1", since, forAccount(s.accountId));
    expect(v.map((x) => x["daysOverdue"]).sort()).toEqual([15, 3, 7]);
    const d15 = v.find((x) => x["daysOverdue"] === 15);
    expect(d15).toMatchObject({ invoiceId: inv.id, serviceInForce: true, suspensionAt: sched.suspension.toISOString(), dueDate: `${T0.getUTCFullYear()}-11-12` });
  });

  it("no suspension with the notice on one channel only; staff evidence for the other allows it 48 h later; payment reactivates", async () => {
    const { s, inv, sched } = await emitted();
    await b.sweep.run(sched.aviso_15, { accountId: s.accountId });
    expect(await sent(inv.id, s.accountId, "whatsapp", new Date(sched.aviso_15.getTime() + 60_000))).toBe(true);
    await b.sweep.run(sched.suspension, { accountId: s.accountId });
    expect(await outboxPayloads(b.db, "facturacion.cuenta.suspendida.v1", since, forAccount(s.accountId))).toHaveLength(0);
    await http().post(`/api/v1/invoices/${inv.id}/dunning/notice-evidence`).send({ channel: "email", note: "TEST llamada al cliente" }).expect(200);
    const [step] = await b.db.select().from(schema.dunningSteps).where(and(eq(schema.dunningSteps.invoiceId, inv.id), eq(schema.dunningSteps.step, "aviso_15")));
    expect(step?.noticeChannels).toMatchObject({ whatsapp: { source: "enviado" }, email: { source: "constancia" } });
    expect(step?.noticeSentAt).not.toBeNull();
    await b.sweep.run(sched.suspension, { accountId: s.accountId });
    const susp = await outboxPayloads(b.db, "facturacion.cuenta.suspendida.v1", since, forAccount(s.accountId));
    expect(susp).toHaveLength(1);
    expect(susp[0]).toMatchObject({ reason: "mora", balance: { amount: "387.34", currency: "USD" }, invoices: [{ invoiceId: inv.id, number: inv.number }] });
    await http()
      .post(`/api/v1/invoices/${inv.id}/manual-payments`)
      .send({ amount: "387.34", paidAt: new Date(sched.suspension.getTime() + H).toISOString(), reference: "TEST pago", channel: "transferencia" })
      .expect(201);
    const re = await outboxPayloads(b.db, "facturacion.cuenta.reactivada.v1", since, forAccount(s.accountId));
    expect(re).toHaveLength(1);
    expect(re[0]).toMatchObject({ reason: "pago", suspensionId: susp[0]?.["suspensionId"] });
  });

  it("both channels delivered: suspension only 48 h after the later one; an admin can lift it (409 when none)", async () => {
    const { s, inv, sched } = await emitted();
    await b.sweep.run(sched.aviso_15, { accountId: s.accountId });
    const second = new Date(sched.suspension.getTime() - 47 * H);
    await sent(inv.id, s.accountId, "email", new Date(second.getTime() - H));
    await sent(inv.id, s.accountId, "whatsapp", second);
    await b.sweep.run(sched.suspension, { accountId: s.accountId });
    expect(await outboxPayloads(b.db, "facturacion.cuenta.suspendida.v1", since, forAccount(s.accountId))).toHaveLength(0);
    await b.sweep.run(new Date(second.getTime() + 48 * H), { accountId: s.accountId });
    expect(await outboxPayloads(b.db, "facturacion.cuenta.suspendida.v1", since, forAccount(s.accountId))).toHaveLength(1);
    await http().post(`/api/v1/accounts/${s.accountId}/reactivate`).send({ reason: "TEST acuerdo de pago" }).expect(200);
    const re = await outboxPayloads(b.db, "facturacion.cuenta.reactivada.v1", since, forAccount(s.accountId));
    expect(re.map((r) => r["reason"])).toEqual(["manual"]);
    const again = await http().post(`/api/v1/accounts/${s.accountId}/reactivate`).send({ reason: "TEST acuerdo de pago" }).expect(409);
    expect(again.body.errors[0].code).toBe("sin_suspension");
  });

  it("a paused (disputed) invoice gets no reminder", async () => {
    const { s, inv, sched } = await emitted();
    await http().put(`/api/v1/invoices/${inv.id}/dunning`).send({ paused: true, reason: "TEST en disputa" }).expect(200);
    await b.sweep.run(sched.recordatorio_7, { accountId: s.accountId });
    expect(await outboxPayloads(b.db, "facturacion.factura.vencida.v1", since, forAccount(s.accountId))).toHaveLength(0);
    const r = await http().put(`/api/v1/invoices/${inv.id}/dunning`).send({ paused: true }).expect(400);
    expect(r.body.status).toBe(400);
  });

  it("H7: without a service in force the day-15 step is a plain reminder (serviceInForce false) and nobody is suspended", async () => {
    const { s, inv, sched } = await emitted();
    const term = b.app.get(TerminationService);
    const cancelAt = new Date(T0.getTime() + 10 * 86_400_000);
    for (const [contractId, kind] of [
      [s.internetContractId!, "internet"],
      [s.supportContractId!, "soporte"],
    ] as const) {
      await b.db.transaction((tx) =>
        term.onContractCancelled(tx, { accountId: s.accountId, contractId, kind, cancelledAt: cancelAt.toISOString(), effectiveAt: cancelAt.toISOString(), withinGuarantee: false, exit: "anticipada", renewedCount: 0 }, meta()),
      );
    }
    await b.sweep.run(sched.aviso_15, { accountId: s.accountId });
    const v = await outboxPayloads(b.db, "facturacion.factura.vencida.v1", since, (p) => p["invoiceId"] === inv.id);
    const d15 = v.find((x) => x["daysOverdue"] === 15);
    expect(d15).toMatchObject({ serviceInForce: false });
    expect(d15?.["suspensionAt"]).toBeUndefined();
    await sent(inv.id, s.accountId, "whatsapp", sched.aviso_15);
    await sent(inv.id, s.accountId, "email", sched.aviso_15);
    await b.sweep.run(new Date(sched.suspension.getTime() + 72 * H), { accountId: s.accountId });
    expect(await outboxPayloads(b.db, "facturacion.cuenta.suspendida.v1", since, forAccount(s.accountId))).toHaveLength(0);
  });
});
