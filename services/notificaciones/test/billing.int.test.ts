import "reflect-metadata";

import type { INestApplication } from "@nestjs/common";
import {
  CobroFallido,
  CuentaReactivada,
  CuentaSuspendida,
  DocumentoFiscalRechazado,
  FacturaEmitida,
  FacturaPagada,
  FacturaVencida,
  MedioPagoSolicitado,
  NotaCreditoEmitida,
  ReembolsoProcesado,
  TicketCreado,
  WhatsappRecibido,
} from "@vijor/events";
import { DB, type Database, EventBus, bootstrapService, loadEnv, outbox } from "@vijor/service-kit";
import { and, eq, gte, inArray, isNull, like, or, sql } from "drizzle-orm";
import { v7 as uuidv7 } from "uuid";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";

import { ACCOUNT_RM_GRACE_MS, AccountNotYetKnownError, BillingNotifier, FACTURACION_EVENTS_SINCE } from "../src/application/billing.notifier.js";
import type { EventMeta } from "../src/application/event-meta.js";
import { HelpdeskNotifier } from "../src/application/helpdesk.notifier.js";
import { type NotifTx, NotifyService } from "../src/application/notify.service.js";
import { waId } from "../src/domain/templates.js";
import { EmailAdapter } from "../src/infrastructure/adapters.js";
import * as schema from "../src/infrastructure/db/index.js";

/**
 * CONTRACT §7.4 / §14.2 (notificaciones): every consumed facturacion subject → the §9 messages exactly once per dedupe
 * key, with the §17 H6 correlation; the suspended-account reply; the failed prior notice. Handlers are called inside
 * db.transaction (consumers never run with listen:false). Shared dev database: TEST data tracked by id, the run's outbox
 * rows marked published in afterAll (the running service is stopped while this runs).
 */
const INTERNAL_WA = "50769990000";
const INTERNAL_EMAIL = "soporte@vijor.test";
const ERP = "http://localhost:3101";

process.env["SERVICE_NAME"] ??= "notificaciones";
process.env["ENV_NAME"] = "test";
process.env["AUTH_DISABLED"] = "true";
process.env["WHATSAPP_MODE"] = "simulated";
process.env["EMAIL_MODE"] = "simulated";
process.env["WHATSAPP_VERIFY_TOKEN"] = "test-verify";
process.env["NOTIF_INTERNAL_WHATSAPP"] = INTERNAL_WA;
process.env["NOTIF_INTERNAL_EMAIL"] = INTERNAL_EMAIL;
process.env["ERP_URL"] = ERP;
delete process.env["WHATSAPP_APP_SECRET"];
delete process.env["REDIS_URL"];
process.env["DATABASE_URL"] ??= "postgresql://notificaciones:notificaciones_dev_password@localhost:5432/vijor_notificaciones";
process.env["NATS_URL"] ??= "nats://localhost:4222";

const FACTURACION_SUBJECTS = [
  "facturacion.factura.emitida.v1",
  "facturacion.factura.pagada.v1",
  "facturacion.cobro.fallido.v1",
  "facturacion.factura.vencida.v1",
  "facturacion.cuenta.suspendida.v1",
  "facturacion.cuenta.reactivada.v1",
  "facturacion.nota_credito.emitida.v1",
  "facturacion.medio_pago.solicitado.v1",
  "facturacion.documento_fiscal.rechazado.v1",
  "facturacion.reembolso.procesado.v1",
  "facturacion.aviso.operacion.v1",
];

const testStart = new Date();
const RUN = String(Date.now()).slice(-6);

let app: INestApplication;
let db: Database<typeof schema>;
let notify: NotifyService;
let billing: BillingNotifier;
let helpdesk: HelpdeskNotifier;

const accounts: string[] = [];
const phones: string[] = [];
const emails: string[] = [];
const dedupeKeys: string[] = [];
const taken = new Set<string>(["61124242", "69990000", "69990001"]);

const usd = (amount: string) => ({ amount, currency: "USD" as const });
const meta = (occurredAt = new Date().toISOString()): EventMeta => ({ correlationId: uuidv7(), causationId: uuidv7(), occurredAt });
const inTx = <T>(fn: (t: NotifTx) => Promise<T>): Promise<T> => notify.inTransaction(fn);
const link = (id: string) => ({ url: `https://vijor.test/factura/${id}?t=TEST-${RUN}` });

function testPhone(): string {
  for (;;) {
    const local = `6${String(Math.floor(Math.random() * 10_000_000)).padStart(7, "0")}`;
    if (!taken.has(local)) {
      taken.add(local);
      phones.push(waId(local));
      return local;
    }
  }
}

/** Messages by dedupe key (each one remembered for the cleanup). */
async function byKey(...keys: string[]) {
  dedupeKeys.push(...keys);
  return db.select().from(schema.messages).where(inArray(schema.messages.dedupeKey, keys));
}

