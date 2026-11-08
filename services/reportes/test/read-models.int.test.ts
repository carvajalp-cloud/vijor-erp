import "reflect-metadata";

import type { CustomerDataAccess } from "@vijor/events";
import { and, eq, sql } from "drizzle-orm";
import { v7 as uuidv7 } from "uuid";
import { afterAll, beforeAll, describe, expect, it } from "vitest";

import { AccessLogService } from "../src/application/access-log.service.js";
import { ReportsService } from "../src/application/reports.service.js";
import * as schema from "../src/infrastructure/db/index.js";

import { type Booted, bootRep, cleanup, meta, pa, seedAccount, stamp } from "./support.js";

/** §16.2 reportes: every read model from sample events (guards, replays), the access log sources and delivery marks. */
let b: Booted;
let access: AccessLogService;
let reports: ReportsService;
const accounts: string[] = [];
const T = (ms: number) => new Date(Date.UTC(2030, 10, 15, 15) + ms);
const usd = (amount: string) => ({ amount, currency: "USD" as const });

beforeAll(async () => {
  b = await bootRep();
  access = b.app.get(AccessLogService);
  reports = b.app.get(ReportsService);
});

afterAll(async () => {
  if (b) {
    await cleanup(b.db, accounts, b.since);
    await b.app.close();
  }
});

async function account() {
  const a = await seedAccount(b);
  accounts.push(a.accountId);
  return a;
}

const tx = <R>(fn: (t: Parameters<Parameters<Booted["db"]["transaction"]>[0]>[0]) => Promise<R>) => b.db.transaction(fn);

describe("clientes read models", () => {
  it("builds account_rm and contract_rm, ignores contacts, and an older snapshot never overwrites a newer one", async () => {
    const a = await account();
    const [acc] = await b.db.select().from(schema.accountRm).where(eq(schema.accountRm.accountId, a.accountId));
    expect(acc?.company).toBe(a.company);
    expect(acc?.tenantId).toBe(b.env.TENANT_ID);
    const [c] = await b.db.select().from(schema.contractRm).where(eq(schema.contractRm.contractId, a.contractId));
    expect(c).toMatchObject({ kind: "soporte", planName: "Negocio", visitsIncluded: 2, status: "activo" });

    const snapshot = (company: string) => ({
      accountId: a.accountId,
      company,
      ruc: "TEST-8-888-888",
      dv: "11",
      billingEmail: "facturas@vijor.test",
      whatsapp: "50760000000",
      status: "suspendido" as const,
      contacts: [],
      sites: [],
      contracts: [],
      reason: "estado" as const,
    });
    await tx((t) => b.rm.onAccountUpdated(t, snapshot(`${a.company} nueva`), meta(new Date(Date.now() + 60_000))));
    await tx((t) => b.rm.onAccountUpdated(t, snapshot(`${a.company} vieja`), meta(new Date(Date.now() - 3_600_000))));
    const [after] = await b.db.select().from(schema.accountRm).where(eq(schema.accountRm.accountId, a.accountId));
    expect(after?.company).toBe(`${a.company} nueva`);
    expect(after?.status).toBe("suspendido");

    // contacts and their temporary passwords are never stored anywhere in reportes
    const hit = await b.db.execute(sql`select count(*)::int as n from account_rm where account_id = ${a.accountId} and row_to_json(account_rm)::text like '%NUNCA-SE-GUARDA%'`);
    expect((hit as unknown as { rows: { n: number }[] }).rows[0]?.n).toBe(0);
  });

  it("a republish snapshot with contracts makes the account eligible (cuenta.actualizada builds contract_rm)", async () => {
    const accountId = uuidv7();
    accounts.push(accountId);
    const contractId = uuidv7();
    await tx((t) =>
      b.rm.onAccountUpdated(
        t,
        {
          accountId,
          company: `TEST WP Republish ${stamp()}`,
          ruc: "TEST-1",
          dv: "00",
          billingEmail: "a@vijor.test",
          whatsapp: "50761111111",
          status: "activo",
          contacts: [],
          sites: [],
          reason: "republish",
          contracts: [
            {
              contractId,
              salesContractId: uuidv7(),
              number: "CT-TEST-R",
              kind: "soporte",
              planCode: "basico",
              planName: "Básico",
              users: 5,
              visitsIncluded: 1,
              slaPolicy: { responseMin: 120, onsiteNextBusinessDay: false },
              sites: [],
              startAt: pa(2030, 9, 1).toISOString(),
              endAt: pa(2031, 9, 1).toISOString(),
              status: "activo",
            },
          ],
        },
        meta(),
      ),
    );
    expect(await reports.eligibleAccounts("2030-11", { only: accountId, excluded: [] })).toEqual([accountId]);
    await tx((t) => b.rm.onContractCancelled(t, { accountId, contractId, kind: "soporte", cancelledAt: pa(2030, 10, 1).toISOString(), effectiveAt: pa(2030, 11, 1).toISOString(), withinGuarantee: false }, meta(new Date(Date.now() + 1000))));
    expect(await reports.eligibleAccounts("2030-11", { only: accountId, excluded: [] })).toEqual([]);
    expect(await reports.eligibleAccounts("2030-10", { only: accountId, excluded: [] })).toEqual([accountId]);
  });
});

