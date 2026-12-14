import "reflect-metadata";

import type { INestApplication } from "@nestjs/common";
import { ConsentimientoCambiado, MensajeSolicitado, type PayloadOf, PreferenciaCambiada, WhatsappRecibido } from "@vijor/events";
import { DB, type Database, ENV, EventBus, LOGGER, type Logger, OutboxWriter, bootstrapService, loadEnv, outbox } from "@vijor/service-kit";
import { and, eq, gte, inArray, isNull, like, or, sql } from "drizzle-orm";
import request from "supertest";
import { v7 as uuidv7 } from "uuid";
import { afterAll, beforeAll, describe, expect, it } from "vitest";

import type { EventMeta } from "../src/application/event-meta.js";
import { MERCADEO_EVENTS_SINCE, MarketingNotifier } from "../src/application/marketing.notifier.js";
import { type NotifTx, NotifyService, SUPPRESSED, WA_TEMPLATE_REQUIRED } from "../src/application/notify.service.js";
import { waId } from "../src/domain/templates.js";
import type { EmailAdapter, NotificacionesEnv, SendResult, WhatsappAdapter } from "../src/infrastructure/adapters.js";
import * as schema from "../src/infrastructure/db/index.js";

/**
 * CONTRACT D18, D24–D27, §6, §7.3, §12.2, §17.2 (notificaciones): mercadeo messages, the suppression list, the
 * WhatsApp BAJA/STOP keyword (customer vs non-customer, B1) and the real-mode dispatch rules with stubbed adapters.
 * Handlers are called inside a transaction. Shared dev database: TEST data tracked by address/id, the run's outbox rows
 * marked published in afterAll (the running service is stopped while this runs).
 */
const INTERNAL_WA = "50769990000";
const INTERNAL_EMAIL = "soporte@vijor.test";
const PORTAL = "http://localhost:3102";

process.env["SERVICE_NAME"] ??= "notificaciones";
process.env["ENV_NAME"] = "test";
process.env["AUTH_DISABLED"] = "true";
process.env["WHATSAPP_MODE"] = "simulated";
process.env["EMAIL_MODE"] = "simulated";
process.env["WHATSAPP_VERIFY_TOKEN"] = "test-verify";
process.env["NOTIF_INTERNAL_WHATSAPP"] = INTERNAL_WA;
process.env["NOTIF_INTERNAL_EMAIL"] = INTERNAL_EMAIL;
process.env["NOTIF_ACCOUNTANT_EMAIL"] = "contador@vijor.test";
delete process.env["NOTIF_MARKETING_REPLY_TO"];
process.env["ERP_URL"] = "http://localhost:3101";
process.env["PORTAL_URL"] = PORTAL;
delete process.env["WHATSAPP_APP_SECRET"];
delete process.env["REDIS_URL"];
process.env["DATABASE_URL"] ??= "postgresql://notificaciones:notificaciones_dev_password@localhost:5432/vijor_notificaciones";
process.env["NATS_URL"] ??= "nats://localhost:4222";

const testStart = new Date();
const RUN = String(Date.now()).slice(-6);

let app: INestApplication;
let db: Database<typeof schema>;
let notify: NotifyService;
let marketing: MarketingNotifier;

const accounts: string[] = [];
const leads: string[] = [];
const phones: string[] = [];
const emails: string[] = [];
const dedupeKeys: string[] = [];
const taken = new Set<string>(["61124242", "69990000", "69990001"]);

const meta = (occurredAt = new Date().toISOString()): EventMeta => ({ correlationId: uuidv7(), causationId: uuidv7(), occurredAt });
const inTx = <T>(fn: (t: NotifTx) => Promise<T>): Promise<T> => notify.inTransaction(fn);

function testPhone(): string {
  for (;;) {
    const local = `6${String(Math.floor(Math.random() * 10_000_000)).padStart(7, "0")}`;
    if (!taken.has(local)) {
      taken.add(local);
      phones.push(waId(local));
      return waId(local);
    }
  }
}

