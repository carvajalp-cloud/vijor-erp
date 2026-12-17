import "reflect-metadata";
import type { INestApplication } from "@nestjs/common";
import { ContratoFirmado, ContratoPorVencer, CotizacionEnviada, VisitaExtraAnulada } from "@vijor/events";
import { DB, type Database, EventBus, StorageService, bootstrapService, loadEnv, outbox } from "@vijor/service-kit";
import { and, desc, eq, gte, inArray, isNull, like, or, sql } from "drizzle-orm";
import request from "supertest";
import { v7 as uuidv7 } from "uuid";
import { afterAll, beforeAll, describe, expect, it } from "vitest";

import { NotifyService } from "../src/application/notify.service.js";
import { TerminationNotifier, terminationHtml } from "../src/application/termination.notifier.js";
import { RETIRED_TEMPLATES, TEMPLATES } from "../src/domain/templates.js";
import { Consumers } from "../src/events/consumers.js";
import * as schema from "../src/infrastructure/db/index.js";

/** Simulated adapters: queue → dispatch → mensaje.enviado; OTP; welcome; inbound dev webhook → whatsapp.recibido; verification handshake. */
process.env["SERVICE_NAME"] ??= "notificaciones";
process.env["ENV_NAME"] = "test";
process.env["AUTH_DISABLED"] = "true";
process.env["WHATSAPP_MODE"] = "simulated";
process.env["EMAIL_MODE"] = "simulated";
process.env["WHATSAPP_VERIFY_TOKEN"] = "test-verify";
delete process.env["WHATSAPP_APP_SECRET"];
delete process.env["REDIS_URL"];
process.env["DATABASE_URL"] ??= "postgresql://notificaciones:notificaciones_dev_password@localhost:5432/vijor_notificaciones";
process.env["NATS_URL"] ??= "nats://localhost:4222";

let app: INestApplication;
let db: Database<typeof schema>;
let notify: NotifyService;
let consumers: Consumers;
const PHONE = "50769990001";
const testStart = new Date();

/** The dev database is shared with the running service, so never assume "the last outbox row is ours": filter by subject and payload. */
async function lastEvent(subject: string, match: (payload: Record<string, unknown>) => boolean) {
  const rows = await db.select().from(outbox).where(eq(outbox.subject, subject)).orderBy(desc(outbox.occurredAt)).limit(25);
  return rows.find((r) => match((r.envelope as { payload: Record<string, unknown> }).payload));
}

beforeAll(async () => {
  const env = loadEnv();
  const { AppModule } = await import("../src/app.module.js");
  app = await bootstrapService({ module: AppModule, env, openapi: { title: "test", description: "" }, listen: false });
  db = app.get<Database<typeof schema>>(DB);
  notify = app.get(NotifyService);
  consumers = app.get(Consumers);
});

afterAll(async () => {
  await db.delete(schema.messages).where(or(eq(schema.messages.toAddr, PHONE), eq(schema.messages.fromAddr, PHONE), like(schema.messages.toAddr, "%@test.local")));
  await db.delete(schema.conversations).where(or(eq(schema.conversations.waId, PHONE), like(schema.conversations.waId, "%@test.local")));
  await db.delete(schema.leadRm).where(eq(schema.leadRm.phone, `+${PHONE}`));
  await db.delete(schema.accountRm).where(like(schema.accountRm.company, "TEST %"));
  // C10: the events this run wrote never reach NATS when the (stopped) service starts again
  await db.update(outbox).set({ publishedAt: new Date() }).where(and(isNull(outbox.publishedAt), gte(outbox.occurredAt, testStart)));
  await app.close();
});