describe("mesa read models", () => {
  it("tickets: created, updated, resolved; simulated breaches ignored; tickets without account ignored", async () => {
    const a = await account();
    const ticketId = uuidv7();
    const base = { ticketId, number: "TK-2030-9001", accountId: a.accountId, channel: "portal" as const, kind: "incidente" as const, priority: "media" as const, status: "nuevo" as const };
    await tx((t) => b.rm.onTicketCreated(t, { ...base, subject: "TEST impresora", openedAt: T(0).toISOString(), slaExempt: false, notifyCustomer: false }, meta(T(0))));
    await tx((t) => b.rm.onTicketCreated(t, { ...base, ticketId: uuidv7(), accountId: undefined, subject: "TEST lead", openedAt: T(0).toISOString(), slaExempt: false, notifyCustomer: false }, meta(T(0))));
    await tx((t) =>
      b.rm.onTicketUpdated(t, { ticketId, number: base.number, notifyCustomer: false, change: "estado", status: "en_proceso", kind: "incidente", priority: "alta", slaPaused: false, firstResponseAt: T(600_000).toISOString(), at: T(600_000).toISOString() }, meta(T(600_000))),
    );
    await tx((t) =>
      b.rm.onSlaBreached(t, { ticketId, number: base.number, accountId: a.accountId, contractId: a.contractId, kind: "respuesta", dueAt: T(0).toISOString(), breachedAt: T(1).toISOString(), period: "2030-11", channel: "portal", ticketKind: "incidente", priority: "media", subject: "x", simulated: true }),
    );
    await tx((t) =>
      b.rm.onSlaBreached(t, { ticketId, number: base.number, accountId: a.accountId, contractId: a.contractId, kind: "sitio", dueAt: T(0).toISOString(), breachedAt: T(2).toISOString(), period: "2030-11", channel: "portal", ticketKind: "incidente", priority: "media", subject: "x", simulated: false }),
    );
    await tx((t) =>
      b.rm.onTicketResolved(
        t,
        { ticketId, number: base.number, accountId: a.accountId, channel: "portal", kind: "incidente", priority: "alta", openedAt: T(0).toISOString(), resolvedAt: T(3_600_000).toISOString(), resolvedBy: "tec", resolutionCode: "resuelto", responseBusinessMin: 10, slaExempt: false, slaOk: true, breached: { respuesta: false, sitio: true }, notifyCustomer: false },
        meta(T(3_600_000)),
      ),
    );
    // a replayed, older update never reopens it
    await tx((t) => b.rm.onTicketUpdated(t, { ticketId, number: base.number, notifyCustomer: false, change: "estado", status: "en_proceso", kind: "incidente", priority: "alta", slaPaused: false, at: T(600_000).toISOString() }, meta(T(600_000))));
    const rows = await b.db.select().from(schema.ticketRm).where(eq(schema.ticketRm.accountId, a.accountId));
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({ status: "resuelto", priority: "alta", responseBusinessMin: 10, breachedRespuestaAt: null });
    expect(rows[0]?.breachedSitioAt?.toISOString()).toBe(T(2).toISOString());
  });

  it("visita.checkin then checkout → one visit_rm row with the on-site fields; without accountId nothing", async () => {
    const a = await account();
    const visitId = uuidv7();
    const techId = uuidv7();
    const checkin = { visitId, accountId: a.accountId, kind: "soporte" as const, technicianId: techId, technicianName: "TEST Téc", at: T(0).toISOString(), deviceAt: T(0).toISOString(), receivedAt: T(0).toISOString(), scheduledAt: T(0).toISOString(), address: "Calle 50", late: false, early: false, onsiteDueAt: T(60_000).toISOString(), onsiteOk: true };
    await tx((t) => b.rm.onVisitCheckin(t, checkin));
    await tx((t) => b.rm.onVisitCheckin(t, { ...checkin, visitId: uuidv7(), accountId: undefined }));
    await tx((t) =>
      b.rm.onVisitCheckout(t, { visitId, accountId: a.accountId, kind: "soporte", technicianId: techId, at: T(3_600_000).toISOString(), deviceAt: T(3_600_000).toISOString(), receivedAt: T(3_600_000).toISOString(), checkinAt: T(0).toISOString(), durationMin: 60, photos: 0, billableExtra: false }),
    );
    const rows = await b.db.select().from(schema.visitRm).where(eq(schema.visitRm.accountId, a.accountId));
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({ onsiteOk: true, durationMin: 60, billableExtra: false });
    expect(rows[0]?.checkinAt?.toISOString()).toBe(T(0).toISOString());
    expect(rows[0]?.checkoutAt?.toISOString()).toBe(T(3_600_000).toISOString());
    expect(rows[0]?.onsiteDueAt?.toISOString()).toBe(T(60_000).toISOString());
  });
});