function testEmail(label: string): string {
  const e = `mercadeo+${label.toLowerCase()}${RUN}@lead.test`;
  emails.push(e);
  return e;
}

function solicitado(over: Partial<PayloadOf<typeof MensajeSolicitado>> & Pick<PayloadOf<typeof MensajeSolicitado>, "channel" | "to">): PayloadOf<typeof MensajeSolicitado> {
  return MensajeSolicitado.payload.parse({
    sendId: uuidv7(),
    purpose: "seguimiento",
    body: `Hola, Ana: recibimos tu solicitud y queremos ayudarte.\n\nSi no quieres recibir más mensajes como este, responde BAJA.`,
    correlation: {},
    ...over,
  });
}

function consent(channel: "whatsapp" | "email", address: string, status: "aceptado" | "baja", at: Date, source: "staff" | "enlace_correo" | "whatsapp_palabra" = "staff") {
  return ConsentimientoCambiado.payload.parse({ contactPointId: uuidv7(), channel, address, status, source, at: at.toISOString() });
}

async function rowsByKey(...keys: string[]) {
  dedupeKeys.push(...keys);
  return db.select().from(schema.messages).where(inArray(schema.messages.dedupeKey, keys));
}

async function suppression(channel: "whatsapp" | "email", address: string) {
  const [row] = await db
    .select()
    .from(schema.marketingSuppressions)
    .where(and(eq(schema.marketingSuppressions.channel, channel), eq(schema.marketingSuppressions.address, address)));
  return row;
}

async function outboxRows(subject: string, field: string, value: string) {
  return db
    .select({ envelope: outbox.envelope })
    .from(outbox)
    .where(and(eq(outbox.subject, subject), gte(outbox.occurredAt, testStart), sql`${outbox.envelope}->'payload'->>${field} = ${value}`));
}

async function outboxBySendId(subject: string, sendId: string) {
  return db
    .select({ envelope: outbox.envelope })
    .from(outbox)
    .where(and(eq(outbox.subject, subject), gte(outbox.occurredAt, testStart), sql`${outbox.envelope}->'payload'->'correlation'->>'sendId' = ${sendId}`));
}

const payloadOf = <T>(row: { envelope: unknown } | undefined) => (row?.envelope as { payload: T } | undefined)?.payload;

async function seedAccount(label: string, wa: string): Promise<string> {
  const accountId = uuidv7();
  accounts.push(accountId);
  await inTx((t) => notify.upsertAccountRm(t, { accountId, company: `TEST Mercadeo ${label} ${RUN}, S.A.`, whatsapp: wa, contacts: [{ name: "Ana Prueba", phone: wa }], status: "activo" }));
  return accountId;
}

async function seedLead(wa: string): Promise<string> {
  const leadId = uuidv7();
  leads.push(leadId);
  await inTx((t) => notify.upsertLeadRm(t, { leadId, name: `TEST Lead ${RUN}`, phone: wa, stage: "nuevo" }));
  return leadId;
}

beforeAll(async () => {
  const baseEnv = loadEnv();
  const { AppModule } = await import("../src/app.module.js");
  app = await bootstrapService({ module: AppModule, env: baseEnv, openapi: { title: "test", description: "" }, listen: false });
  db = app.get<Database<typeof schema>>(DB);
  notify = app.get(NotifyService);
  marketing = app.get(MarketingNotifier);
});