/** Every message of a template correlated to an account (customer messages only carry accountId). */
function forAccount(accountId: string, templateCode: string) {
  return db.select().from(schema.messages).where(and(sql`${schema.messages.correlation}->>'accountId' = ${accountId}`, eq(schema.messages.templateCode, templateCode)));
}

interface TestAccount {
  accountId: string;
  company: string;
  wa: string;
  email: string;
}

async function seedAccount(label: string, status = "activo"): Promise<TestAccount> {
  const accountId = uuidv7();
  accounts.push(accountId);
  const local = testPhone();
  const email = `pagos+${label.toLowerCase()}${RUN}@cliente.test`;
  emails.push(email);
  const company = `TEST Cobros ${label} ${RUN}, S.A.`;
  await inTx((t) => notify.upsertAccountRm(t, { accountId, company, whatsapp: local, billingEmail: email, contacts: [{ name: "Ana Prueba", phone: local }], status }));
  return { accountId, company, wa: waId(local), email };
}

function issued(a: TestAccount, over: Record<string, unknown> = {}) {
  const invoiceId = uuidv7();
  return FacturaEmitida.payload.parse({
    invoiceId,
    number: `FAC-2026-${RUN}1`,
    accountId: a.accountId,
    company: a.company,
    kind: "mensual",
    period: "2026-12",
    lines: [{ code: "plan", description: "Plan Negocio, diciembre de 2026", qty: "1", unitPrice: usd("1250.00"), amount: usd("1250.00"), source: "plan" }],
    subtotal: usd("1250.00"),
    discount: usd("0.00"),
    itbms: usd("87.50"),
    total: usd("1337.50"),
    balance: usd("1337.50"),
    issuedAt: "2027-01-02T14:00:00.000Z",
    dueAt: "2027-01-07T05:00:00.000Z",
    dueDate: "2027-01-06",
    cufe: `FE-SIM-${RUN}`,
    pacSimulated: true,
    pdfKey: `facturas/2026/FAC-2026-${RUN}1.pdf`,
    link: link(invoiceId),
    firstInvoice: false,
    charge: { mode: "automatico", gateway: "tarjeta", methodLabel: "tarjeta Visa terminada en 4242" },
    ...over,
  });
}

beforeAll(async () => {
  const baseEnv = loadEnv();
  const { AppModule } = await import("../src/app.module.js");
  app = await bootstrapService({ module: AppModule, env: baseEnv, openapi: { title: "test", description: "" }, listen: false });
  db = app.get<Database<typeof schema>>(DB);
  notify = app.get(NotifyService);
  billing = app.get(BillingNotifier);
  helpdesk = app.get(HelpdeskNotifier);
});

afterAll(async () => {
  if (db) {
    const mine = or(
      ...(dedupeKeys.length > 0 ? [inArray(schema.messages.dedupeKey, dedupeKeys)] : []),
      ...(phones.length > 0 ? [inArray(schema.messages.toAddr, phones), inArray(schema.messages.fromAddr, phones)] : []),
      ...(emails.length > 0 ? [inArray(schema.messages.toAddr, emails)] : []),
      ...(accounts.length > 0 ? [inArray(sql`${schema.messages.correlation}->>'accountId'`, accounts)] : []),
    );
    if (mine) await db.delete(schema.messages).where(mine);
    if (accounts.length > 0) await db.update(schema.conversations).set({ accountId: null }).where(inArray(schema.conversations.accountId, accounts));
    const addrs = [...phones, ...emails];
    if (addrs.length > 0) await db.delete(schema.conversations).where(inArray(schema.conversations.waId, addrs));
    if (accounts.length > 0) await db.delete(schema.accountRm).where(inArray(schema.accountRm.accountId, accounts));
    await db.delete(schema.webhookInbox).where(and(eq(schema.webhookInbox.source, "whatsapp"), like(schema.webhookInbox.externalId, "TEST-wamid-%")));
    // C10: nothing this run wrote may reach NATS when the service starts again
    await db.update(outbox).set({ publishedAt: new Date() }).where(and(isNull(outbox.publishedAt), gte(outbox.occurredAt, testStart)));
  }
  await app?.close();
});