describe("monitoreo read models", () => {
  it("a reopened link incident clears up_at and keeps the first down_at; backups keep a failed day failed", async () => {
    const a = await account();
    const incidentId = uuidv7();
    const link = { ticketId: uuidv7(), incidentId, monitorId: uuidv7(), accountId: a.accountId, siteId: uuidv7(), siteName: "TEST Sede", target: "1.1.1.1", method: "tcp" as const, detectedAt: T(0).toISOString(), consecutiveFailures: 3 };
    await tx((t) => b.rm.onLinkDown(t, { ...link, downAt: T(0).toISOString(), reopened: false }));
    await tx((t) => b.rm.onLinkUp(t, { ...link, downAt: T(0).toISOString(), upAt: T(600_000).toISOString(), downtimeMin: 10 }));
    await tx((t) => b.rm.onLinkDown(t, { ...link, downAt: T(900_000).toISOString(), reopened: true }));
    const [inc] = await b.db.select().from(schema.linkIncidentRm).where(eq(schema.linkIncidentRm.incidentId, incidentId));
    expect(inc?.upAt).toBeNull();
    expect(inc?.downtimeMin).toBeNull();
    expect(inc?.downAt.toISOString()).toBe(T(0).toISOString());

    const agentId = uuidv7();
    await tx((t) => b.rm.onBackupFailed(t, { ticketId: uuidv7(), checkId: uuidv7(), accountId: a.accountId, agentId, rmmAgentId: "r1", hostname: "TEST-PC", lastOkAt: null, lastCheckAt: T(0).toISOString(), consecutiveFailures: 1, maxAgeHours: 26 }));
    await tx((t) => b.rm.onBackupStatus(t, { accountId: a.accountId, period: "2030-11", generatedAt: T(1000).toISOString(), devices: [{ agentId, hostname: "TEST-PC", ok: true, lastOkAt: T(500).toISOString() }] }));
    const days = await b.db.select().from(schema.backupDayRm).where(eq(schema.backupDayRm.accountId, a.accountId));
    expect(days).toHaveLength(1);
    expect(days[0]).toMatchObject({ day: "2030-11-15", ok: false });
    expect(days[0]?.lastOkAt?.toISOString()).toBe(T(500).toISOString());
  });
});