afterAll(async () => {
  if (db) {
    const addrs = [...phones, ...emails];
    const mine = or(
      ...(dedupeKeys.length > 0 ? [inArray(schema.messages.dedupeKey, dedupeKeys)] : []),
      ...(addrs.length > 0 ? [inArray(schema.messages.toAddr, addrs), inArray(schema.messages.fromAddr, addrs)] : []),
    );
    if (mine) await db.delete(schema.messages).where(mine);
    if (addrs.length > 0) {
      await db.delete(schema.conversations).where(inArray(schema.conversations.waId, addrs));
      await db.delete(schema.marketingSuppressions).where(inArray(schema.marketingSuppressions.address, addrs));
    }
    if (accounts.length > 0) await db.delete(schema.accountRm).where(inArray(schema.accountRm.accountId, accounts));
    if (leads.length > 0) await db.delete(schema.leadRm).where(inArray(schema.leadRm.leadId, leads));
    await db.delete(schema.webhookInbox).where(and(eq(schema.webhookInbox.source, "whatsapp"), like(schema.webhookInbox.externalId, `TEST-wamid-mkt-${RUN}-%`)));
    await db.update(outbox).set({ publishedAt: new Date() }).where(and(isNull(outbox.publishedAt), gte(outbox.occurredAt, testStart)));
  }
  await app?.close();
});

