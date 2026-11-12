import { UsuariosActualizados } from "@vijor/events";
import { Decimal } from "decimal.js";
import { eq } from "drizzle-orm";
import { afterAll, beforeAll, describe, expect, it } from "vitest";

import { InvoicingService } from "../src/application/invoicing.service.js";
import { UsageService } from "../src/application/usage.service.js";
import * as schema from "../src/infrastructure/db/index.js";

import { type Booted, type Seeded, bootFact, cleanup, cleanupLeftovers, linesOf, meta, seedSubscription, stubPdf } from "./support.js";

/**
 * Phase 8 (ADR-0016, CONTRACT §16 row facturacion, critique M9): the counted users now come from Vijor NetOps' device
 * count, normalized by integraciones and published by clientes as `clientes.usuarios.actualizados {source "netops_count"}`.
 * facturacion's consumer and money path are unchanged: the count lands in `usage_user_counts` and, with
 * `BILLING_COUNTED_USERS=true` (dev/test, set by `support.ts`), the next invoice bills `extraUserPrice × extra` from the
 * contract's signed `priceTerms` snapshot (never today's catalogue) plus ITBMS 7 %. Amounts compared with decimal.js.
 */
let b: Booted;
let inv: InvoicingService;
const since = new Date();
const accounts: string[] = [];
const T0 = new Date("2026-11-07T15:00:00Z");
const DEC = new Date("2026-12-01T12:30:00Z"); // 07:30 Panamá, day 1
const JAN = new Date("2027-01-01T12:30:00Z");
/** Not the catalogue's 20.00: the line must take the price frozen in the contract snapshot. */
const SNAPSHOT_EXTRA_USER_PRICE = "22.50";
const ITBMS = new Decimal("0.07");
const money = (x: Decimal.Value) => new Decimal(x).toDecimalPlaces(2, Decimal.ROUND_HALF_UP).toFixed(2);

const issue = (accountId: string, at: Date) => b.db.transaction((tx) => inv.issueForAccount(tx, accountId, at));

beforeAll(async () => {
  b = await bootFact();
  stubPdf(b.app);
  inv = b.app.get(InvoicingService);
  await cleanupLeftovers(b.db);
});
afterAll(async () => {
  await cleanup(b.app, b.db, accounts, since);
  await b.app.close();
});

describe("Phase 8: counted users from the NetOps device count (source netops_count)", () => {
  let s: Seeded;

  it("the event schema accepts netops_count (and still the historical rmm_count); rmm is refused", () => {
    const base = { accountId: "019a0000-0000-7000-8000-000000000001", contractId: "019a0000-0000-7000-8000-000000000002", period: "2026-12", users: 20, contractedUsers: 17, billedUsers: 20 };
    expect(UsuariosActualizados.payload.safeParse({ ...base, source: "netops_count" }).success).toBe(true);
    expect(UsuariosActualizados.payload.safeParse({ ...base, source: "rmm_count" }).success).toBe(true);
    expect(UsuariosActualizados.payload.safeParse({ ...base, source: "rmm" }).success).toBe(false);
  });

  it("clientes.usuarios.actualizados {source netops_count} → usage_user_counts row of the support component", async () => {
    s = await seedSubscription(b.app, b.db, { start: T0, internet: false, pt: { extraUserPrice: SNAPSHOT_EXTRA_USER_PRICE } });
    accounts.push(s.accountId);
    // November (first, prorated) and December invoices before the count arrives
    expect(await issue(s.accountId, new Date("2026-11-07T15:01:00Z"))).toMatchObject({ period: "2026-11" });
    expect(await issue(s.accountId, DEC)).toMatchObject({ period: "2026-12" });

    const payload = UsuariosActualizados.payload.parse({
      accountId: s.accountId,
      contractId: s.supportContractId,
      period: "2026-12",
      users: 20,
      contractedUsers: 17,
      billedUsers: 20,
      source: "netops_count",
    });
    const stored = await b.db.transaction((tx) => b.app.get(UsageService).onUsersUpdated(tx, payload, meta()));
    expect(stored).toBe(true);
    const [component] = await b.db.select().from(schema.subscriptionComponents).where(eq(schema.subscriptionComponents.contractId, s.supportContractId!));
    const rows = await b.db.select().from(schema.usageUserCounts).where(eq(schema.usageUserCounts.componentId, component!.id));
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({ period: "2026-12", counted: 20, contractedUsers: 17, version: 0, waived: false, billedAmount: null });
  });

  it("BILLING_COUNTED_USERS=true: the next invoice bills extraUserPrice × extra from the priceTerms snapshot, plus ITBMS 7 %", async () => {
    expect(b.env.BILLING_COUNTED_USERS).toBe(true);
    const jan = await issue(s.accountId, JAN);
    expect(jan).toMatchObject({ period: "2027-01" });
    const lines = await linesOf(b.db, jan!.id);
    const counted = lines.filter((l) => l.source === "usuarios_conteo");
    expect(counted).toHaveLength(1);
    const extra = 20 - 17; // counted above max(contracted 17, plan 15)
    const expected = money(new Decimal(SNAPSHOT_EXTRA_USER_PRICE).mul(extra));
    expect(expected).toBe("67.50");
    expect(counted[0]).toMatchObject({
      code: "usuario_adicional",
      amount: expected,
      unitPrice: money(SNAPSHOT_EXTRA_USER_PRICE),
      period: "2026-12",
      taxable: true,
      description: `Usuarios adicionales según el conteo de equipos de diciembre de 2026 (${extra} × $${SNAPSHOT_EXTRA_USER_PRICE})`,
    });
    expect(new Decimal(counted[0]!.qty).toNumber()).toBe(extra);
    // the line's ITBMS is 7 % of 67.50 = 4.725 → 4.73 (half-up); the invoice's taxable carries the line and its
    // ITBMS is 7 % of the taxable base (every line here is taxable and there is no combo: no internet contract)
    expect(money(new Decimal(expected).mul(ITBMS))).toBe("4.73");
    const taxableSum = lines.filter((l) => l.taxable).reduce((a, l) => a.add(l.amount), new Decimal(0));
    expect(jan!.taxable).toBe(money(taxableSum));
    expect(jan!.itbms).toBe(money(new Decimal(jan!.taxable).mul(ITBMS)));
    expect(jan!.total).toBe(money(new Decimal(jan!.taxable).add(jan!.itbms)));
    // the recurring part is unchanged by the count (plan + contracted users above the plan, at the snapshot price)
    const recurring = lines.filter((l) => l.source !== "usuarios_conteo").reduce((a, l) => a.add(l.amount), new Decimal(0));
    expect(money(new Decimal(jan!.taxable).sub(recurring))).toBe(expected);
  });

  it("the same count again bills nothing more (the stored billed amount equals the arrears)", async () => {
    const payload = { accountId: s.accountId, contractId: s.supportContractId!, period: "2026-12", users: 20, contractedUsers: 17, billedUsers: 20, source: "netops_count" as const };
    await b.db.transaction((tx) => b.app.get(UsageService).onUsersUpdated(tx, payload, meta(new Date(Date.now() + 1_000))));
    const feb = await issue(s.accountId, new Date("2027-02-01T12:30:00Z"));
    const lines = await linesOf(b.db, feb!.id);
    expect(lines.filter((l) => l.source === "usuarios_conteo")).toHaveLength(0);
  });
});