describe("facturacion read models (balances only as delivered, §19 B2)", () => {
  const invoice = (accountId: string, invoiceId: string, total: string, balance: string) => ({
    invoiceId,
    number: `FAC-2030-${String(Math.floor(Math.random() * 900000) + 100000)}`,
    accountId,
    company: "TEST",
    kind: "mensual" as never,
    period: "2030-11",
    lines: [] as never,
    subtotal: usd(total),
    discount: usd("0.00"),
    itbms: usd("0.00"),
    total: usd(total),
    balance: usd(balance),
    issuedAt: T(0).toISOString(),
    dueAt: T(5 * 86_400_000).toISOString(),
    dueDate: "2030-11-20",
    cufe: "FE-SIM-TEST",
    pacSimulated: true,
    pdfKey: "k",
    link: { url: "http://localhost:3100/factura/x?token=y", expiresAt: T(1).toISOString() } as never,
    firstInvoice: true,
    charge: { mode: "manual" } as never,
  });
  const payment = (accountId: string, invoiceId: string, kind: "manual" | "retencion", balanceAfter: string) => ({
    paymentId: uuidv7(),
    invoiceId,
    invoiceNumber: "FAC-X",
    accountId,
    channel: "manual" as never,
    kind,
    amount: usd("1.00"),
    feeEstimated: usd("0.00"),
    itbmsWithheld: usd("0.00"),
    balanceAfter: usd(balanceAfter),
    partial: balanceAfter !== "0.00",
    paidAt: T(0).toISOString(),
  });

  it("partial payment and retencion set balance = balanceAfter; an older event never overwrites a newer balance", async () => {
    const a = await account();
    const invoiceId = uuidv7();
    await tx((t) => b.rm.onInvoiceIssued(t, invoice(a.accountId, invoiceId, "484.18", "484.18"), meta(T(0))));
    await tx((t) => b.rm.onPayment(t, payment(a.accountId, invoiceId, "manual", "242.09"), meta(T(2000))));
    await tx((t) => b.rm.onPayment(t, payment(a.accountId, invoiceId, "retencion", "300.00"), meta(T(1000)))); // older: ignored
    let [row] = await b.db.select().from(schema.invoiceRm).where(eq(schema.invoiceRm.invoiceId, invoiceId));
    expect(row).toMatchObject({ balance: "242.09", status: "emitida", total: "484.18" });
    await tx((t) => b.rm.onPayment(t, payment(a.accountId, invoiceId, "retencion", "0.00"), meta(T(3000))));
    [row] = await b.db.select().from(schema.invoiceRm).where(eq(schema.invoiceRm.invoiceId, invoiceId));
    expect(row).toMatchObject({ balance: "0.00", status: "pagada" });
  });

  it("nota_credito.emitida: with invoiceBalanceAfter sets the balance (0.00 → acreditada); without it the balance is untouched", async () => {
    const a = await account();
    const inv1 = uuidv7();
    const inv2 = uuidv7();
    await tx((t) => b.rm.onInvoiceIssued(t, invoice(a.accountId, inv1, "452.50", "452.50"), meta(T(0))));
    await tx((t) => b.rm.onInvoiceIssued(t, invoice(a.accountId, inv2, "100.00", "100.00"), meta(T(0))));
    const note = (invoiceId: string, total: string, after?: string) => ({
      creditNoteId: uuidv7(),
      number: `NC-2030-${String(Math.floor(Math.random() * 900000) + 100000)}`,
      accountId: a.accountId,
      invoiceId,
      invoiceNumber: "FAC-X",
      reason: "ajuste" as never,
      subtotal: usd(total),
      itbms: usd("0.00"),
      total: usd(total),
      cufe: "FE-SIM-NC",
      pacSimulated: true,
      pdfKey: "k",
      link: { url: "http://localhost:3100/factura/x?token=y", expiresAt: T(1).toISOString() } as never,
      issuedAt: T(1000).toISOString(),
      ...(after ? { invoiceBalanceAfter: usd(after) } : {}),
    });
    await tx((t) => b.rm.onCreditNote(t, note(inv1, "100.00", "352.50"), meta(T(1000))));
    await tx((t) => b.rm.onCreditNote(t, note(inv2, "100.00", "0.00"), meta(T(1000))));
    await tx((t) => b.rm.onCreditNote(t, note(inv1, "10.00"), meta(T(2000))));
    const [r1] = await b.db.select().from(schema.invoiceRm).where(eq(schema.invoiceRm.invoiceId, inv1));
    const [r2] = await b.db.select().from(schema.invoiceRm).where(eq(schema.invoiceRm.invoiceId, inv2));
    expect(r1).toMatchObject({ balance: "352.50", status: "emitida" });
    expect(r2).toMatchObject({ balance: "0.00", status: "acreditada" });
    const notes = await b.db.select().from(schema.creditNoteRm).where(eq(schema.creditNoteRm.accountId, a.accountId));
    expect(notes).toHaveLength(3);
  });
});