describe("mercadeo messages and suppressions (CONTRACT §6, §7.3, §12.2)", () => {
  it("M0 subscribes both mercadeo subjects and writes the mercadeo cutover; /status adds suppressions, accountantEmail, marketingReplyTo", async () => {
    const subjects = [...app.get(EventBus).subjects].filter((s) => s.startsWith("mercadeo."));
    expect(subjects.sort()).toEqual(["mercadeo.consentimiento.cambiado.v1", "mercadeo.mensaje.solicitado.v1"]);
    const [row] = await db.select().from(schema.settings).where(eq(schema.settings.key, MERCADEO_EVENTS_SINCE));
    expect(typeof row?.value).toBe("string");
    const status = (await request(app.getHttpServer()).get("/api/v1/status").expect(200)).body as Record<string, unknown>;
    expect(status).toMatchObject({ whatsappMode: "simulated", emailMode: "simulated", accountantEmail: true, marketingReplyTo: true });
    expect(typeof status["suppressions"]).toBe("number");
    expect(JSON.stringify(status)).not.toContain("@");
  });

  it("M1 mensaje.solicitado (WhatsApp) → one mercadeo_mensaje row with the text as sent, correlation { leadId, sendId }; a replay adds nothing", async () => {
    const wa = testPhone();
    const leadId = uuidv7();
    const p = solicitado({ channel: "whatsapp", to: wa, correlation: { leadId }, sequenceCode: "seguimiento_lead_nuevo" });
    await inTx((t) => marketing.onMessageRequested(t, p, meta()));
    await inTx((t) => marketing.onMessageRequested(t, p, meta()));
    const rows = await rowsByKey(`mercadeo:${p.sendId}:whatsapp`);
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({ channel: "whatsapp", toAddr: wa, templateCode: "mercadeo_mensaje", status: "queued", body: p.body, correlation: { leadId, sendId: p.sendId } });
    expect(rows[0]?.variables).toMatchObject({ body: p.body, purpose: "seguimiento", sequenceCode: "seguimiento_lead_nuevo" });

    await notify.tick(rows.map((r) => r.id));
    const [sent] = await rowsByKey(`mercadeo:${p.sendId}:whatsapp`);
    expect(sent?.status).toBe("sent");
    const ev = await outboxBySendId("notificaciones.mensaje.enviado.v1", p.sendId);
    expect(ev).toHaveLength(1);
    expect(payloadOf<{ templateCode: string; correlation: Record<string, string> }>(ev[0])).toMatchObject({ templateCode: "mercadeo_mensaje", correlation: { leadId, sendId: p.sendId } });
  });

  it("M2 an e-mail keeps subject, the preferences link and the headers List-Unsubscribe, List-Unsubscribe-Post and Reply-To (default NOTIF_INTERNAL_EMAIL)", async () => {
    const to = testEmail("Correo");
    const token = "b".repeat(48);
    const campaignId = uuidv7();
    const p = solicitado({
      channel: "email",
      to: to.toUpperCase(),
      purpose: "promocional",
      subject: "Novedades de Vijor Networks",
      unsubscribeUrl: `${PORTAL}/preferencias/${token}`,
      campaignId,
      correlation: { accountId: uuidv7() },
    });
    await inTx((t) => marketing.onMessageRequested(t, p, meta()));
    const [row] = await rowsByKey(`mercadeo:${p.sendId}:email`);
    expect(row).toMatchObject({ toAddr: to, subject: "Novedades de Vijor Networks", body: p.body, status: "queued" });
    expect(row?.variables).toMatchObject({
      purpose: "promocional",
      campaignId,
      unsubscribeUrl: `${PORTAL}/preferencias/${token}`,
      headers: { "List-Unsubscribe": `<${PORTAL}/api/preferencias/${token}>`, "List-Unsubscribe-Post": "List-Unsubscribe=One-Click", "Reply-To": INTERNAL_EMAIL },
    });
    // without a subject an e-mail still has one
    const q = solicitado({ channel: "email", to });
    await inTx((t) => marketing.onMessageRequested(t, q, meta()));
    const [noSubject] = await rowsByKey(`mercadeo:${q.sendId}:email`);
    expect(noSubject?.subject).toBe("Vijor Networks");
    expect((noSubject?.variables as Record<string, unknown>)["headers"]).toEqual({ "Reply-To": INTERNAL_EMAIL });
  });

  it("M2b channel-specific fields: a WhatsApp message drops subject and unsubscribeUrl; an e-mail drops waTemplate", async () => {
    const wa = testPhone();
    const p = solicitado({
      channel: "whatsapp",
      to: wa,
      subject: "No va",
      unsubscribeUrl: `${PORTAL}/preferencias/${"c".repeat(48)}`,
      waTemplate: { name: "vijor_seguimiento_1", language: "es", params: ["Ana"] },
    });
    await inTx((t) => marketing.onMessageRequested(t, p, meta()));
    const [w] = await rowsByKey(`mercadeo:${p.sendId}:whatsapp`);
    const wv = (w?.variables ?? {}) as Record<string, unknown>;
    expect(wv["subject"]).toBeUndefined();
    expect(wv["unsubscribeUrl"]).toBeUndefined();
    expect(wv["headers"]).toBeUndefined();
    expect(wv["waTemplate"]).toEqual({ name: "vijor_seguimiento_1", language: "es", params: ["Ana"] });

    const to = testEmail("Canal");
    const q = solicitado({ channel: "email", to, subject: "Hola", waTemplate: { name: "vijor_x", language: "es", params: [] } });
    await inTx((t) => marketing.onMessageRequested(t, q, meta()));
    const [e] = await rowsByKey(`mercadeo:${q.sendId}:email`);
    expect(e?.subject).toBe("Hola");
    expect(((e?.variables ?? {}) as Record<string, unknown>)["waTemplate"]).toBeUndefined();
  });

  it("M3 a suppressed address → row failed baja + mensaje.fallido with sendId at once; a transactional message to it is still queued and sent", async () => {
    const to = testEmail("Baja");
    await inTx((t) => marketing.onConsentChanged(t, consent("email", to, "baja", new Date(), "enlace_correo"), meta()));
    expect(await suppression("email", to)).toMatchObject({ source: "enlace_correo" });
    const p = solicitado({ channel: "email", to, purpose: "promocional", subject: "Promo" });
    await inTx((t) => marketing.onMessageRequested(t, p, meta()));
    await inTx((t) => marketing.onMessageRequested(t, p, meta()));
    const [row] = await rowsByKey(`mercadeo:${p.sendId}:email`);
    expect(row).toMatchObject({ status: "failed", error: SUPPRESSED, correlation: { sendId: p.sendId } });
    const failed = await outboxBySendId("notificaciones.mensaje.fallido.v1", p.sendId);
    expect(failed).toHaveLength(1);
    expect(payloadOf<{ error: string }>(failed[0])?.error).toBe("baja");

    // D18: invoices, tickets, reports… are never suppressed
    const key = `TEST-factura-${uuidv7()}`;
    const id = await inTx((t) => notify.queue(t, { channel: "email", to, templateCode: "factura_emitida", variables: { company: "TEST", number: "FAC-2001-000001", total: "10.70", link: "http://x", periodText: "", chargeText: "", testNote: "" }, dedupeKey: key }));
    const [tx1] = await rowsByKey(key);
    expect(tx1?.status).toBe("queued");
    await notify.tick([id]);
    const [tx2] = await rowsByKey(key);
    expect(tx2?.status).toBe("sent");
  });

  it("M4 the dispatcher re-checks the suppression: an opt-out after queueing fails the message (baja) with no retry", async () => {
    const wa = testPhone();
    const p = solicitado({ channel: "whatsapp", to: wa });
    await inTx((t) => marketing.onMessageRequested(t, p, meta()));
    const [queued] = await rowsByKey(`mercadeo:${p.sendId}:whatsapp`);
    expect(queued?.status).toBe("queued");
    await inTx((t) => marketing.onConsentChanged(t, consent("whatsapp", wa, "baja", new Date()), meta()));
    await notify.tick([queued?.id ?? ""]);
    const [after] = await rowsByKey(`mercadeo:${p.sendId}:whatsapp`);
    expect(after).toMatchObject({ status: "failed", error: "baja", attempts: 1 });
    expect(await outboxBySendId("notificaciones.mensaje.fallido.v1", p.sendId)).toHaveLength(1);
    expect(await outboxBySendId("notificaciones.mensaje.enviado.v1", p.sendId)).toHaveLength(0);
  });

  it("M5 consent: aceptado removes the suppression only when not older than its last event; an older baja never overwrites a newer one", async () => {
    const to = testEmail("Consent");
    const t0 = new Date(Date.now() - 60_000);
    const t1 = new Date(Date.now() - 30_000);
    const t2 = new Date();
    await inTx((t) => marketing.onConsentChanged(t, consent("email", to, "baja", t1, "staff"), meta()));
    // an older opt-in (replayed out of order) keeps the opt-out
    await inTx((t) => marketing.onConsentChanged(t, consent("email", to, "aceptado", t0), meta()));
    expect(await suppression("email", to)).toBeDefined();
    // an older baja does not move last_event_at back
    await inTx((t) => marketing.onConsentChanged(t, consent("email", to, "baja", t0, "enlace_correo"), meta()));
    expect((await suppression("email", to))?.lastEventAt.toISOString()).toBe(t1.toISOString());
    expect((await suppression("email", to))?.source).toBe("staff");
    // a newer opt-in removes it
    await inTx((t) => marketing.onConsentChanged(t, consent("email", to, "aceptado", t2), meta()));
    expect(await suppression("email", to)).toBeUndefined();
    // and the address receives mercadeo messages again
    const p = solicitado({ channel: "email", to, purpose: "promocional", subject: "Promo" });
    await inTx((t) => marketing.onMessageRequested(t, p, meta()));
    expect((await rowsByKey(`mercadeo:${p.sendId}:email`))[0]?.status).toBe("queued");
  });

  it("M6 cutover: a pre-cutover mensaje.solicitado sends nothing; consentimiento.cambiado always applies", async () => {
    const wa = testPhone();
    const p = solicitado({ channel: "whatsapp", to: wa });
    await inTx((t) => marketing.onMessageRequested(t, p, meta("2020-01-01T00:00:00.000Z")));
    expect(await rowsByKey(`mercadeo:${p.sendId}:whatsapp`)).toHaveLength(0);
    await inTx((t) => marketing.onConsentChanged(t, consent("whatsapp", wa, "baja", new Date("2020-01-01T00:00:00.000Z")), meta("2020-01-01T00:00:00.000Z")));
    expect(await suppression("whatsapp", wa)).toBeDefined();
  });
});