describe("outbound", () => {
  it("seeds the es-PA templates", async () => {
    const rows = await db.select().from(schema.templates);
    expect(rows.map((r) => r.code)).toEqual(expect.arrayContaining(["lead_recibido", "visita_confirmada", "firma_otp", "bienvenida_cliente", "bienvenida_portal"]));
  });

  it("queues a rendered WhatsApp message and dispatches it through the simulated adapter → mensaje.enviado", async () => {
    const leadId = uuidv7();
    const id = await notify.inTransaction((tx) => notify.queue(tx, { channel: "whatsapp", to: `+${PHONE}`, templateCode: "firma_otp", variables: { code: "123456" }, correlation: { leadId } }));
    const [queued] = await db.select().from(schema.messages).where(eq(schema.messages.id, id));
    expect(queued).toMatchObject({ status: "queued", toAddr: PHONE, body: expect.stringContaining("123456") });
    const sent = await notify.tick();
    expect(sent).toBeGreaterThanOrEqual(1);
    const [after] = await db.select().from(schema.messages).where(eq(schema.messages.id, id));
    expect(after).toMatchObject({ status: "sent" });
    expect(after!.providerId).toMatch(/^sim-wa-/);
    const ev = await lastEvent("notificaciones.mensaje.enviado.v1", (p) => p["messageId"] === id);
    expect(ev).toBeDefined();
    expect((ev!.envelope as { payload: { to: string; correlation: { leadId?: string } } }).payload).toMatchObject({ to: PHONE, correlation: { leadId } });
  });

  it("renders an email subject too", async () => {
    const id = await notify.inTransaction((tx) => notify.queue(tx, { channel: "email", to: "Ana@Test.local", templateCode: "bienvenida_portal", variables: { name: "Ana", email: "ana@test.local", password: "Temp1234abcd", portalUrl: "http://localhost:3102" } }));
    const [m] = await db.select().from(schema.messages).where(eq(schema.messages.id, id));
    expect(m).toMatchObject({ toAddr: "ana@test.local", subject: "Tu acceso al portal de Vijor Networks" });
    expect(m!.body).toContain("Temp1234abcd");
  });

  it("Pablo 17-12: a held message waits; welcomes are counted per other account", async () => {
    const acc = uuidv7();
    const id = await notify.inTransaction((tx) =>
      notify.queue(tx, { channel: "email", to: "freno@test.local", templateCode: "bienvenida_cliente", variables: { company: "Freno SA" }, correlation: { accountId: acc }, dedupeKey: "bienvenida_cliente:email:freno@test.local", hold: "tope_bienvenidas_24h" }),
    );
    const [m] = await db.select().from(schema.messages).where(eq(schema.messages.id, id));
    expect(m).toMatchObject({ status: "held", error: "tope_bienvenidas_24h" });
    const again = await notify.inTransaction((tx) => notify.queue(tx, { channel: "email", to: "freno@test.local", templateCode: "bienvenida_cliente", variables: { company: "Freno SA" }, correlation: { accountId: uuidv7() }, dedupeKey: "bienvenida_cliente:email:freno@test.local" }));
    expect(again).toBe(id);
    const since = new Date(Date.now() - 60_000);
    const other = await notify.inTransaction((tx) => notify.welcomedAccountsSince(tx, since, uuidv7()));
    const self = await notify.inTransaction((tx) => notify.welcomedAccountsSince(tx, since, acc));
    expect(other - self).toBe(1);
  });

  it("the ERP can read the log", async () => {
    const res = await request(app.getHttpServer()).get("/api/v1/messages?limit=5").expect(200);
    expect(res.body.length).toBeGreaterThan(0);
  });
});

describe("inbound WhatsApp", () => {
  it("answers Meta's verification handshake", async () => {
    const ok = await request(app.getHttpServer()).get("/api/v1/webhooks/whatsapp?hub.mode=subscribe&hub.verify_token=test-verify&hub.challenge=abc123").expect(200);
    expect(ok.text).toBe("abc123");
    await request(app.getHttpServer()).get("/api/v1/webhooks/whatsapp?hub.mode=subscribe&hub.verify_token=wrong&hub.challenge=abc123").expect(403);
  });

  it("matches a known lead by phone, stores the conversation and publishes whatsapp.recibido; duplicates are ignored", async () => {
    const leadId = uuidv7();
    await notify.inTransaction((tx) => notify.upsertLeadRm(tx, { leadId, name: "Ana Test", phone: `+${PHONE}`, stage: "nuevo" }));
    const res = await request(app.getHttpServer()).post("/api/v1/dev/whatsapp/inbound").send({ from: `+${PHONE}`, text: "Hola, ¿ya tienen mi cotización?", name: "Ana" }).expect(201);
    const ev = await lastEvent("notificaciones.whatsapp.recibido.v1", (p) => p["messageId"] === res.body.messageId);
    expect(ev).toBeDefined();
    expect((ev!.envelope as { payload: { matchedLeadId?: string; from: string } }).payload).toMatchObject({ matchedLeadId: leadId, from: PHONE });
    const conv = await db.query.conversations.findFirst({ where: eq(schema.conversations.waId, PHONE) });
    expect(conv?.leadId).toBe(leadId);
    // the real webhook path with the same Meta id is a no-op
    const dup = await request(app.getHttpServer())
      .post("/api/v1/webhooks/whatsapp")
      .send({ entry: [{ changes: [{ value: { messages: [{ id: res.body.messageId, from: PHONE, type: "text", timestamp: "1762466400", text: { body: "repetido" } }] } }] }] })
      .expect(200);
    expect(dup.body.received).toBe(0);
  });
});