describe("access log sources", () => {
  const consulta = (accountId: string, app: "erp" | "portal" = "erp"): CustomerDataAccess => ({
    accessId: uuidv7(),
    accountId,
    actor: { kind: app === "portal" ? "cliente" : "staff", sub: "test-staff", name: "TEST Ana", app },
    resource: "ticket",
    resourceId: uuidv7(),
    resourceLabel: "TK-2030-0001",
    action: "consulta",
    at: new Date().toISOString(),
  });

  it("stores the five consulta.registrada producers, remote sessions and M365 changes once (replays add nothing)", async () => {
    const a = await account();
    const producers = ["clientes", "mesa", "facturacion", "monitoreo", "notificaciones"] as const;
    const samples = producers.map((p) => [p, consulta(a.accountId)] as const);
    for (const [p, s] of samples) {
      await tx((t) => access.onConsulta(t, s, p));
      await tx((t) => access.onConsulta(t, s, p)); // replay
    }
    const session = { accountId: a.accountId, agentId: uuidv7(), hostname: "TEST-SRV", technicianId: "tecnico1", technicianName: "TEST Técnico", action: "sesion_remota", at: new Date().toISOString(), rmmSessionId: `s-${stamp()}` };
    await tx((t) => access.onRemoteSession(t, session));
    await tx((t) => access.onRemoteSession(t, session));
    const change = {
      changeId: uuidv7(),
      ticketId: uuidv7(),
      accountId: a.accountId,
      action: "alta" as const,
      status: "aplicado" as const,
      userPrincipalName: "ana@test.onmicrosoft.com",
      displayName: "Ana",
      requestedBy: { kind: "cliente" as const, sub: "u1", name: "TEST Cliente", app: "portal" as const },
      licensedUsers: 4,
      enabledUsers: 4,
      at: new Date().toISOString(),
      simulated: true,
    };
    await tx(async (t) => {
      await b.rm.onM365Changed(t, change);
      await access.onM365Change(t, change);
    });
    await tx(async (t) => {
      await b.rm.onM365Changed(t, change);
      await access.onM365Change(t, change);
    });
    const rows = await b.db.select().from(schema.accessLog).where(eq(schema.accessLog.accountId, a.accountId));
    expect(rows).toHaveLength(7);
    expect(rows.filter((r) => r.source === "consulta").map((r) => r.producer).sort()).toEqual([...producers].sort());
    const rmm = rows.find((r) => r.source === "sesion_remota");
    expect(rmm).toMatchObject({ id: `rmm:${session.rmmSessionId}`, actorName: "TEST Técnico", resourceLabel: "TEST-SRV", detail: { hostname: "TEST-SRV", action: "sesion_remota" } });
    expect(rows.find((r) => r.source === "m365")).toMatchObject({ id: `m365:${change.changeId}`, actorKind: "cliente", app: "portal", detail: { action: "alta", status: "aplicado" } });
    const m365 = await b.db.select().from(schema.m365ChangeRm).where(eq(schema.m365ChangeRm.accountId, a.accountId));
    expect(m365).toHaveLength(1);
    const notif = rows.find((r) => r.producer === "notificaciones");
    expect(notif?.resource).toBe("ticket");
  });

  it("access_log is tenant-isolated: a row of tenant `otro` is never listed", async () => {
    const a = await account();
    await tx((t) => access.onConsulta(t, consulta(a.accountId), "mesa"));
    await b.db.insert(schema.accessLog).values({
      id: `otro:${uuidv7()}`,
      tenantId: "otro",
      accountId: a.accountId,
      at: new Date(),
      source: "consulta",
      producer: "mesa",
      actorKind: "staff",
      actorSub: "x",
      app: "erp",
      resource: "ticket",
      action: "consulta",
    });
    const list = await access.list(a.accountId, { quien: "todos", limit: 100 });
    expect(list.items).toHaveLength(1);
    expect(list.items.every((i) => !i.id.startsWith("otro:"))).toBe(true);
  });
});

