import "reflect-metadata";
import { ForbiddenException, type INestApplication } from "@nestjs/common";
import { type AuthUser, type BaseEnv, DB, type Database, ENV, bootstrapService, loadEnv, outbox } from "@vijor/service-kit";
import { and, eq, gte, inArray, isNull, like } from "drizzle-orm";
import request from "supertest";
import { v7 as uuidv7 } from "uuid";
import { afterAll, beforeAll, describe, expect, it } from "vitest";

import { AccountsService, type EventMeta } from "../src/application/accounts.service.js";
import { dayAfterPa, isoDatePa } from "../src/domain/lifecycle.js";
import { AccountsController } from "../src/http/accounts.controller.js";
import * as schema from "../src/infrastructure/db/index.js";

/**
 * Phase 4 (CONTRACT §7.2, §14.2 clientes): `contrato.activado` carries the signed snapshot, cancellations with exit kind
 * and date (+ the dev run with `at`), the billing status from facturacion (suspension / reactivation → one
 * `cuenta.actualizada {reason "estado"}` each, a cancelled account untouched) and the recount that falls back to the
 * plan. Keycloak simulated, relay off, the running clientes service stopped (N31); `TEST ` data; every row this run
 * writes is marked published in `afterAll`.
 */
process.env["SERVICE_NAME"] ??= "clientes";
process.env["ENV_NAME"] = "test";
process.env["AUTH_DISABLED"] = "true";
process.env["KEYCLOAK_ADMIN_MODE"] = "simulated";
delete process.env["REDIS_URL"]; // jobs disabled in tests
process.env["DATABASE_URL"] ??= "postgresql://clientes:clientes_dev_password@localhost:5432/vijor_clientes";
process.env["NATS_URL"] ??= "nats://localhost:4222";

const testStart = new Date();
let app: INestApplication;
let db: Database<typeof schema>;
let accounts: AccountsService;

type OutboxRow = typeof outbox.$inferSelect;
const payloadOf = (r: OutboxRow) => (r.envelope as { payload: Record<string, unknown> }).payload;
/** This run's outbox rows of one subject whose payload matches (C10: never "the last row"). */
const events = async (subject: string, match: (p: Record<string, unknown>) => boolean) =>
  (await db.select().from(outbox).where(and(eq(outbox.subject, subject), gte(outbox.occurredAt, testStart)))).filter((r) => match(payloadOf(r)));

const cleanup = async () => {
  const rows = await db.select({ id: schema.accounts.id }).from(schema.accounts).where(like(schema.accounts.company, "TEST P4 %"));
  if (rows.length > 0) await db.delete(schema.accounts).where(inArray(schema.accounts.id, rows.map((r) => r.id))); // cascades
};

beforeAll(async () => {
  const env = loadEnv();
  const { AppModule } = await import("../src/app.module.js");
  app = await bootstrapService({ module: AppModule, env, openapi: { title: "test", description: "" }, listen: false });
  db = app.get<Database<typeof schema>>(DB);
  accounts = app.get(AccountsService);
  await cleanup();
});

afterAll(async () => {
  await db.update(outbox).set({ publishedAt: new Date() }).where(and(isNull(outbox.publishedAt), gte(outbox.occurredAt, testStart)));
  await cleanup();
  await app.close();
});