// ── Amendment A1 (CONTRACT A1 §5.6, §6.2 N-A1-1…6) ───────────────────────────

describe("A1 consumers (CONTRACT A1 §5.6)", () => {
  const RUN = String(Date.now()).slice(-6);
  const meta = () => ({ correlationId: uuidv7(), causationId: uuidv7(), occurredAt: new Date().toISOString() });
  const byKey = (keys: string[]) => db.select().from(schema.messages).where(inArray(schema.messages.dedupeKey, keys));
  const byCorrelation = (field: string, value: string, templateCode: string) =>
    db.select().from(schema.messages).where(and(sql`${schema.messages.correlation}->>${field} = ${value}`, eq(schema.messages.templateCode, templateCode)));
  const money = (amount: string) => ({ amount, currency: "USD" as const });

  async function seedAccount(): Promise<string> {
    const accountId = uuidv7();
    await notify.inTransaction((tx) =>
      notify.upsertAccountRm(tx, { accountId, company: `TEST Cuenta A1 ${RUN}`, whatsapp: PHONE, billingEmail: `cuenta+${RUN}@test.local`, contacts: [{ name: "Ana Renov" }] }),
    );
    return accountId;
  }

  it("N-A1-1 CotizacionEnviada {kind visita_extra} → cotizacion_visita_extra on WhatsApp + e-mail with the deadline (never cotizacion_enviada)", async () => {
    const quoteId = uuidv7();
    const extraVisit = { accountId: uuidv7(), ticketId: uuidv7(), ticketNumber: "TK-2026-9201", visitId: uuidv7(), scheduledAt: "2026-11-13T15:00:00.000Z", visitsIncluded: 1 };
    const p = CotizacionEnviada.payload.parse({
      quoteId,
      number: `COT-TEST-${RUN}`,
      leadId: uuidv7(),
      contact: { name: "Ana Prueba", phone: `+${PHONE}`, email: `extra+${RUN}@test.local` },
      lines: [{ code: "visita_adicional", description: "Visita adicional en sitio — ticket TK-2026-9201", qty: 1, unitPrice: money("40.00"), lineTotal: money("40.00") }],
      subtotal: money("40.00"),
      discount: money("0.00"),
      itbms: money("2.80"),
      total: money("42.80"),
      monthlyTotal: money("0.00"),
      validUntil: "2026-11-13T13:00:00.000Z",
      pdfKey: "quotes/x.pdf",
      link: { url: `http://localhost:3100/cotizacion/${quoteId}?token=t` },
      kind: "visita_extra",
      extraVisit,
    });
    await notify.inTransaction((tx) => consumers.onQuoteSent(tx, p, meta()));
    await notify.inTransaction((tx) => consumers.onQuoteSent(tx, p, meta()));
    const rows = await byKey([`cotizacion_visita_extra:${quoteId}:whatsapp`, `cotizacion_visita_extra:${quoteId}:email`]);
    expect(rows).toHaveLength(2);
    for (const r of rows) {
      expect(r.templateCode).toBe("cotizacion_visita_extra");
      expect(r.correlation).toMatchObject({ quoteId, accountId: extraVisit.accountId, ticketId: extraVisit.ticketId, visitId: extraVisit.visitId });
      expect(r.body.replace(/[^\S\n]/g, " ")).toContain("si la aceptas antes del viernes, 13 de noviembre a las 8:00 a. m.");
      expect(r.body).toContain("$40.00 más ITBMS (total $42.80)");
    }
    expect(rows.find((r) => r.channel === "email")?.subject).toBe(`Visita adicional para tu ticket TK-2026-9201: cotización COT-TEST-${RUN}`);
    expect(await byCorrelation("quoteId", quoteId, "cotizacion_enviada")).toHaveLength(0);
  });

  it("N-A1-2 ContratoFirmado with link → contrato_firmado WhatsApp + e-mail with the link and the signed hash; without link → nothing", async () => {
    const contractId = uuidv7();
    const signed = (id: string, withLink: boolean) =>
      ContratoFirmado.payload.parse({
        contractId: id,
        number: `CON-TEST-${RUN}`,
        leadId: uuidv7(),
        quoteId: uuidv7(),
        account: {
          company: `TEST Firma ${RUN}`,
          ruc: "155-1-2020",
          dv: "11",
          legalRepresentative: "Ana Pérez",
          billingEmail: `firma+${RUN}@test.local`,
          whatsapp: `+${PHONE}`,
          contacts: [{ name: "Ana Pérez", portalAccess: false }],
          sites: [{ name: "Sede principal", address: "Calle 50", onsiteCoverage: true }],
        },
        planCode: "negocio",
        planName: "Negocio",
        users: 15,
        visitsIncluded: 1,
        monthlyTotal: money("401.25"),
        termMonths: 12,
        startAt: new Date().toISOString(),
        pdfKey: "contracts/x.pdf",
        ndaKey: "contracts/x-anexo.pdf",
        signature: { method: "otp_whatsapp", signerName: "Ana Pérez", at: "2026-11-12T15:30:00.000Z", pdfSha256: "a".repeat(64), signedPdfSha256: "c".repeat(64) },
        ...(withLink ? { link: { url: `http://localhost:3100/firma/${id}?token=t` } } : {}),
      });
    await notify.inTransaction((tx) => consumers.onContractSigned(tx, signed(contractId, true), meta()));
    await notify.inTransaction((tx) => consumers.onContractSigned(tx, signed(contractId, true), meta()));
    const rows = await byKey([`contrato_firmado:${contractId}:whatsapp`, `contrato_firmado:${contractId}:email`]);
    expect(rows.map((r) => `${r.channel}:${r.toAddr}`).sort()).toEqual([`email:firma+${RUN}@test.local`, `whatsapp:${PHONE}`]);
    for (const r of rows) {
      expect(r.body).toContain(`http://localhost:3100/firma/${contractId}?token=t`);
      expect(r.body).toContain("c".repeat(64));
      expect(r.body).not.toContain("a".repeat(64));
      expect(r.correlation).toMatchObject({ contractId });
    }
    expect(rows.find((r) => r.channel === "email")?.subject).toBe(`Tu contrato CON-TEST-${RUN} firmado`);
    const noLink = uuidv7();
    await notify.inTransaction((tx) => consumers.onContractSigned(tx, signed(noLink, false), meta()));
    expect(await byCorrelation("contractId", noLink, "contrato_firmado")).toHaveLength(0);
  });

  it("N-A1-3 two ContratoPorVencer with the same number (soporte + internet) → one notice per channel; autoRenew false → none", async () => {
    const accountId = await seedAccount();
    const endAt = "2027-01-10T05:00:00.000Z";
    const number = `CON-TEST-R${RUN}`;
    const expiring = (over: Record<string, unknown>) => ContratoPorVencer.payload.parse({ accountId, contractId: uuidv7(), endAt, daysLeft: 60, number, kind: "soporte", termMonths: 12, autoRenew: true, ...over });
    await notify.inTransaction((tx) => consumers.onContractExpiring(tx, expiring({}), meta()));
    await notify.inTransaction((tx) => consumers.onContractExpiring(tx, expiring({ kind: "internet" }), meta()));
    const rows = await byKey([`contrato_por_vencer:${number}:${endAt}:whatsapp`, `contrato_por_vencer:${number}:${endAt}:email`]);
    expect(rows).toHaveLength(2);
    expect(await byCorrelation("accountId", accountId, "contrato_por_vencer")).toHaveLength(2);
    const wa = rows.find((r) => r.channel === "whatsapp");
    expect(wa?.body).toBe(
      `Hola, Ana Renov: tu contrato ${number} con Vijor Networks vence el 10 de enero de 2027 y se renueva automáticamente por 12 meses más, con las mismas condiciones y precios. Si no quieres renovarlo, respóndenos por aquí antes de esa fecha: no tiene ningún cargo.`,
    );
    expect(rows.find((r) => r.channel === "email")?.toAddr).toBe(`cuenta+${RUN}@test.local`);
    const other = `CON-TEST-N${RUN}`;
    await notify.inTransaction((tx) => consumers.onContractExpiring(tx, expiring({ number: other, autoRenew: false }), meta()));
    expect(await byKey([`contrato_por_vencer:${other}:${endAt}:whatsapp`, `contrato_por_vencer:${other}:${endAt}:email`])).toHaveLength(0);
  });

  it("N-A1-4 seed upgrade: a v1 row nobody edited gets the v2 body; a row edited by a person stays untouched; contrato_para_firma reaches v2", async () => {
    const tpl = (code: string, channel: "whatsapp" | "email") => db.query.templates.findFirst({ where: and(eq(schema.templates.code, code), eq(schema.templates.channel, channel)) });
    const def = (code: string, channel: "whatsapp" | "email") => TEMPLATES.find((t) => t.code === code && t.channel === channel)!;
    const setRow = (code: string, channel: "whatsapp" | "email", values: Partial<typeof schema.templates.$inferInsert>) =>
      db.update(schema.templates).set(values).where(and(eq(schema.templates.code, code), eq(schema.templates.channel, channel)));
    try {
      await setRow("bienvenida_cliente", "whatsapp", { version: 1, updatedBy: "system", body: "TEST texto v1" });
      await setRow("bienvenida_cliente", "email", { version: 1, updatedBy: "ana", body: "TEST editado por Ana" });
      await setRow("contrato_para_firma", "whatsapp", { version: 1, updatedBy: "system", body: "TEST v1" });
      await setRow("contrato_para_firma", "email", { version: 1, updatedBy: "system", body: "TEST v1" });
      await notify.ensureTemplates();
      // 2026-11-10: the WhatsApp rows are at version 3 (Meta template name seeded on an unedited row); the e-mail rows stay at 2
      expect(await tpl("bienvenida_cliente", "whatsapp")).toMatchObject({ version: 5, body: def("bienvenida_cliente", "whatsapp").body, waTemplateName: "vijor_bienvenida_cliente_2" });
      expect(await tpl("bienvenida_cliente", "email")).toMatchObject({ version: 1, updatedBy: "ana", body: "TEST editado por Ana" });
      expect(await tpl("contrato_para_firma", "whatsapp")).toMatchObject({ version: 3, body: def("contrato_para_firma", "whatsapp").body, waTemplateName: "vijor_contrato_para_firma" });
      expect(await tpl("contrato_para_firma", "email")).toMatchObject({ version: 2, body: def("contrato_para_firma", "email").body, waTemplateName: null });
      expect(await tpl("firma_otp", "whatsapp")).toMatchObject({ version: 2, waTemplateName: "vijor_firma_otp" });
      // a second boot changes nothing
      await notify.ensureTemplates();
      expect(await tpl("bienvenida_cliente", "email")).toMatchObject({ version: 1, body: "TEST editado por Ana" });
      // the A1 codes are seeded (the carrier credit request and its customer notice were retired in Phase 8)
      const codes = (await db.select({ code: schema.templates.code }).from(schema.templates)).map((r) => r.code);
      expect(codes).toEqual(expect.arrayContaining(["cotizacion_visita_extra", "contrato_firmado", "contrato_por_vencer", "incidente_seguridad_aviso"]));
    } finally {
      const w = def("bienvenida_cliente", "email");
      await setRow("bienvenida_cliente", "email", { version: w.version ?? 1, updatedBy: "system", body: w.body, subject: w.subject ?? null });
    }
  });

  it("N-P8-1 seed retirement (CONTRACT §8): the 9 link-monitor rows become inactive at the bumped version, an edited row too; body, subject, wa_template_name and sent messages stay; a second boot changes nothing; the reporte_mensual e-mail reaches v2 and the WhatsApp row stays v1", async () => {
    const tpl = (code: string, channel: "whatsapp" | "email") => db.query.templates.findFirst({ where: and(eq(schema.templates.code, code), eq(schema.templates.channel, channel)) });
    const def = (code: string, channel: "whatsapp" | "email") => TEMPLATES.find((t) => t.code === code && t.channel === channel)!;
    const codes = [...new Set([...RETIRED_TEMPLATES.map((r) => r.code), "reporte_mensual"])];
    const snapshot = await db.select().from(schema.templates).where(inArray(schema.templates.code, codes));
    const sentId = uuidv7();
    try {
      // the pre-Phase-8 state: every retired row active at its last shipped version, Meta name on the WhatsApp ones
      for (const r of RETIRED_TEMPLATES) {
        const values = {
          active: true,
          version: r.version - 1,
          subject: r.channel === "email" ? `TEST asunto ${r.code}` : null,
          body: `TEST ${r.code} v${r.version - 1}`,
          waTemplateName: r.channel === "whatsapp" && r.code.startsWith("enlace_") ? `vijor_${r.code}` : null,
          updatedBy: "system",
        };
        await db
          .insert(schema.templates)
          .values({ code: r.code, channel: r.channel, createdBy: "system", ...values })
          .onConflictDoUpdate({ target: [schema.templates.tenantId, schema.templates.code, schema.templates.channel], set: values });
      }
      // a person edited one of them in the ERP: it is retired anyway (a link notice must stop)
      await db.update(schema.templates).set({ body: "TEST editado por Ana", updatedBy: "ana" }).where(and(eq(schema.templates.code, "enlace_caido"), eq(schema.templates.channel, "whatsapp")));
      const old = def("reporte_mensual", "email");
      await db
        .update(schema.templates)
        .set({ version: 1, updatedBy: "system", body: "TEST reporte v1 con respaldos {{backupText}}" })
        .where(and(eq(schema.templates.code, "reporte_mensual"), eq(schema.templates.channel, "email")));
      // a message sent with a retired code before Phase 8
      await db.insert(schema.messages).values({ id: sentId, direction: "out", channel: "whatsapp", toAddr: PHONE, templateCode: "enlace_caido", body: "TEST enlace caído enviado", status: "sent", dedupeKey: `TEST-p8-sent:${sentId}` });

      await notify.ensureTemplates();
      for (const r of RETIRED_TEMPLATES) {
        const row = await tpl(r.code, r.channel);
        expect(row, `${r.code}/${r.channel}`).toMatchObject({
          active: false,
          version: r.version,
          updatedBy: "system",
          subject: r.channel === "email" ? `TEST asunto ${r.code}` : null,
          waTemplateName: r.channel === "whatsapp" && r.code.startsWith("enlace_") ? `vijor_${r.code}` : null,
        });
        if (!(r.code === "enlace_caido" && r.channel === "whatsapp")) expect(row?.body, `${r.code}/${r.channel}`).toBe(`TEST ${r.code} v${r.version - 1}`);
      }
      expect(await tpl("enlace_caido", "whatsapp")).toMatchObject({ active: false, version: 2, body: "TEST editado por Ana", waTemplateName: "vijor_enlace_caido" });
      const [sent] = await db.select().from(schema.messages).where(eq(schema.messages.id, sentId));
      expect(sent).toMatchObject({ status: "sent", templateCode: "enlace_caido", body: "TEST enlace caído enviado", toAddr: PHONE });
      // the commercial report: e-mail v2, WhatsApp untouched at v1 with its Meta-approved name
      expect(await tpl("reporte_mensual", "email")).toMatchObject({ version: 2, active: true, body: old.body, subject: old.subject });
      const wa = def("reporte_mensual", "whatsapp");
      expect(await tpl("reporte_mensual", "whatsapp")).toMatchObject({ version: 1, waTemplateName: "vijor_reporte_mensual", body: wa.body });

      // a second boot changes nothing
      const before = await tpl("monitoreo_sin_control", "email");
      expect(await notify.retireTemplates()).toBe(0);
      await notify.ensureTemplates();
      expect(await tpl("monitoreo_sin_control", "email")).toMatchObject({ active: false, version: 2, updatedAt: before?.updatedAt });
      // a retired code can no longer be queued (inactive row, no code fallback)
      await expect(
        notify.inTransaction((tx) => notify.queue(tx, { channel: "email", to: "noc@test.local", templateCode: "reclamo_operador", variables: {}, correlation: {} })),
      ).rejects.toThrow("template reclamo_operador/email not found");
    } finally {
      await db.delete(schema.messages).where(eq(schema.messages.id, sentId));
      // back to the rows as the boot left them (or none, on a database that never had them)
      const kept = new Set(snapshot.map((r) => `${r.code}/${r.channel}`));
      for (const r of RETIRED_TEMPLATES) {
        if (!kept.has(`${r.code}/${r.channel}`)) await db.delete(schema.templates).where(and(eq(schema.templates.code, r.code), eq(schema.templates.channel, r.channel)));
      }
      for (const r of snapshot) {
        await db
          .update(schema.templates)
          .set({ active: r.active, version: r.version, subject: r.subject, body: r.body, waTemplateName: r.waTemplateName, updatedBy: r.updatedBy, updatedAt: r.updatedAt })
          .where(eq(schema.templates.id, r.id));
      }
    }
  });

  it("N-A1-5 VisitaExtraAnulada {reason sin_aceptar} → visita_extra_no_aceptada WhatsApp + e-mail; {reason cancelada} → nothing", async () => {
    const accountId = await seedAccount();
    const voided = (reason: "sin_aceptar" | "cancelada") =>
      VisitaExtraAnulada.payload.parse({ visitId: uuidv7(), ticketId: uuidv7(), ticketNumber: "TK-2026-9202", accountId, scheduledAt: "2026-11-13T15:00:00.000Z", reason, at: new Date().toISOString() });
    const late = voided("sin_aceptar");
    await notify.inTransaction((tx) => consumers.onExtraVisitVoided(tx, late, meta()));
    await notify.inTransaction((tx) => consumers.onExtraVisitVoided(tx, late, meta()));
    const rows = await byKey([`visita_extra_no_aceptada:${late.visitId}:whatsapp`, `visita_extra_no_aceptada:${late.visitId}:email`]);
    expect(rows).toHaveLength(2);
    for (const r of rows) {
      expect(r.correlation).toEqual({ accountId, visitId: late.visitId, ticketId: late.ticketId });
      expect(r.body).toContain("no haremos la visita adicional de tu ticket TK-2026-9202");
    }
    expect(rows.find((r) => r.channel === "email")?.subject).toBe("No haremos la visita adicional de tu ticket TK-2026-9202");
    const cancelled = voided("cancelada");
    await notify.inTransaction((tx) => consumers.onExtraVisitVoided(tx, cancelled, meta()));
    expect(await byCorrelation("visitId", cancelled.visitId, "visita_extra_no_aceptada")).toHaveLength(0);
  });

  it("N-A1-6 the EventBus subscribes the four A1 subjects", () => {
    expect([...app.get(EventBus).subjects]).toEqual(
      expect.arrayContaining(["ventas.contrato.firmado.v1", "clientes.contrato.por_vencer.v1", "mesa.incidente_seguridad.aviso.v1", "mesa.visita_extra.anulada.v1"]),
    );
  });
});