describe("delivery marks (mensaje.enviado / fallido with correlation.reportId)", () => {
  it("marks the channel delivered once; internal alerts and messages without reportId are ignored; failures by channel", async () => {
    const a = await account();
    const id = uuidv7();
    await b.db.insert(schema.monthlyReports).values({
      id,
      tenantId: b.env.TENANT_ID,
      accountId: a.accountId,
      period: "2030-11",
      status: "generado",
      dueAt: pa(2030, 12, 1, 8),
      nextAttemptAt: new Date(),
      publicToken: "a".repeat(48),
      tokenExpiresAt: pa(2031, 1, 15),
      correlationId: uuidv7(),
      pdfKey: "x.pdf",
      generatedAt: new Date(),
    });
    const sent = (channel: "whatsapp" | "email", templateCode: string, withAccount = true) => ({
      messageId: uuidv7(),
      channel,
      to: "x",
      templateCode,
      correlation: { reportId: id, ...(withAccount ? { accountId: a.accountId } : {}) },
    });
    await tx((t) => reports.onMessageSent(t, sent("whatsapp", "reporte_mensual_fallido", false), T(0)));
    let [row] = await b.db.select().from(schema.monthlyReports).where(eq(schema.monthlyReports.id, id));
    expect(row?.deliveredWhatsappAt).toBeNull();
    await tx((t) => reports.onMessageSent(t, sent("whatsapp", "reporte_mensual"), T(1000)));
    await tx((t) => reports.onMessageSent(t, sent("whatsapp", "reporte_mensual"), T(9000))); // first wins
    await tx((t) => reports.onMessageFailed(t, { messageId: uuidv7(), channel: "email", to: "x", error: "buzón lleno", correlation: { reportId: id, accountId: a.accountId } }));
    await tx((t) => reports.onMessageFailed(t, { messageId: uuidv7(), channel: "whatsapp", to: "x", error: "interna", correlation: { reportId: id } }));
    [row] = await b.db.select().from(schema.monthlyReports).where(and(eq(schema.monthlyReports.id, id)));
    expect(row?.deliveredWhatsappAt?.toISOString()).toBe(T(1000).toISOString());
    expect(row?.deliveredEmailAt).toBeNull();
    expect(row?.deliveryErrors).toEqual({ email: "buzón lleno" });
  });
});