const DAY = 86_400_000;
let seq = 0;
const newRuc = () => `156${String(Date.now()).slice(-6)}-${++seq}-${Math.floor(Math.random() * 9000 + 1000)}`;
/** The A1 snapshot a Negocio + Conecta contract signs with (values are fixtures, not the live catalogue). */
const PRICE_TERMS = {
  pricedAt: "2026-11-07T15:00:00.000Z",
  currency: "USD" as const,
  itbmsRate: "0.07",
  supportPlan: { code: "negocio", name: "Negocio", price: "375.00", maxUsers: 15, visitsIncluded: 1 },
  internetPlan: { code: "conecta", name: "Conecta: gestión de enlace por sede", pricePerSite: "79.00" },
  extraUserPrice: "20.00",
  extraVisitPrice: "40.00",
  installationValue: "300.00",
  installationWaived: true,
  comboPercent: "10",
  slaCreditPercent: "10",
  slaCreditCapPercent: "100",
};
interface SignedOptions {
  company: string;
  users?: number | undefined;
  internet?: boolean | undefined;
  startAt?: Date | undefined;
  priceTerms?: boolean | undefined;
}
const signed = (o: SignedOptions) => {
  const contractId = uuidv7();
  const email = `ana+${contractId.slice(-6)}@p4.test`;
  return {
    contractId,
    number: `CON-2026-${contractId.slice(-4)}`,
    leadId: uuidv7(),
    quoteId: uuidv7(),
    account: {
      company: o.company,
      ruc: newRuc(),
      dv: "45",
      legalRepresentative: "Ana Pérez",
      billingEmail: email,
      whatsapp: "+50761124242",
      contacts: [{ name: "Ana Pérez", role: "Gerente", phone: "+50761124242", email, portalAccess: true }],
      sites: [{ name: "Sede principal", address: "Calle 50, San Francisco", onsiteCoverage: true }],
    },
    planCode: "negocio",
    planName: "Negocio",
    users: o.users ?? 15,
    visitsIncluded: 1,
    monthlyTotal: { amount: "471.51", currency: "USD" as const },
    termMonths: 12 as const,
    startAt: (o.startAt ?? new Date(Date.now() - DAY)).toISOString(),
    ...(o.internet === false ? {} : { internet: { planCode: "conecta", sites: ["Sede principal"] } }),
    pdfKey: "contracts/test/CON-TEST-firmado.pdf",
    ndaKey: "contracts/test/CON-TEST-anexo.pdf",
    signature: { method: "otp_whatsapp" as const, signerName: "Ana Pérez", at: new Date().toISOString(), pdfSha256: "a".repeat(64) },
    ...(o.priceTerms === false ? {} : { priceTerms: PRICE_TERMS, templateVersion: "2026-11-A1" }),
  };
};
const meta = (): EventMeta => ({ correlationId: uuidv7(), causationId: uuidv7(), occurredAt: new Date().toISOString() });
const contractsOf = (accountId: string) => db.select().from(schema.contracts).where(eq(schema.contracts.accountId, accountId));
const statusOf = async (accountId: string) => (await db.select({ status: schema.accounts.status }).from(schema.accounts).where(eq(schema.accounts.id, accountId)))[0]?.status;
const estadoOf = (accountId: string) => events("clientes.cuenta.actualizada.v1", (p) => p["accountId"] === accountId && p["reason"] === "estado");
/** A Panamá date `days` from now ("YYYY-MM-DD"). */
const paDate = (days: number, from = Date.now()) => isoDatePa(new Date(from + days * DAY));

describe("P4-1 contrato.activado carries the signed snapshot (CONTRACT §7.2.1, §17 M1)", () => {
  it("both rows carry priceTerms, termMonths, templateVersion and the whole contract's signedMonthlyTotal", async () => {
    const p = signed({ company: "TEST P4 Snapshot, S.A." });
    const { accountId } = await db.transaction((tx) => accounts.onboard(tx, p));
    const evs = await events("clientes.contrato.activado.v1", (x) => x["accountId"] === accountId);
    expect(evs.map((e) => payloadOf(e)["kind"]).sort()).toEqual(["internet", "soporte"]);
    for (const e of evs) {
      expect(payloadOf(e)).toMatchObject({ salesContractId: p.contractId, priceTerms: PRICE_TERMS, termMonths: 12, templateVersion: "2026-11-A1", signedMonthlyTotal: { amount: "471.51", currency: "USD" } });
    }
    // nothing is stored: the soporte row keeps its own monthly total
    const rows = await contractsOf(accountId);
    expect(rows.find((r) => r.kind === "soporte")?.monthlyTotal).toBe("471.51");
    expect(rows.find((r) => r.kind === "internet")?.monthlyTotal).toBe("0.00");
  });

  it("a pre-A1 contract without priceTerms: no priceTerms and no templateVersion, termMonths and signedMonthlyTotal still there", async () => {
    const { accountId } = await db.transaction((tx) => accounts.onboard(tx, signed({ company: "TEST P4 Sin Terminos, S.A.", priceTerms: false, internet: false })));
    const evs = await events("clientes.contrato.activado.v1", (x) => x["accountId"] === accountId);
    expect(evs).toHaveLength(1);
    const pl = payloadOf(evs[0]!);
    expect(pl).not.toHaveProperty("priceTerms");
    expect(pl).not.toHaveProperty("templateVersion");
    expect(pl).toMatchObject({ termMonths: 12, signedMonthlyTotal: { amount: "471.51", currency: "USD" } });
  });
});