describe("WhatsApp BAJA / STOP keyword (CONTRACT D24, B1, §17.2)", () => {
  let n = 0;
  const msgId = () => `TEST-wamid-mkt-${RUN}-${++n}`;

  it("K1 an unknown number: suppression + preferencia.cambiada {forwardedToSupport false} + baja_confirmada; no whatsapp.recibido; a redelivery adds nothing", async () => {
    const wa = testPhone();
    const messageId = msgId();
    const m = { messageId, from: wa, text: "BAJA", timestamp: new Date() };
    expect(await inTx((t) => notify.inbound(t, m))).toEqual({ duplicate: false });
    expect(await inTx((t) => notify.inbound(t, m))).toEqual({ duplicate: true });
    expect(await suppression("whatsapp", wa)).toMatchObject({ source: "whatsapp_palabra" });
    const pref = await outboxRows(PreferenciaCambiada.subject, "messageId", messageId);
    expect(pref).toHaveLength(1);
    expect(payloadOf(pref[0])).toEqual({ messageId, channel: "whatsapp", address: wa, keyword: "baja", optOut: true, forwardedToSupport: false, receivedAt: m.timestamp.toISOString() });
    expect(await outboxRows(WhatsappRecibido.subject, "messageId", messageId)).toHaveLength(0);
    const [conf] = await rowsByKey(`baja_confirmada:${messageId}`);
    expect(conf).toMatchObject({ channel: "whatsapp", toAddr: wa, templateCode: "baja_confirmada", status: "queued" });
    expect(conf?.body).toBe(
      "Listo, ya no te enviaremos mensajes promocionales ni de seguimiento a este número. Si eres cliente, seguirás recibiendo los avisos de tus servicios. Si necesitas algo, escríbenos por aquí.",
    );
    // a later mercadeo message to that number fails baja
    const p = solicitado({ channel: "whatsapp", to: wa });
    await inTx((t) => marketing.onMessageRequested(t, p, meta()));
    expect((await rowsByKey(`mercadeo:${p.sendId}:whatsapp`))[0]).toMatchObject({ status: "failed", error: "baja" });
  });

  it("K2 a lead's number (\"Stop 🙏\"): matchedLeadId, baja_confirmada correlated to the lead, no whatsapp.recibido", async () => {
    const wa = testPhone();
    const leadId = await seedLead(wa);
    const messageId = msgId();
    await inTx((t) => notify.inbound(t, { messageId, from: wa, text: "Stop 🙏", timestamp: new Date() }));
    const pref = payloadOf<{ keyword: string; forwardedToSupport: boolean; matchedLeadId?: string; matchedAccountId?: string }>((await outboxRows(PreferenciaCambiada.subject, "messageId", messageId))[0]);
    expect(pref).toMatchObject({ keyword: "stop", forwardedToSupport: false, matchedLeadId: leadId });
    expect(pref?.matchedAccountId).toBeUndefined();
    expect(await outboxRows(WhatsappRecibido.subject, "messageId", messageId)).toHaveLength(0);
    expect((await rowsByKey(`baja_confirmada:${messageId}`))[0]?.correlation).toEqual({ leadId });
  });

  it("K3 a customer account's number (\"Baja.\"): suppression + preferencia.cambiada {forwardedToSupport true} + whatsapp.recibido (mesa's ticket path); no baja_confirmada", async () => {
    const wa = testPhone();
    const accountId = await seedAccount("Cliente", wa);
    const messageId = msgId();
    await inTx((t) => notify.inbound(t, { messageId, from: wa, text: "Baja.", timestamp: new Date() }));
    expect(await suppression("whatsapp", wa)).toMatchObject({ source: "whatsapp_palabra" });
    const pref = payloadOf<Record<string, unknown>>((await outboxRows(PreferenciaCambiada.subject, "messageId", messageId))[0]);
    expect(pref).toMatchObject({ keyword: "baja", optOut: true, forwardedToSupport: true, matchedAccountId: accountId });
    const rec = await outboxRows(WhatsappRecibido.subject, "messageId", messageId);
    expect(rec).toHaveLength(1);
    expect(payloadOf(rec[0])).toMatchObject({ from: wa, text: "Baja.", matchedAccountId: accountId });
    expect(await rowsByKey(`baja_confirmada:${messageId}`)).toHaveLength(0);
  });

  it("K4 \"dar de baja a Juan\" is a normal message: whatsapp.recibido, no preferencia.cambiada, no suppression", async () => {
    const wa = testPhone();
    const messageId = msgId();
    await inTx((t) => notify.inbound(t, { messageId, from: wa, text: "dar de baja a Juan", timestamp: new Date() }));
    expect(await outboxRows(WhatsappRecibido.subject, "messageId", messageId)).toHaveLength(1);
    expect(await outboxRows(PreferenciaCambiada.subject, "messageId", messageId)).toHaveLength(0);
    expect(await suppression("whatsapp", wa)).toBeUndefined();
    expect(await rowsByKey(`baja_confirmada:${messageId}`)).toHaveLength(0);
  });
});