describe("Plan B: termination notice", () => {
  it("renders the notice and e-mails it once per contract; product contracts get none", async () => {
    const html = terminationHtml({ number: "CT-1", company: "Acme <SA>", service: "Soporte de TI", cancelledAt: new Date(), effectiveAt: new Date(), reason: "Fin del plazo sin renovación", issuedAt: new Date() });
    expect(html).toContain("Constancia de terminación de servicio");
    expect(html).toContain("Acme &lt;SA&gt;");
    const storage = app.get(StorageService);
    const puts: string[] = [];
    (storage as unknown as { put: (b: string, k: string) => Promise<void> }).put = (_b: string, k: string) => {
      puts.push(k);
      return Promise.resolve();
    };
    const term = app.get(TerminationNotifier);
    const accountId = uuidv7();
    const contractId = uuidv7();
    await notify.inTransaction((tx) => notify.upsertAccountRm(tx, { accountId, company: "Terminada SA", whatsapp: "+50760000001", billingEmail: "fin@terminada.test", contacts: [{ name: "Luz", role: "admin", phone: null, email: "luz@terminada.test" }] }));
    const base = { accountId, contractId, cancelledAt: new Date().toISOString(), effectiveAt: new Date().toISOString(), withinGuarantee: false, number: "CS-2026-0099", exit: "no_renovacion" as const };
    const id = await notify.inTransaction((tx) => term.onCancelled(tx, { ...base, kind: "soporte" }));
    expect(id).toBeTruthy();
    const [m] = await db.select().from(schema.messages).where(eq(schema.messages.id, id!));
    expect(m).toMatchObject({ toAddr: "fin@terminada.test", templateCode: "constancia_terminacion" });
    expect(m!.subject).toContain("CS-2026-0099");
    expect(puts).toEqual([`constancias/${contractId}/constancia-terminacion-CS-2026-0099.pdf`]);
    expect(await notify.inTransaction((tx) => term.onCancelled(tx, { ...base, kind: "soporte" }))).toBeUndefined();
    expect(await notify.inTransaction((tx) => term.onCancelled(tx, { ...base, contractId: uuidv7(), kind: "productos" }))).toBeUndefined();
  });
});