describe("P4-2 cancellation with exit kind and date (CONTRACT §7.2.2)", () => {
  let accountId: string;
  let soporte: typeof schema.contracts.$inferSelect;
  let internet: typeof schema.contracts.$inferSelect;
  const http = () => request(app.getHttpServer());
  const cancelEvents = (contractId: string) => events("clientes.contrato.cancelado.v1", (p) => p["contractId"] === contractId);

  beforeAll(async () => {
    const r = await db.transaction((tx) => accounts.onboard(tx, signed({ company: "TEST P4 Salida, S.A.", startAt: new Date(Date.now() - 60 * DAY) })));
    accountId = r.accountId;
    const rows = await contractsOf(accountId);
    soporte = rows.find((c) => c.kind === "soporte")!;
    internet = rows.find((c) => c.kind === "internet")!;
  });

  it("every error leaves the contract open and publishes nothing", async () => {
    const id = soporte.id;
    type ErrorBody = { message: string; errors: { path: string; code: string; message: string }[] };
    const err = async (body: Record<string, unknown>, status: number): Promise<ErrorBody> =>
      (await http().post(`/api/v1/contracts/${id}/cancel`).send(body).expect(status)).body as ErrorBody;
    expect((await err({ exit: "no_renovacion", effectiveDate: paDate(10) }, 400)).errors[0]!).toEqual({
      path: "effectiveDate",
      code: "fecha_no_aplica",
      message: "La no renovación termina al vencimiento; no lleva fecha.",
    });
    expect((await err({ exit: "anticipada" }, 400)).errors[0]!.code).toBe("fecha_requerida");
    expect((await err({ exit: "salida_sla", effectiveDate: paDate(-1) }, 400)).errors[0]!).toMatchObject({ code: "fecha_pasada", message: "La fecha de término no puede ser anterior al aviso." });
    expect((await err({ exit: "anticipada", effectiveDate: paDate(2, soporte.endAt.getTime()) }, 400)).errors[0]!).toMatchObject({
      code: "fecha_posterior_vencimiento",
      message: "La fecha es posterior al vencimiento: usa «No renovar».",
    });
    expect((await err({ exit: "incumplimiento_proveedor", effectiveDate: paDate(10) }, 400)).errors[0]!).toMatchObject({ path: "reason", code: "motivo_requerido" });
    expect((await err({ exit: "anticipada", effectiveDate: "2027-02-30" }, 400)).errors[0]!.code).toBe("fecha_invalida");
    await err({ exit: "anticipada", effectiveDate: "31/05/2027" }, 400); // Zod: not YYYY-MM-DD
    await err({ exit: "garantia" }, 400); // garantia is never asked for
    await err({ reason: "x", extra: 1 }, 400); // strict body
    // a breach by Vijor is recorded by an admin only
    const coordinador: AuthUser = { sub: "TEST-coordinador", roles: ["coordinador"] };
    await expect(accounts.cancel(id, { exit: "incumplimiento_proveedor", effectiveDate: paDate(10), reason: "TEST" }, coordinador)).rejects.toBeInstanceOf(ForbiddenException);
    const [row] = await db.select().from(schema.contracts).where(eq(schema.contracts.id, id));
    expect(row).toMatchObject({ status: "activo", cancelledAt: null, effectiveEndAt: null });
    expect(await cancelEvents(id)).toHaveLength(0);
  });

  it("anticipada with a date: effective 00:00 Panamá of the next day; the event carries exit, renewedCount and number; the account keeps its service", async () => {
    const date = paDate(10);
    const res = await http().post(`/api/v1/contracts/${soporte.id}/cancel`).send({ exit: "anticipada", effectiveDate: date, reason: "TEST cierra la oficina" }).expect(201);
    const effectiveAt = dayAfterPa(date).toISOString();
    expect(res.body).toEqual({ contractId: soporte.id, withinGuarantee: false, effectiveAt, exit: "anticipada", inputIgnored: false });
    const evs = await cancelEvents(soporte.id);
    expect(evs).toHaveLength(1);
    expect(payloadOf(evs[0]!)).toMatchObject({ accountId, kind: "soporte", effectiveAt, withinGuarantee: false, reason: "TEST cierra la oficina", exit: "anticipada", renewedCount: 0, number: soporte.number });
    const [row] = await db.select().from(schema.contracts).where(eq(schema.contracts.id, soporte.id));
    expect(row).toMatchObject({ status: "cancelado", autoRenew: false, withinGuarantee: false });
    expect(row!.effectiveEndAt?.toISOString()).toBe(effectiveAt);
    expect(await statusOf(accountId)).toBe("activo");
    expect(await estadoOf(accountId)).toHaveLength(0);
    // a second cancellation of the same contract → 409
    await http().post(`/api/v1/contracts/${soporte.id}/cancel`).send({}).expect(409);
  });

  it("no exit and no date → no_renovacion at the end of the term (Phase-2 behaviour)", async () => {
    const res = await http().post(`/api/v1/contracts/${internet.id}/cancel`).send({ reason: "TEST no renueva" }).expect(201);
    expect(res.body).toEqual({ contractId: internet.id, withinGuarantee: false, effectiveAt: internet.endAt.toISOString(), exit: "no_renovacion", inputIgnored: false });
    expect(payloadOf((await cancelEvents(internet.id))[0]!)).toMatchObject({ exit: "no_renovacion", renewedCount: 0, number: internet.number });
    expect(await statusOf(accountId)).toBe("activo");
  });

  it("the account closes at the earliest instant no contract is in force any more (the daily pass)", async () => {
    const lastEnd = internet.endAt.getTime();
    expect(await accounts.closeEndedAccounts({ accountId }, new Date(lastEnd - 60_000))).toBe(0);
    expect(await accounts.closeEndedAccounts({ accountId }, new Date(lastEnd + 60_000))).toBe(1);
    expect(await statusOf(accountId)).toBe("cancelado");
  });

  it("inside the guarantee: exit garantia and effective now, whatever the body says (inputIgnored)", async () => {
    const r = await db.transaction((tx) => accounts.onboard(tx, signed({ company: "TEST P4 Garantia, S.A.", internet: false })));
    const [c] = await contractsOf(r.accountId);
    const res = await http().post(`/api/v1/contracts/${c!.id}/cancel`).send({ exit: "anticipada", effectiveDate: paDate(20) }).expect(201);
    expect(res.body).toMatchObject({ contractId: c!.id, withinGuarantee: true, exit: "garantia", inputIgnored: true });
    expect(Date.parse(res.body.effectiveAt)).toBeLessThanOrEqual(Date.now());
    expect(payloadOf((await cancelEvents(c!.id))[0]!)).toMatchObject({ withinGuarantee: true, exit: "garantia", renewedCount: 0, number: c!.number });
    expect(await statusOf(r.accountId)).toBe("cancelado");
  });

  it("incumplimiento_proveedor by an admin with a reason", async () => {
    const r = await db.transaction((tx) => accounts.onboard(tx, signed({ company: "TEST P4 Incumplimiento, S.A.", internet: false, startAt: new Date(Date.now() - 45 * DAY) })));
    const [c] = await contractsOf(r.accountId);
    const admin: AuthUser = { sub: "TEST-admin", roles: ["admin"] };
    const res = await accounts.cancel(c!.id, { exit: "incumplimiento_proveedor", effectiveDate: paDate(0), reason: "TEST sin atención reiterada" }, admin);
    expect(res).toMatchObject({ exit: "incumplimiento_proveedor", withinGuarantee: false, effectiveAt: dayAfterPa(paDate(0)).toISOString() });
    const ev = (await cancelEvents(c!.id))[0]!;
    expect(payloadOf(ev)).toMatchObject({ exit: "incumplimiento_proveedor", reason: "TEST sin atención reiterada" });
    expect((ev.envelope as { actor?: { id?: string } }).actor?.id).toBe("TEST-admin");
  });

  it("A2: a Conecta with a resold link is cancelled only through the termination calculation (terminationReviewed)", async () => {
    const p = signed({ company: "TEST A2 Enlace Revendido, S.A.", startAt: new Date(Date.now() - 60 * DAY) });
    const withLink = { ...p, priceTerms: { ...PRICE_TERMS, internetLinks: [{ site: "Sede principal", monthlyPrice: "95.00", speedMbps: 200, carrier: "TEST Operador" }, { site: "Otra sede", monthlyPrice: "50.00", speedMbps: 50, carrier: "TEST" }] } };
    const r = await db.transaction((tx) => accounts.onboard(tx, withLink));
    const rows = await contractsOf(r.accountId);
    const net = rows.find((c) => c.kind === "internet")!;
    const sup = rows.find((c) => c.kind === "soporte")!;
    // only the contract's own internet sites are kept
    expect(net.resoldLinkSites).toEqual(["Sede principal"]);
    expect(sup.resoldLinkSites).toEqual([]);
    const refused = await http().post(`/api/v1/contracts/${net.id}/cancel`).send({ exit: "anticipada", effectiveDate: paDate(10) }).expect(409);
    expect(refused.body.errors[0]).toMatchObject({ path: "terminationReviewed", code: "calculo_terminacion_requerido" });
    expect(await cancelEvents(net.id)).toHaveLength(0);
    // the support contract of the same account is not affected
    await http().post(`/api/v1/contracts/${sup.id}/cancel`).send({ exit: "anticipada", effectiveDate: paDate(10) }).expect(201);
    const ok = await http().post(`/api/v1/contracts/${net.id}/cancel`).send({ exit: "anticipada", effectiveDate: paDate(10), terminationReviewed: true }).expect(201);
    expect(ok.body).toMatchObject({ contractId: net.id, exit: "anticipada" });
    expect(await cancelEvents(net.id)).toHaveLength(1);
  });

  it("A2: a Conecta without a resold link cancels as before", () => {
    expect(internet.resoldLinkSites).toEqual([]);
  });
});