describe("real-mode dispatch rules with stubbed adapters (CONTRACT §6, D26)", () => {
  interface Call {
    kind: "text" | "template" | "email";
    to: string;
    args: unknown[];
  }
  const calls: Call[] = [];
  let real: NotifyService;

  beforeAll(() => {
    const env = app.get<NotificacionesEnv>(ENV);
    const realEnv: NotificacionesEnv = { ...env, WHATSAPP_MODE: "real", EMAIL_MODE: "real", NOTIF_MARKETING_REPLY_TO: "ventas@vijor.test" };
    const ok = (prefix: string): SendResult => ({ providerId: `${prefix}-${uuidv7()}`, simulated: false });
    const wa = {
      simulated: false,
      sendText: (to: string, body: string) => {
        calls.push({ kind: "text", to, args: [body] });
        return Promise.resolve(ok("stub-wa"));
      },
      sendTemplate: (to: string, name: string, language: string, params: string[]) => {
        calls.push({ kind: "template", to, args: [name, language, params] });
        return Promise.resolve(ok("stub-wat"));
      },
    } as unknown as WhatsappAdapter;
    const mail = {
      simulated: false,
      send: (to: string, subject: string, text: string, headers?: Record<string, string>) => {
        calls.push({ kind: "email", to, args: [subject, text, headers] });
        return Promise.resolve(ok("stub-mail"));
      },
    } as unknown as EmailAdapter;
    real = new NotifyService(db, app.get(OutboxWriter), app.get<Logger>(LOGGER), realEnv, wa, mail);
  });

  async function queued(p: PayloadOf<typeof MensajeSolicitado>) {
    await inTx((t) => marketing.onMessageRequested(t, p, meta()));
    const [row] = await rowsByKey(`mercadeo:${p.sendId}:${p.channel}`);
    expect(row?.status).toBe("queued");
    // Pablo's rule (2026-12-13): a mercadeo WhatsApp is a first contact; these rules apply once an admin authorized it
    if (row && p.channel === "whatsapp") await db.execute(sql`update messages set variables = coalesce(variables, '{}'::jsonb) || jsonb_build_object('waApprovedAt', now()::text) where id = ${row.id}`);
    return row?.id ?? "";
  }

  it("R1 a WhatsApp with a Meta template → sendTemplate(name, language, params in order)", async () => {
    const wa = testPhone();
    const p = solicitado({ channel: "whatsapp", to: wa, waTemplate: { name: "vijor_seguimiento_1", language: "es", params: ["Ana", "COT-2026-0001"] } });
    await real.tick([await queued(p)]);
    expect(calls.filter((c) => c.to === wa)).toEqual([{ kind: "template", to: wa, args: ["vijor_seguimiento_1", "es", ["Ana", "COT-2026-0001"]] }]);
    expect((await rowsByKey(`mercadeo:${p.sendId}:whatsapp`))[0]?.status).toBe("sent");
  });

  it("R2 no template and no customer message in the last 24 h → failed plantilla_meta_requerida, nothing sent, no retry", async () => {
    const wa = testPhone();
    const p = solicitado({ channel: "whatsapp", to: wa });
    const id = await queued(p);
    // an old inbound message (25 h ago) does not open the window
    await db.update(schema.conversations).set({ lastInAt: new Date(Date.now() - 25 * 60 * 60 * 1000) }).where(eq(schema.conversations.waId, wa));
    await real.tick([id]);
    expect(calls.filter((c) => c.to === wa)).toEqual([]);
    expect((await rowsByKey(`mercadeo:${p.sendId}:whatsapp`))[0]).toMatchObject({ status: "failed", error: WA_TEMPLATE_REQUIRED, attempts: 1 });
    expect(await outboxBySendId("notificaciones.mensaje.fallido.v1", p.sendId)).toHaveLength(1);
  });

  it("R3 no template but the person wrote within 24 h → free text (sendText)", async () => {
    const wa = testPhone();
    const p = solicitado({ channel: "whatsapp", to: wa });
    const id = await queued(p);
    await db.update(schema.conversations).set({ lastInAt: new Date(Date.now() - 60 * 60 * 1000) }).where(eq(schema.conversations.waId, wa));
    await real.tick([id]);
    expect(calls.filter((c) => c.to === wa)).toEqual([{ kind: "text", to: wa, args: [p.body] }]);
  });

  it("R4 a mercadeo e-mail goes out with List-Unsubscribe, List-Unsubscribe-Post and Reply-To = NOTIF_MARKETING_REPLY_TO; a transactional e-mail without them", async () => {
    const to = testEmail("Real");
    const token = "c".repeat(48);
    const p = solicitado({ channel: "email", to, purpose: "promocional", subject: "Promo", unsubscribeUrl: `${PORTAL}/preferencias/${token}` });
    await real.tick([await queued(p)]);
    const mine = calls.filter((c) => c.to === to);
    expect(mine).toHaveLength(1);
    expect(mine[0]?.args).toEqual([
      "Promo",
      p.body,
      { "List-Unsubscribe": `<${PORTAL}/api/preferencias/${token}>`, "List-Unsubscribe-Post": "List-Unsubscribe=One-Click", "Reply-To": "ventas@vijor.test" },
    ]);
    const key = `TEST-tx-${uuidv7()}`;
    const id = await inTx((t) => notify.queue(t, { channel: "email", to, templateCode: "firma_otp", variables: { code: "123456" }, dedupeKey: key }));
    dedupeKeys.push(key);
    await real.tick([id]);
    const tx = calls.filter((c) => c.to === to);
    expect(tx).toHaveLength(2);
    expect(tx[1]?.args[2]).toBeUndefined();
  });

  it("R5 a suppressed address is refused before any adapter call, also in real mode", async () => {
    const wa = testPhone();
    const p = solicitado({ channel: "whatsapp", to: wa, waTemplate: { name: "vijor_x", language: "es", params: [] } });
    const id = await queued(p);
    await inTx((t) => notify.suppress(t, { channel: "whatsapp", address: wa, source: "staff", at: new Date() }));
    await real.tick([id]);
    expect(calls.filter((c) => c.to === wa)).toEqual([]);
    expect((await rowsByKey(`mercadeo:${p.sendId}:whatsapp`))[0]).toMatchObject({ status: "failed", error: "baja" });
  });
});