describe("billing notifications (CONTRACT §7.4, §9)", () => {
  it("B0 subscribes the ten consumed facturacion subjects (pago.registrado is not consumed) and writes the replay cutover", async () => {
    const subjects = [...app.get(EventBus).subjects];
    expect(subjects.filter((s) => s.startsWith("facturacion.")).sort()).toEqual([...FACTURACION_SUBJECTS].sort());
    expect(subjects).not.toContain("facturacion.pago.registrado.v1");
    const [row] = await db.select().from(schema.settings).where(eq(schema.settings.key, FACTURACION_EVENTS_SINCE));
    expect(typeof row?.value).toBe("string");
  });

  it("B1 factura.emitida → factura_emitida on WhatsApp + e-mail, once per dedupe key; money with separators; manual mode from the Panamá dueDate; 0.00 → no charge line", async () => {
    const a = await seedAccount("Emitida");
    const p = issued(a);
    await inTx((t) => billing.onInvoiceIssued(t, p, meta()));
    await inTx((t) => billing.onInvoiceIssued(t, p, meta()));
    const rows = await byKey(`factura_emitida:${p.invoiceId}:whatsapp`, `factura_emitida:${p.invoiceId}:email`);
    expect(rows).toHaveLength(2);
    const wa = rows.find((r) => r.channel === "whatsapp");
    const mail = rows.find((r) => r.channel === "email");
    expect(wa).toMatchObject({ toAddr: a.wa, status: "queued", correlation: { accountId: a.accountId, invoiceId: p.invoiceId } });
    expect(wa?.body).toBe(
      `Hola, ${a.company}: ya está tu factura ${p.number} de diciembre de 2026 por $1,337.50 (ITBMS incluido). Puedes verla y descargarla aquí: ${p.link.url}\nSe cobrará de forma automática con tu tarjeta Visa terminada en 4242.\n(Documento de prueba sin validez fiscal.)`,
    );
    expect(mail).toMatchObject({ toAddr: a.email, subject: `Tu factura ${p.number} de Vijor Networks` });
    expect(await forAccount(a.accountId, "factura_emitida")).toHaveLength(2);

    const manual = issued(a, { kind: "alta", period: undefined, pacSimulated: false, charge: { mode: "manual" } });
    await inTx((t) => billing.onInvoiceIssued(t, manual, meta()));
    const [m] = await byKey(`factura_emitida:${manual.invoiceId}:whatsapp`);
    // dueDate 2027-01-06 (Panamá), never the UTC date of dueAt (2027-01-07T05:00Z), §17 H8
    expect(m?.body).toBe(
      `Hola, ${a.company}: ya está tu factura ${manual.number} de inicio de servicio por $1,337.50 (ITBMS incluido). Puedes verla y descargarla aquí: ${manual.link.url}\nPuedes pagarla con Yappy o tarjeta en el mismo enlace hasta el 6 de enero de 2027.`,
    );

    const zero = issued(a, { kind: "cierre", period: undefined, total: usd("0.00"), balance: usd("0.00"), subtotal: usd("0.00"), itbms: usd("0.00") });
    await inTx((t) => billing.onInvoiceIssued(t, zero, meta()));
    const [z] = await byKey(`factura_emitida:${zero.invoiceId}:whatsapp`);
    expect(z?.body).toContain("de cierre de tu contrato por $0.00 (ITBMS incluido).");
    expect(z?.body).not.toContain("Se cobrará");
    expect(z?.body).not.toContain("Puedes pagarla");
  });

  it("B2 factura.pagada → pago_recibido with paymentId in the stored correlation (§17 H6); manual payment has no method text", async () => {
    const a = await seedAccount("Pagada");
    const invoiceId = uuidv7();
    const paymentId = uuidv7();
    const p = FacturaPagada.payload.parse({ invoiceId, number: `FAC-2026-${RUN}2`, accountId: a.accountId, paymentId, channel: "tarjeta", amount: usd("1337.50"), paidAt: new Date().toISOString(), methodLabel: "tarjeta Visa terminada en 4242", link: link(invoiceId) });
    await inTx((t) => billing.onInvoicePaid(t, p, meta()));
    await inTx((t) => billing.onInvoicePaid(t, p, meta()));
    const rows = await byKey(`pago_recibido:${invoiceId}:whatsapp`, `pago_recibido:${invoiceId}:email`);
    expect(rows).toHaveLength(2);
    for (const r of rows) expect(r.correlation).toEqual({ accountId: a.accountId, invoiceId, paymentId });
    expect(rows.find((r) => r.channel === "whatsapp")?.body).toBe(
      `Recibimos tu pago de $1,337.50 de la factura ${p.number} con tu tarjeta Visa terminada en 4242. ¡Gracias, ${a.company}! Tu factura pagada está aquí: ${p.link.url}`,
    );
    const manualInvoice = uuidv7();
    await inTx((t) => billing.onInvoicePaid(t, FacturaPagada.payload.parse({ ...p, invoiceId: manualInvoice, paymentId: uuidv7(), channel: "manual", methodLabel: undefined, link: link(manualInvoice) }), meta()));
    const [m] = await byKey(`pago_recibido:${manualInvoice}:whatsapp`);
    expect(m?.body).toContain(`de la factura ${p.number}. ¡Gracias,`);
  });

  it("B3 cobro.fallido → cobro_fallido only on attempt 1 and on the final failure", async () => {
    const a = await seedAccount("Fallido");
    const invoiceId = uuidv7();
    const base = { invoiceId, number: `FAC-2026-${RUN}3`, accountId: a.accountId, gateway: "tarjeta", amount: usd("401.25"), reason: "fondos insuficientes", methodLabel: "tarjeta Visa terminada en 4242", link: link(invoiceId) };
    const first = CobroFallido.payload.parse({ ...base, paymentId: uuidv7(), attempt: 1, final: false, nextAttemptAt: "2027-01-03T14:00:00.000Z" });
    const second = CobroFallido.payload.parse({ ...base, paymentId: uuidv7(), attempt: 2, final: false, nextAttemptAt: "2027-01-05T14:00:00.000Z" });
    const last = CobroFallido.payload.parse({ ...base, paymentId: uuidv7(), attempt: 4, final: true });
    for (const p of [first, second, last]) await inTx((t) => billing.onChargeFailed(t, p, meta()));
    const [f] = await byKey(`cobro_fallido:${first.paymentId}:whatsapp`);
    expect(f?.body).toBe(
      `Hola, ${a.company}: no pudimos cobrar la factura ${base.number} ($401.25) con tu tarjeta Visa terminada en 4242. Lo intentaremos de nuevo el 3 de enero de 2027 a las 9:00 a. m. Si prefieres, págala ahora o cambia tu medio de pago aquí: ${base.link.url}`,
    );
    expect(f?.correlation).toEqual({ accountId: a.accountId, invoiceId, paymentId: first.paymentId });
    expect(await byKey(`cobro_fallido:${second.paymentId}:whatsapp`, `cobro_fallido:${second.paymentId}:email`)).toHaveLength(0);
    const finals = await byKey(`cobro_fallido:${last.paymentId}:whatsapp`, `cobro_fallido:${last.paymentId}:email`);
    expect(finals).toHaveLength(2);
    for (const r of finals) expect(r.body).toContain("Ya no haremos más intentos automáticos con ese medio de pago.");
    expect(await forAccount(a.accountId, "cobro_fallido")).toHaveLength(4);
  });

  it("B4 factura.vencida: 3 → factura_vencida; 15 with service → aviso_suspension {invoiceId}; 15 without service → factura_vencida + internal cobro_sin_servicio, never aviso_suspension (§17 H7)", async () => {
    const a = await seedAccount("Vencida");
    const invoiceId = uuidv7();
    const base = { invoiceId, number: `FAC-2026-${RUN}4`, accountId: a.accountId, total: usd("1337.50"), balance: usd("1337.50"), dueAt: "2027-01-07T05:00:00.000Z", dueDate: "2027-01-06", link: link(invoiceId) };
    await inTx((t) => billing.onInvoiceOverdue(t, FacturaVencida.payload.parse({ ...base, daysOverdue: 3, serviceInForce: true }), meta()));
    const three = await byKey(`factura_vencida:${invoiceId}:3:whatsapp`, `factura_vencida:${invoiceId}:3:email`);
    expect(three).toHaveLength(2);
    expect(three.find((r) => r.channel === "whatsapp")?.body).toBe(
      `Hola, ${a.company}: tu factura ${base.number} venció el 6 de enero de 2027 y tiene un saldo pendiente de $1,337.50. Puedes pagarla con Yappy o tarjeta aquí: ${base.link.url}\nSi ya pagaste, escríbenos por aquí y lo revisamos.`,
    );
    const notice = FacturaVencida.payload.parse({ ...base, daysOverdue: 15, serviceInForce: true, suspensionAt: "2027-01-24T14:00:00.000Z" });
    await inTx((t) => billing.onInvoiceOverdue(t, notice, meta()));
    await inTx((t) => billing.onInvoiceOverdue(t, notice, meta()));
    const avisos = await byKey(`aviso_suspension:${invoiceId}:whatsapp`, `aviso_suspension:${invoiceId}:email`);
    expect(avisos).toHaveLength(2);
    for (const r of avisos) expect(r.correlation).toEqual({ accountId: a.accountId, invoiceId });
    expect(avisos.find((r) => r.channel === "whatsapp")?.body).toContain(
      `tu factura ${base.number} tiene 15 días de vencida, con un saldo de $1,337.50. Si no se paga antes del 24 de enero de 2027, ese día suspenderemos el servicio`,
    );
    expect(avisos.find((r) => r.channel === "email")?.subject).toBe(`Aviso de suspensión del servicio: factura ${base.number}`);
    expect(await byKey(`factura_vencida:${invoiceId}:15:whatsapp`)).toHaveLength(0);

    const b = await seedAccount("SinServicio");
    const other = uuidv7();
    await inTx((t) => billing.onInvoiceOverdue(t, FacturaVencida.payload.parse({ ...base, invoiceId: other, accountId: b.accountId, daysOverdue: 15, serviceInForce: false, link: link(other) }), meta()));
    expect(await byKey(`factura_vencida:${other}:15:whatsapp`, `factura_vencida:${other}:15:email`)).toHaveLength(2);
    expect(await forAccount(b.accountId, "aviso_suspension")).toHaveLength(0);
    const internal = await byKey(`cobro_sin_servicio:${other}:whatsapp`, `cobro_sin_servicio:${other}:email`);
    expect(internal.map((r) => r.toAddr).sort()).toEqual([INTERNAL_EMAIL, INTERNAL_WA].sort());
    for (const r of internal) {
      expect(r.correlation).toEqual({ invoiceId: other });
      expect(r.body).toContain(`La factura ${base.number} de ${b.company} tiene 15 días de vencida (saldo $1,337.50)`);
      expect(r.body).toContain(`${ERP}/facturacion/${other}`);
    }
  });

  it("B5 cuenta.suspendida → cuenta_suspendida + internal; cuenta.reactivada → cuenta_reactivada; suspensionId kept", async () => {
    const a = await seedAccount("Suspendida");
    const suspensionId = uuidv7();
    const inv1 = uuidv7();
    const p = CuentaSuspendida.payload.parse({
      accountId: a.accountId,
      suspensionId,
      reason: "mora",
      balance: usd("2675.00"),
      invoices: [
        { invoiceId: inv1, number: `FAC-2026-${RUN}5`, balance: usd("1337.50") },
        { invoiceId: uuidv7(), number: `FAC-2026-${RUN}6`, balance: usd("1337.50") },
      ],
      suspendedAt: new Date().toISOString(),
      link: link(inv1),
    });
    await inTx((t) => billing.onAccountSuspended(t, p, meta()));
    await inTx((t) => billing.onAccountSuspended(t, p, meta()));
    const customer = await byKey(`cuenta_suspendida:${suspensionId}:whatsapp`, `cuenta_suspendida:${suspensionId}:email`);
    expect(customer).toHaveLength(2);
    for (const r of customer) expect(r.correlation).toEqual({ accountId: a.accountId, suspensionId });
    expect(customer.find((r) => r.channel === "whatsapp")?.body).toBe(
      `Hola, ${a.company}: suspendimos tu servicio de Vijor Networks por un saldo vencido de $2,675.00. Lo reactivamos de inmediato en cuanto se registre el pago: ${p.link.url}\nSi tienes una emergencia de seguridad, escríbenos igual por aquí.`,
    );
    const internal = await byKey(`cuenta_suspendida_interna:${suspensionId}:whatsapp`, `cuenta_suspendida_interna:${suspensionId}:email`);
    expect(internal).toHaveLength(2);
    expect(internal.find((r) => r.channel === "whatsapp")?.body).toBe(
      `Se suspendió el servicio de ${a.company} por un saldo vencido de $2,675.00 (facturas FAC-2026-${RUN}5, FAC-2026-${RUN}6). ${ERP}/clientes/${a.accountId}?tab=facturacion`,
    );
    for (const r of internal) expect(r.correlation).toEqual({ suspensionId });

    await inTx((t) => billing.onAccountReactivated(t, CuentaReactivada.payload.parse({ accountId: a.accountId, suspensionId, reason: "pago", reactivatedAt: new Date().toISOString() }), meta()));
    const back = await byKey(`cuenta_reactivada:${suspensionId}:whatsapp`, `cuenta_reactivada:${suspensionId}:email`);
    expect(back).toHaveLength(2);
    expect(back.find((r) => r.channel === "whatsapp")?.body).toBe(`¡Listo, ${a.company}! Registramos tu pago y tu servicio de Vijor Networks está activo otra vez. Escríbenos por aquí para cualquier solicitud.`);
  });

  it("B6 nota_credito.emitida → nota_credito_emitida with creditNoteId; a manual refund also → internal reembolso_manual", async () => {
    const a = await seedAccount("Nota");
    const invoiceId = uuidv7();
    const card = NotaCreditoEmitida.payload.parse({
      creditNoteId: uuidv7(),
      number: `NC-2026-${RUN}1`,
      accountId: a.accountId,
      invoiceId,
      invoiceNumber: `FAC-2026-${RUN}7`,
      reason: "garantia",
      subtotal: usd("362.00"),
      itbms: usd("25.34"),
      total: usd("387.34"),
      refund: { amount: usd("387.34"), channel: "tarjeta", status: "aprobado", methodLabel: "tarjeta Visa terminada en 4242" },
      cufe: `NC-SIM-${RUN}`,
      pacSimulated: true,
      pdfKey: `facturas/2026/NC-2026-${RUN}1.pdf`,
      link: link(invoiceId),
      issuedAt: new Date().toISOString(),
    });
    await inTx((t) => billing.onCreditNoteIssued(t, card, meta()));
    const rows = await byKey(`nota_credito_emitida:${card.creditNoteId}:whatsapp`, `nota_credito_emitida:${card.creditNoteId}:email`);
    expect(rows).toHaveLength(2);
    for (const r of rows) expect(r.correlation).toEqual({ accountId: a.accountId, invoiceId, creditNoteId: card.creditNoteId });
    expect(rows.find((r) => r.channel === "whatsapp")?.body).toBe(
      `Hola, ${a.company}: emitimos la nota de crédito ${card.number} por $387.34 a tu factura ${card.invoiceNumber} (garantía del primer mes). Devolvimos $387.34 a tu tarjeta Visa terminada en 4242; puede tardar unos días en reflejarse. Puedes verla aquí: ${card.link.url}`,
    );
    expect(await byKey(`reembolso_manual:${card.creditNoteId}:whatsapp`)).toHaveLength(0);

    const manual = NotaCreditoEmitida.payload.parse({ ...card, creditNoteId: uuidv7(), number: `NC-2026-${RUN}2`, reason: "credito_sla", refund: { amount: usd("1200.00"), channel: "manual", status: "manual" } });
    await inTx((t) => billing.onCreditNoteIssued(t, manual, meta()));
    const [m] = await byKey(`nota_credito_emitida:${manual.creditNoteId}:email`);
    expect(m?.body).toContain("(ajuste de tu facturación al cierre del contrato).\n\nTe devolveremos $1,200.00 por transferencia; te escribimos para coordinarlo. Puedes verla aquí:");
    const internal = await byKey(`reembolso_manual:${manual.creditNoteId}:whatsapp`, `reembolso_manual:${manual.creditNoteId}:email`);
    expect(internal).toHaveLength(2);
    expect(internal.find((r) => r.channel === "whatsapp")?.body).toBe(
      `Hay que devolver $1,200.00 a ${a.company} por transferencia (nota de crédito ${manual.number}): el pago original fue manual. ${ERP}/facturacion/${invoiceId}`,
    );
    for (const r of internal) expect(r.correlation).toEqual({ invoiceId, creditNoteId: manual.creditNoteId });
  });

  it("B7 medio_pago.solicitado → medio_pago_solicitud with setupId, card or ACH only (no Yappy, §17 B4)", async () => {
    const a = await seedAccount("Medio");
    const setupId = uuidv7();
    const p = MedioPagoSolicitado.payload.parse({ accountId: a.accountId, setupId, reason: "fallo", link: { url: `https://vijor.test/cobro-automatico/${setupId}?t=TEST` }, expiresAt: "2027-01-06T17:00:00.000Z" });
    await inTx((t) => billing.onPaymentMethodRequested(t, p, meta()));
    const rows = await byKey(`medio_pago_solicitud:${setupId}:whatsapp`, `medio_pago_solicitud:${setupId}:email`);
    expect(rows).toHaveLength(2);
    for (const r of rows) {
      expect(r.correlation).toEqual({ accountId: a.accountId, setupId });
      expect(r.body).not.toMatch(/yappy/i);
    }
    expect(rows.find((r) => r.channel === "whatsapp")?.body).toBe(
      `Hola, ${a.company}: no pudimos cobrar con tu medio de pago actual y necesitamos uno nuevo para tus próximas facturas. Regístralo aquí, en un enlace seguro: ${p.link.url}\nPuedes usar tarjeta o débito a tu cuenta bancaria (ACH). El enlace vence el 6 de enero de 2027. Nunca te pediremos los datos de tu tarjeta por WhatsApp ni por correo.`,
    );
  });

  it("B8 documento_fiscal.rechazado → internal documento_fiscal_rechazado once per document and code", async () => {
    const a = await seedAccount("Fiscal");
    const docId = uuidv7();
    const p = DocumentoFiscalRechazado.payload.parse({ docKind: "factura", docId, number: `FAC-2026-${RUN}8`, accountId: a.accountId, company: a.company, code: "RECHAZO", message: "RUC del receptor inválido", retryable: false, at: new Date().toISOString() });
    await inTx((t) => billing.onFiscalDocumentRejected(t, p, meta()));
    await inTx((t) => billing.onFiscalDocumentRejected(t, p, meta()));
    const rows = await byKey(`documento_fiscal_rechazado:${docId}:RECHAZO:whatsapp`, `documento_fiscal_rechazado:${docId}:RECHAZO:email`);
    expect(rows).toHaveLength(2);
    expect(rows.find((r) => r.channel === "whatsapp")?.body).toBe(
      `El proveedor de facturación electrónica rechazó la factura ${p.number} de ${a.company}: RECHAZO — RUC del receptor inválido. Corrige los datos y reenvíala desde el ERP. ${ERP}/facturacion/${docId}`,
    );
    for (const r of rows) expect(r.correlation).toEqual({ invoiceId: docId });

    const note = DocumentoFiscalRechazado.payload.parse({ ...p, docKind: "nota_credito", docId: uuidv7(), number: `NC-2026-${RUN}3`, company: undefined, code: "PACCAIDO", message: "Sin respuesta del proveedor", retryable: true });
    await inTx((t) => billing.onFiscalDocumentRejected(t, note, meta()));
    const [mail] = await byKey(`documento_fiscal_rechazado:${note.docId}:PACCAIDO:email`);
    expect(mail?.subject).toBe(`Nota de crédito ${note.number} rechazada por el proveedor de facturación electrónica`);
    expect(mail?.body).toContain(`rechazó la nota de crédito ${note.number} de ${a.company}: PACCAIDO — Sin respuesta del proveedor.\n\nSeguimos reintentando; revisa la conexión con el proveedor.`);
    expect(mail?.correlation).toEqual({ creditNoteId: note.docId });
    dedupeKeys.push(`documento_fiscal_rechazado:${note.docId}:PACCAIDO:whatsapp`);
  });

  it("B9 reembolso.procesado: rechazado → internal reembolso_fallido; aprobado or manual → nothing", async () => {
    const a = await seedAccount("Reembolso");
    const base = { creditNoteId: uuidv7(), creditNoteNumber: `NC-2026-${RUN}4`, paymentId: uuidv7(), accountId: a.accountId, channel: "tarjeta", amount: usd("387.34"), at: new Date().toISOString() };
    const rejected = ReembolsoProcesado.payload.parse({ ...base, refundId: uuidv7(), status: "rechazado", error: "tarjeta vencida" });
    const approved = ReembolsoProcesado.payload.parse({ ...base, refundId: uuidv7(), status: "aprobado" });
    await inTx((t) => billing.onRefundProcessed(t, rejected, meta()));
    await inTx((t) => billing.onRefundProcessed(t, approved, meta()));
    const rows = await byKey(`reembolso_fallido:${rejected.refundId}:whatsapp`, `reembolso_fallido:${rejected.refundId}:email`);
    expect(rows).toHaveLength(2);
    expect(rows.find((r) => r.channel === "whatsapp")?.body).toBe(
      `La pasarela rechazó el reembolso de $387.34 a ${a.company} (nota de crédito ${base.creditNoteNumber}): tarjeta vencida. Hay que devolverlo por transferencia. ${ERP}/clientes/${a.accountId}?tab=facturacion`,
    );
    for (const r of rows) expect(r.correlation).toEqual({ creditNoteId: base.creditNoteId, paymentId: base.paymentId });
    expect(await byKey(`reembolso_fallido:${approved.refundId}:whatsapp`, `reembolso_fallido:${approved.refundId}:email`)).toHaveLength(0);
  });

  it("B10 a facturacion event older than the replay cutover is skipped; a missing account_rm row sends nothing to the customer (recent → retryable throw, past the grace window → skipped)", async () => {
    const a = await seedAccount("Antigua");
    const old = issued(a);
    await inTx((t) => billing.onInvoiceIssued(t, old, meta("2020-01-01T00:00:00.000Z")));
    expect(await byKey(`factura_emitida:${old.invoiceId}:whatsapp`, `factura_emitida:${old.invoiceId}:email`)).toHaveLength(0);
    const ghost = issued({ ...a, accountId: uuidv7() });
    await expect(inTx((t) => billing.onInvoiceIssued(t, ghost, meta()))).rejects.toBeInstanceOf(AccountNotYetKnownError);
    expect(await byKey(`factura_emitida:${ghost.invoiceId}:whatsapp`, `factura_emitida:${ghost.invoiceId}:email`)).toHaveLength(0);
    const stale = new Date(Date.now() - ACCOUNT_RM_GRACE_MS - 60_000).toISOString();
    await inTx((t) => billing.onInvoiceIssued(t, ghost, meta(stale)));
    expect(await byKey(`factura_emitida:${ghost.invoiceId}:whatsapp`, `factura_emitida:${ghost.invoiceId}:email`)).toHaveLength(0);
  });

  it("B13 medio_pago.solicitado before clientes.cuenta.creada lands: throws (retry, nothing kept); after the account_rm upsert → one message per channel", async () => {
    const accountId = uuidv7();
    accounts.push(accountId);
    const setupId = uuidv7();
    const p = MedioPagoSolicitado.payload.parse({ accountId, setupId, reason: "alta", link: { url: `https://vijor.test/cobro-automatico/${setupId}?t=TEST` }, expiresAt: "2027-01-06T17:00:00.000Z" });
    const m = meta();
    const keys = [`medio_pago_solicitud:${setupId}:whatsapp`, `medio_pago_solicitud:${setupId}:email`];
    await expect(inTx((t) => billing.onPaymentMethodRequested(t, p, m))).rejects.toBeInstanceOf(AccountNotYetKnownError);
    expect(await byKey(...keys)).toHaveLength(0);
    const local = testPhone();
    const email = `pagos+carrera${RUN}@cliente.test`;
    emails.push(email);
    await inTx((t) => notify.upsertAccountRm(t, { accountId, company: `TEST Cobros Carrera ${RUN}, S.A.`, whatsapp: local, billingEmail: email, contacts: [{ name: "Ana Prueba", phone: local }], status: "activo" }));
    await inTx((t) => billing.onPaymentMethodRequested(t, p, m));
    await inTx((t) => billing.onPaymentMethodRequested(t, p, m));
    const rows = await byKey(...keys);
    expect(rows.map((r) => r.channel).sort()).toEqual(["email", "whatsapp"]);
    for (const r of rows) expect(r.correlation).toEqual({ accountId, setupId });
  });

  it("B11 a suspended account still matches its WhatsApp and its new ticket gets ticket_abierto_suspendida; a security incident keeps ticket_abierto", async () => {
    const a = await seedAccount("Mora", "suspendido");
    const messageId = `TEST-wamid-${uuidv7()}`;
    await inTx((t) => notify.inbound(t, { messageId, from: a.wa, text: "No tenemos internet", timestamp: new Date() }));
    const [ev] = await db.select().from(outbox).where(and(eq(outbox.subject, WhatsappRecibido.subject), sql`${outbox.envelope}->'payload'->>'messageId' = ${messageId}`));
    expect((ev?.envelope as { payload: { matchedAccountId?: string } } | undefined)?.payload.matchedAccountId).toBe(a.accountId);

    const ticket = (over: Record<string, unknown>) =>
      TicketCreado.payload.parse({
        ticketId: uuidv7(),
        number: "TK-2026-9301",
        channel: "whatsapp",
        kind: "incidente",
        priority: "alta",
        status: "nuevo",
        subject: "TEST No tenemos internet",
        openedAt: new Date().toISOString(),
        slaExempt: true,
        notifyCustomer: true,
        accountId: a.accountId,
        customerWhatsapp: a.wa,
        ...over,
      });
    const p = ticket({});
    await inTx((t) => helpdesk.onTicketCreated(t, p, meta()));
    const [row] = await byKey(`ticket_abierto:${p.ticketId}`);
    expect(row).toMatchObject({ templateCode: "ticket_abierto_suspendida", toAddr: a.wa, correlation: { ticketId: p.ticketId, accountId: a.accountId } });
    expect(row?.body).toBe(
      "Hola, Ana Prueba: recibimos tu mensaje y quedó en el ticket TK-2026-9301. Tu servicio está suspendido por un saldo pendiente, así que por ahora no podemos atenderlo; lo retomamos en cuanto se registre el pago (usa el enlace de tu factura pendiente). Si es una emergencia de seguridad, dínoslo por aquí.",
    );
    const security = ticket({ number: "TK-2026-9302", kind: "incidente_seguridad", slaExempt: false });
    await inTx((t) => helpdesk.onTicketCreated(t, security, meta()));
    const [sec] = await byKey(`ticket_abierto:${security.ticketId}`);
    expect(sec?.templateCode).toBe("ticket_abierto");
  });

  it("B12 an aviso_suspension that fails MAX_ATTEMPTS times → aviso_suspension_fallido per internal channel, {invoiceId} only", async () => {
    const a = await seedAccount("Rebote");
    const invoiceId = uuidv7();
    const failing = `rebota+mora${RUN}@cliente.test`;
    emails.push(failing);
    const id = await inTx((t) =>
      notify.queue(t, {
        channel: "email",
        to: failing,
        templateCode: "aviso_suspension",
        variables: { company: a.company, number: `FAC-2026-${RUN}9`, days: 15, balance: "1,337.50", suspensionDate: "24 de enero de 2027", link: link(invoiceId).url },
        correlation: { accountId: a.accountId, invoiceId },
        dedupeKey: `aviso_suspension:${invoiceId}:email`,
      }),
    );
    dedupeKeys.push(`aviso_suspension:${invoiceId}:email`);
    await db.update(schema.messages).set({ attempts: 4 }).where(eq(schema.messages.id, id));
    const mail = app.get(EmailAdapter);
    const original = mail.send.bind(mail);
    const spy = vi.spyOn(mail, "send").mockImplementation(async (to: string, subject: string, text: string) => {
      if (to === failing) throw new Error("550 mailbox unavailable");
      return original(to, subject, text);
    });
    try {
      for (let pass = 0; pass < 10; pass++) {
        await notify.tick();
        const [row] = await db.select({ status: schema.messages.status }).from(schema.messages).where(eq(schema.messages.id, id));
        if (row?.status === "failed") break;
      }
    } finally {
      spy.mockRestore();
    }
    const [failed] = await db.select().from(schema.messages).where(eq(schema.messages.id, id));
    expect(failed).toMatchObject({ status: "failed", attempts: 5 });
    const alerts = await byKey(`aviso_suspension_fallido:${id}:whatsapp`, `aviso_suspension_fallido:${id}:email`);
    expect(alerts.map((r) => r.toAddr).sort()).toEqual([INTERNAL_EMAIL, INTERNAL_WA].sort());
    for (const r of alerts) {
      expect(r.correlation).toEqual({ invoiceId });
      expect(r.body).toContain(`No pudimos entregar el aviso de suspensión de la factura FAC-2026-${RUN}9 a ${a.company} por correo (${failing}): 550 mailbox unavailable.`);
      expect(r.body).toContain(`${ERP}/facturacion/${invoiceId}`);
    }
  });
});