describe("P4-3 dev cancellation with `at` (CONTRACT §7.2.3)", () => {
  it("POST /dev/contracts/:id/cancel {at, exit, effectiveDate} records the cancellation as of `at`; 400 on a bad body; 403 dev_only outside dev|test", async () => {
    const start = new Date(Date.now() - DAY);
    const r = await db.transaction((tx) => accounts.onboard(tx, signed({ company: "TEST P4 Dev Cancel, S.A.", internet: false, startAt: start })));
    const [c] = await contractsOf(r.accountId);
    const at = new Date(start.getTime() + 45 * DAY); // outside the guarantee, in the future
    const date = isoDatePa(new Date(at.getTime() + 5 * DAY));
    const http = request(app.getHttpServer());
    await http.post(`/api/v1/dev/contracts/${c!.id}/cancel`).send({ exit: "anticipada", effectiveDate: date }).expect(400); // at missing
    await http.post(`/api/v1/dev/contracts/${c!.id}/cancel`).send({ at: "ayer" }).expect(400);
    // a date before `at`'s Panamá day is refused against `at`, not against the wall clock
    expect((await http.post(`/api/v1/dev/contracts/${c!.id}/cancel`).send({ at: at.toISOString(), exit: "anticipada", effectiveDate: paDate(10) }).expect(400)).body.errors[0].code).toBe("fecha_pasada");
    const res = await http.post(`/api/v1/dev/contracts/${c!.id}/cancel`).send({ at: at.toISOString(), exit: "anticipada", effectiveDate: date }).expect(201);
    expect(res.body).toEqual({ contractId: c!.id, withinGuarantee: false, effectiveAt: dayAfterPa(date).toISOString(), exit: "anticipada", inputIgnored: false });
    const ev = (await events("clientes.contrato.cancelado.v1", (p) => p["contractId"] === c!.id))[0]!;
    expect(payloadOf(ev)).toMatchObject({ cancelledAt: at.toISOString(), exit: "anticipada" });
    const [row] = await db.select().from(schema.contracts).where(eq(schema.contracts.id, c!.id));
    expect(row!.cancelledAt?.toISOString()).toBe(at.toISOString());

    // inside the guarantee as of `at`
    const r2 = await db.transaction((tx) => accounts.onboard(tx, signed({ company: "TEST P4 Dev Garantia, S.A.", internet: false, startAt: start })));
    const [c2] = await contractsOf(r2.accountId);
    const at2 = new Date(start.getTime() + 10 * DAY);
    const res2 = await http.post(`/api/v1/dev/contracts/${c2!.id}/cancel`).send({ at: at2.toISOString() }).expect(201);
    expect(res2.body).toMatchObject({ withinGuarantee: true, exit: "garantia", effectiveAt: at2.toISOString() });

    const prod = new AccountsController(accounts, { ...app.get<BaseEnv>(ENV), ENV_NAME: "prod" });
    let refused: unknown;
    try {
      void prod.devCancel(c2!.id, { at: at2 }, undefined);
    } catch (e) {
      refused = e;
    }
    expect(refused).toBeInstanceOf(ForbiddenException);
    expect((refused as ForbiddenException).getResponse()).toMatchObject({ errors: [{ code: "dev_only" }] });
  });
});

