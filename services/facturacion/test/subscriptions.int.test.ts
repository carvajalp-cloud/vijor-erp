import { invoiceLineSourceSchema } from "@vijor/events";
import { eq } from "drizzle-orm";
import { v7 as uuidv7 } from "uuid";
import { afterAll, beforeAll, describe, expect, it } from "vitest";

import { ReadModelService } from "../src/application/read-model.service.js";
import { SettingsService } from "../src/application/settings.service.js";
import { SubscriptionsService } from "../src/application/subscriptions.service.js";
import * as schema from "../src/infrastructure/db/index.js";

import { type Booted, bootFact, cleanup, cleanupLeftovers, forAccount, invoicesOf, linesOf, meta, outboxPayloads, seedSubscription, stubPdf } from "./support.js";

/** §14.2 subscriptions: activation → subscription + components, idempotency, sin_terminos, cutover, renewal, read-model guards, M1. */
let b: Booted;
const since = new Date();
const accounts: string[] = [];
const T0 = new Date("2026-11-07T15:00:00Z");

beforeAll(async () => {
  b = await bootFact();
  stubPdf(b.app);
  await cleanupLeftovers(b.db);
});
afterAll(async () => {
  await cleanup(b.app, b.db, accounts, since);
  await b.app.close();
});

describe("subscriptions (F1)", () => {
  it("activation with priceTerms → one subscription, two components, a setup and medio_pago.solicitado {alta}", async () => {
    const s = await seedSubscription(b.app, b.db, { start: T0 });
    accounts.push(s.accountId);
    const [sub] = await b.db.select().from(schema.subscriptions).where(eq(schema.subscriptions.salesContractId, s.salesContractId));
    expect(sub).toMatchObject({ status: "activa", comboPercent: "10.00", signedMonthlyTotal: "484.18", installationWaived: true, termMonths: 12, templateVersion: "2026-11-A1", warning: null });
    expect(sub?.initialEndAt.toISOString()).toBe("2027-11-07T15:00:00.000Z");
    const comps = await b.db.select().from(schema.subscriptionComponents).where(eq(schema.subscriptionComponents.subscriptionId, s.subscriptionId));
    expect(comps.map((c) => c.kind).sort()).toEqual(["internet", "soporte"]);
    const setups = await b.db.select().from(schema.paymentSetups).where(eq(schema.paymentSetups.accountId, s.accountId));
    expect(setups).toHaveLength(1);
    expect(setups[0]?.publicToken).toMatch(/^[0-9a-f]{48}$/);
    const asked = await outboxPayloads(b.db, "facturacion.medio_pago.solicitado.v1", since, forAccount(s.accountId));
    expect(asked).toHaveLength(1);
    expect(asked[0]).toMatchObject({ reason: "alta", setupId: setups[0]?.id });
    expect(String((asked[0]?.["link"] as { url: string }).url)).toContain(`/cobro-automatico/${setups[0]?.id}?token=`);
  });

  it("a redelivered activation is idempotent (same subscription, no second component or setup)", async () => {
    const s = await seedSubscription(b.app, b.db, { start: T0, internet: false });
    accounts.push(s.accountId);
    const subs = b.app.get(SubscriptionsService);
    const [c] = await b.db.select().from(schema.subscriptionComponents).where(eq(schema.subscriptionComponents.subscriptionId, s.subscriptionId));
    const [sub] = await b.db.select().from(schema.subscriptions).where(eq(schema.subscriptions.id, s.subscriptionId));
    await b.db.transaction((tx) =>
      subs.onContractActivated(
        tx,
        {
          accountId: s.accountId,
          contractId: c!.contractId,
          salesContractId: s.salesContractId,
          kind: "soporte",
          planCode: "negocio",
          users: 17,
          visitsIncluded: 1,
          slaPolicy: { responseMin: 120, onsiteNextBusinessDay: true },
          startAt: T0.toISOString(),
          endAt: sub!.endAt.toISOString(),
          autoRenew: true,
          priceTerms: sub!.priceTerms as never,
        },
        meta(),
      ),
    );
    expect(await b.db.select().from(schema.subscriptionComponents).where(eq(schema.subscriptionComponents.subscriptionId, s.subscriptionId))).toHaveLength(1);
    expect(await b.db.select().from(schema.subscriptions).where(eq(schema.subscriptions.salesContractId, s.salesContractId))).toHaveLength(1);
    expect(await b.db.select().from(schema.paymentSetups).where(eq(schema.paymentSetups.accountId, s.accountId))).toHaveLength(1);
  });

  it("without priceTerms → sin_terminos, never invoiced and no setup", async () => {
    const accountId = uuidv7();
    accounts.push(accountId);
    const subs = b.app.get(SubscriptionsService);
    const salesContractId = uuidv7();
    await b.db.transaction(async (tx) => {
      await b.app.get(ReadModelService).applyAccountCreated(tx, { accountId, company: "TEST Fact sin términos, S.A.", ruc: "TEST-1", dv: "00", billingEmail: "a@vijor.test", whatsapp: "50760000001", contacts: [], sites: [], keycloakUserIds: [] }, meta());
      await subs.onContractActivated(
        tx,
        { accountId, contractId: uuidv7(), salesContractId, kind: "soporte", planCode: "basico", users: 5, visitsIncluded: 1, slaPolicy: { responseMin: 120, onsiteNextBusinessDay: true }, startAt: T0.toISOString(), endAt: "2027-11-07T15:00:00Z", autoRenew: true },
        meta(),
      );
    });
    const [sub] = await b.db.select().from(schema.subscriptions).where(eq(schema.subscriptions.salesContractId, salesContractId));
    expect(sub?.status).toBe("sin_terminos");
    await b.sweep.run(new Date("2026-12-01T13:00:00Z"), { accountId });
    expect(await invoicesOf(b.db, accountId)).toHaveLength(0);
    expect(await b.db.select().from(schema.paymentSetups).where(eq(schema.paymentSetups.accountId, accountId))).toHaveLength(0);
  });

  it("an activation older than events_since is acknowledged and ignored (P19)", async () => {
    const since0 = await b.app.get(SettingsService).eventsSince(b.db);
    const salesContractId = uuidv7();
    const accountId = uuidv7();
    accounts.push(accountId);
    const r = await b.db.transaction((tx) =>
      b.app.get(SubscriptionsService).onContractActivated(
        tx,
        { accountId, contractId: uuidv7(), salesContractId, kind: "soporte", planCode: "basico", users: 5, visitsIncluded: 1, slaPolicy: { responseMin: 120, onsiteNextBusinessDay: true }, startAt: T0.toISOString(), endAt: "2027-11-07T15:00:00Z", autoRenew: true },
        meta(new Date(since0.getTime() - 60_000)),
      ),
    );
    expect(r).toBeNull();
    expect(await b.db.select().from(schema.subscriptions).where(eq(schema.subscriptions.salesContractId, salesContractId))).toHaveLength(0);
  });

  it("renewal moves end_at and counts once per new end (both rows carry it)", async () => {
    const s = await seedSubscription(b.app, b.db, { start: T0 });
    accounts.push(s.accountId);
    const subs = b.app.get(SubscriptionsService);
    const newEndAt = "2028-11-07T15:00:00.000Z";
    await b.db.transaction(async (tx) => {
      await subs.onContractRenewed(tx, { accountId: s.accountId, contractId: s.supportContractId!, newEndAt }, meta());
      await subs.onContractRenewed(tx, { accountId: s.accountId, contractId: s.internetContractId!, newEndAt }, meta());
    });
    const [sub] = await b.db.select().from(schema.subscriptions).where(eq(schema.subscriptions.id, s.subscriptionId));
    expect(sub?.endAt.toISOString()).toBe(newEndAt);
    expect(sub?.renewedCount).toBe(1);
  });

  it("account_rm keeps the newest snapshot (last_event_at guard)", async () => {
    const s = await seedSubscription(b.app, b.db, { start: T0 });
    accounts.push(s.accountId);
    const rm = b.app.get(ReadModelService);
    const snap = (status: "activo" | "suspendido") => ({
      accountId: s.accountId,
      company: s.company,
      ruc: "TEST-9",
      dv: "00",
      billingEmail: "x@vijor.test",
      whatsapp: "50760000009",
      status,
      contacts: [],
      sites: [],
      contracts: [],
      reason: "estado" as const,
    });
    const later = new Date(Date.now() + 60_000);
    await b.db.transaction((tx) => rm.applyAccountUpdated(tx, snap("suspendido"), meta(later)));
    await b.db.transaction((tx) => rm.applyAccountUpdated(tx, snap("activo"), meta(new Date(later.getTime() - 30_000))));
    const [a] = await b.db.select().from(schema.accountRm).where(eq(schema.accountRm.accountId, s.accountId));
    expect(a?.status).toBe("suspendido");
  });

  it("M1: a signed total that differs from the snapshot's full month → sin_terminos + warning terminos_incompletos, no invoice", async () => {
    const s = await seedSubscription(b.app, b.db, { start: T0, signedTotal: "504.18" });
    accounts.push(s.accountId);
    await b.sweep.run(new Date("2026-11-07T15:05:00Z"), { accountId: s.accountId });
    const [sub] = await b.db.select().from(schema.subscriptions).where(eq(schema.subscriptions.id, s.subscriptionId));
    expect(sub).toMatchObject({ status: "sin_terminos", warning: "terminos_incompletos" });
    expect(await invoicesOf(b.db, s.accountId)).toHaveLength(0);
  });

  it("the Conecta line comes from the snapshot's internetPlan.name and no line source can carry a carrier charge", async () => {
    const s = await seedSubscription(b.app, b.db, { start: T0, support: false, pt: { internetPlan: { code: "conecta", name: "Conecta TEST gestión", pricePerSite: "79.00" } } });
    accounts.push(s.accountId);
    await b.sweep.run(new Date("2026-11-07T15:05:00Z"), { accountId: s.accountId });
    const [inv] = await invoicesOf(b.db, s.accountId);
    expect(inv).toBeDefined();
    const lines = await linesOf(b.db, inv!.id);
    expect(lines.map((l) => l.source)).toEqual(["conecta"]);
    expect(lines[0]?.description).toMatch(/^Conecta TEST gestión — TEST Sede principal — noviembre de 2026/);
    expect(invoiceLineSourceSchema.options).not.toContain("internet");
    expect(invoiceLineSourceSchema.options.some((o) => /internet|enlace|carrier|operador/.test(o))).toBe(false);
  });
});