describe("P4-4 billing status from facturacion (P16, CONTRACT §7.2.4)", () => {
  it("suspension and reactivation: one cuenta.actualizada {reason estado} each, chained to the billing event; repeats are no-ops", async () => {
    const { accountId } = await db.transaction((tx) => accounts.onboard(tx, signed({ company: "TEST P4 Mora, S.A." })));
    const m1 = meta();
    expect(await db.transaction((tx) => accounts.applyBillingStatus(tx, accountId, "suspendido", m1))).toEqual({ changed: true, status: "suspendido" });
    expect(await statusOf(accountId)).toBe("suspendido");
    let estado = await estadoOf(accountId);
    expect(estado).toHaveLength(1);
    expect(payloadOf(estado[0]!)).toMatchObject({ accountId, reason: "estado", status: "suspendido" });
    expect(estado[0]!.correlationId).toBe(m1.correlationId);
    expect(estado[0]!.causationId).toBe(m1.causationId);
    expect(JSON.stringify(estado[0]!.envelope)).not.toMatch(/temporaryPassword|keycloakUserId/);

    // redelivery / replay of the suspension → nothing
    expect(await db.transaction((tx) => accounts.applyBillingStatus(tx, accountId, "suspendido", meta()))).toEqual({ changed: false, reason: "sin_cambio", status: "suspendido" });
    expect(await estadoOf(accountId)).toHaveLength(1);

    const m2 = meta();
    expect(await db.transaction((tx) => accounts.applyBillingStatus(tx, accountId, "activo", m2))).toEqual({ changed: true, status: "activo" });
    expect(await statusOf(accountId)).toBe("activo");
    estado = await estadoOf(accountId);
    expect(estado).toHaveLength(2);
    expect(estado.map((e) => payloadOf(e)["status"]).sort()).toEqual(["activo", "suspendido"]);
    expect(estado.find((e) => payloadOf(e)["status"] === "activo")!.correlationId).toBe(m2.correlationId);
    expect(await db.transaction((tx) => accounts.applyBillingStatus(tx, accountId, "activo", meta()))).toEqual({ changed: false, reason: "sin_cambio", status: "activo" });
    expect(await estadoOf(accountId)).toHaveLength(2);
  });

  it("a cancelled account is never suspended nor reactivated; an unknown account changes nothing", async () => {
    const { accountId } = await db.transaction((tx) => accounts.onboard(tx, signed({ company: "TEST P4 Mora Cancelada, S.A.", internet: false })));
    const [c] = await contractsOf(accountId);
    await accounts.cancel(c!.id, "TEST garantía", undefined); // inside the guarantee → account cancelado
    expect(await statusOf(accountId)).toBe("cancelado");
    const before = (await estadoOf(accountId)).length;
    expect(await db.transaction((tx) => accounts.applyBillingStatus(tx, accountId, "suspendido", meta()))).toEqual({ changed: false, reason: "cuenta_cancelada", status: "cancelado" });
    expect(await db.transaction((tx) => accounts.applyBillingStatus(tx, accountId, "activo", meta()))).toEqual({ changed: false, reason: "cuenta_cancelada", status: "cancelado" });
    expect(await statusOf(accountId)).toBe("cancelado");
    expect(await estadoOf(accountId)).toHaveLength(before);
    expect(await db.transaction((tx) => accounts.applyBillingStatus(tx, uuidv7(), "suspendido", meta()))).toEqual({ changed: false, reason: "cuenta_desconocida" });
  });

  it("a suspended account stays suspended when a new contract is signed (billing lifts it)", async () => {
    const first = signed({ company: "TEST P4 Mora Nuevo Contrato, S.A.", internet: false });
    const { accountId } = await db.transaction((tx) => accounts.onboard(tx, first));
    await db.transaction((tx) => accounts.applyBillingStatus(tx, accountId, "suspendido", meta()));
    const second = signed({ company: "TEST P4 Mora Nuevo Contrato, S.A.", internet: false });
    await db.transaction((tx) => accounts.onboard(tx, { ...second, account: { ...second.account, ruc: first.account.ruc } }));
    expect(await statusOf(accountId)).toBe("suspendido");
  });
});

describe("P4-5 a recount back to the plan publishes (CONTRACT §7.2.5)", () => {
  it("15 users: count 20 → published; recount 12 → published with billedUsers 15; recount 13 → nothing", async () => {
    const { accountId } = await db.transaction((tx) => accounts.onboard(tx, signed({ company: "TEST P4 Reconteo, S.A.", users: 15 })));
    const [soporte] = await db.select().from(schema.contracts).where(and(eq(schema.contracts.accountId, accountId), eq(schema.contracts.kind, "soporte")));
    const period = "2026-10";
    // Phase 8: the count arrives as NetOps' monthly usage (integraciones.uso.mensual); counted = devicesCounted
    let revision = 0;
    const count = (n: number) => ({
      accountId,
      period,
      usersCounted: n + 5,
      devicesCounted: n,
      servers: 1,
      revision: ++revision,
      receivedAt: new Date().toISOString(),
      simulated: true,
    });
    const usage = () => events("clientes.usuarios.actualizados.v1", (p) => p["contractId"] === soporte!.id && p["period"] === period);
    expect(await db.transaction((tx) => accounts.applyUsage(tx, count(20), meta()))).toMatchObject({ billed: 20, published: true });
    expect(await db.transaction((tx) => accounts.applyUsage(tx, count(12), meta()))).toMatchObject({ counted: 12, billed: 15, published: true });
    expect(await db.transaction((tx) => accounts.applyUsage(tx, count(13), meta()))).toMatchObject({ counted: 13, billed: 15, published: false });
    const evs = (await usage()).map(payloadOf);
    expect(evs).toHaveLength(2);
    expect(evs.find((p) => p["users"] === 12)).toEqual({ accountId, contractId: soporte!.id, period, users: 12, contractedUsers: 15, billedUsers: 15, source: "netops_count" });
  });
});
