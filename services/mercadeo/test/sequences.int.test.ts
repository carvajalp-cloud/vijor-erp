import { and, eq } from "drizzle-orm";
import request from "supertest";
import { v7 as uuidv7 } from "uuid";
import { afterAll, beforeAll, describe, expect, it } from "vitest";

import * as schema from "../src/infrastructure/db/index.js";

import {
  type Booted,
  activateSeeded,
  as,
  boot,
  cleanup,
  contactPointsOf,
  createLead,
  enrollmentsOf,
  landline,
  mail,
  meta,
  mobile,
  outboxPayloads,
  sendsOfLead,
  sequenceByCode,
  windowAt,
} from "./support.js";

let b: Booted;
let restore: (() => Promise<void>) | undefined;
const leadIds: string[] = [];

beforeAll(async () => {
  b = await boot();
  restore = await activateSeeded(b.db);
});

afterAll(async () => {
  try {
    if (restore) await restore();
  } finally {
    if (b) {
      await cleanup(b.db, { leadIds }, b.since);
      await b.app.close();
    }
  }
});

async function lead(o: Parameters<typeof createLead>[1] = {}) {
  const l = await createLead(b, o);
  leadIds.push(l.leadId);
  return l;
}

const forSend = (sendId: string) => (p: Record<string, unknown>) => p["sendId"] === sendId;

describe("mercadeo sequences (§17.2, F5)", () => {
  it("a web lead is enrolled; step 1 goes by WhatsApp with the footer; the outcome maps by sendId; no double send", async () => {
    const phone = mobile();
    const { leadId, at } = await lead({ phone, email: mail("seq"), name: "TEST Ana Pérez" });
    const [enr] = await enrollmentsOf(b.db, leadId);
    expect(enr).toMatchObject({ status: "activa", currentStep: 0 });
    expect(enr?.enrollKey).toBe(`seguimiento_lead_nuevo:${leadId}`);

    const t1 = windowAt(at, 25);
    const res = await b.sweep.run(t1, { leadIds: [leadId] });
    expect(res.enrollments.sent).toBe(1);
    const sends = await sendsOfLead(b.db, leadId);
    expect(sends).toHaveLength(1);
    const send = sends[0];
    expect(send).toMatchObject({ status: "solicitado", channel: "whatsapp", purpose: "seguimiento", kind: "secuencia", toAddr: phone, personKey: `lead:${leadId}` });
    expect(send?.logicalAt.toISOString()).toBe(t1.toISOString());
    const [payload] = await outboxPayloads(b.db, "mercadeo.mensaje.solicitado.v1", b.since, forSend(send?.id ?? ""));
    expect(payload).toMatchObject({ purpose: "seguimiento", channel: "whatsapp", to: phone, sequenceCode: "seguimiento_lead_nuevo", correlation: { leadId } });
    expect(payload?.["body"]).toMatch(/^Hola, TEST: soy del equipo de Vijor Networks\./);
    expect(payload?.["body"]).toMatch(/Si no quieres recibir más mensajes como este, responde BAJA\.$/);

    // the same pass again sends nothing (step advanced, dedupe key)
    await b.sweep.run(t1, { leadIds: [leadId] });
    expect(await sendsOfLead(b.db, leadId)).toHaveLength(1);

    await b.db.transaction((tx) => b.sends.onSent(tx, { messageId: uuidv7(), channel: "whatsapp", to: phone, templateCode: "mercadeo_mensaje", correlation: { sendId: send?.id } }, meta()));
    const [after] = await b.db.select().from(schema.sends).where(eq(schema.sends.id, send?.id ?? ""));
    expect(after?.status).toBe("enviado");
    const [enr2] = await enrollmentsOf(b.db, leadId);
    expect(enr2).toMatchObject({ status: "activa", currentStep: 1 });
  });

  it("e-mail only: the step goes by e-mail with the seguimiento footer and the preferences link", async () => {
    const email = mail("only");
    const { leadId, at } = await lead({ email });
    await b.sweep.run(windowAt(at, 25), { leadIds: [leadId] });
    const [send] = await sendsOfLead(b.db, leadId);
    expect(send).toMatchObject({ channel: "email", status: "solicitado", toAddr: email });
    const [cp] = await contactPointsOf(b.db, leadId);
    const [p] = await outboxPayloads(b.db, "mercadeo.mensaje.solicitado.v1", b.since, forSend(send?.id ?? ""));
    expect(p).toMatchObject({ channel: "email", subject: "Recibimos tu solicitud — Vijor Networks", unsubscribeUrl: `http://localhost:3102/preferencias/${cp?.publicToken}` });
    expect(p?.["body"]).toContain("Te escribimos porque nos pediste información sobre nuestros servicios.");
    expect(p?.["body"]).toContain(`http://localhost:3102/preferencias/${cp?.publicToken}`);
  });

  it("ERP-created leads (actor user) are never enrolled (M2)", async () => {
    const a = await lead({ source: "email", actorKind: "user", email: mail("erp") });
    const c = await lead({ source: "whatsapp", actorKind: "user", phone: mobile() });
    expect(await enrollmentsOf(b.db, a.leadId)).toHaveLength(0);
    expect(await enrollmentsOf(b.db, c.leadId)).toHaveLength(0);
  });

  it("a visit-request lead never receives a follow-up (visita_solicitada, M1)", async () => {
    const { leadId, at } = await lead({ phone: mobile() });
    await b.db.transaction((tx) => b.rm.onVisitRequested(tx, { visitRequestId: uuidv7(), leadId, address: "TEST", kind: "preventa", durationMin: 120 }, meta()));
    const res = await b.sweep.run(windowAt(at, 25), { leadIds: [leadId] });
    expect(res.enrollments.stopped["visita_solicitada"]).toBe(1);
    expect(await sendsOfLead(b.db, leadId)).toHaveLength(0);
    expect((await enrollmentsOf(b.db, leadId))[0]).toMatchObject({ status: "detenida", stopReason: "visita_solicitada" });
  });

  it("landline + e-mail → e-mail; landline only → no WhatsApp contact point and stopped sin_direccion (M4)", async () => {
    const both = await lead({ phone: landline(), email: mail("ll") });
    const only = await lead({ phone: landline() });
    await b.sweep.run(windowAt(both.at, 25), { leadIds: [both.leadId, only.leadId] });
    expect((await sendsOfLead(b.db, both.leadId))[0]?.channel).toBe("email");
    expect(await contactPointsOf(b.db, only.leadId)).toHaveLength(0);
    expect((await enrollmentsOf(b.db, only.leadId))[0]).toMatchObject({ status: "detenida", stopReason: "sin_direccion" });
  });

  it("templates required: no template → e-mail fallback, or omitido sin_plantilla (M3)", async () => {
    const prev = b.env.MARKETING_WA_TEMPLATES_REQUIRED;
    b.env.MARKETING_WA_TEMPLATES_REQUIRED = true;
    try {
      const withMail = await lead({ phone: mobile(), email: mail("tpl") });
      const waOnly = await lead({ phone: mobile() });
      await b.sweep.run(windowAt(withMail.at, 25), { leadIds: [withMail.leadId, waOnly.leadId] });
      expect((await sendsOfLead(b.db, withMail.leadId))[0]).toMatchObject({ channel: "email", status: "solicitado" });
      expect((await sendsOfLead(b.db, waOnly.leadId))[0]).toMatchObject({ channel: "whatsapp", status: "omitido", skipReason: "sin_plantilla" });
      expect((await enrollmentsOf(b.db, waOnly.leadId))[0]?.currentStep).toBe(1); // an omitted step advances
    } finally {
      b.env.MARKETING_WA_TEMPLATES_REQUIRED = prev;
    }
  });

  it("an inbound WhatsApp reply stops the enrolment (respondio); staff 'Respondió por correo' too; 409 no_activa", async () => {
    const phone = mobile();
    const a = await lead({ phone });
    await b.db.transaction((tx) =>
      b.consent.onWhatsappInbound(tx, { messageId: `wamid.${uuidv7()}`, conversationId: uuidv7(), from: phone, text: "Hola, sí me interesa", receivedAt: new Date(Date.now() + 1000).toISOString() }, meta()),
    );
    expect((await enrollmentsOf(b.db, a.leadId))[0]).toMatchObject({ status: "detenida", stopReason: "respondio" });

    const c = await lead({ email: mail("reply") });
    const [enr] = await enrollmentsOf(b.db, c.leadId);
    await request(b.app.getHttpServer()).post(`/api/v1/enrollments/${enr?.id}/stop`).set(as("ventas")).send({ reason: "respondio" }).expect(200);
    expect((await enrollmentsOf(b.db, c.leadId))[0]).toMatchObject({ status: "detenida", stopReason: "respondio" });
    const again = await request(b.app.getHttpServer()).post(`/api/v1/enrollments/${enr?.id}/stop`).set(as("ventas")).send({}).expect(409);
    expect(again.body.detail).toBe("Esa inscripción ya no está activa.");
  });

  it("mensaje.fallido is recorded, never retried, and the enrolment is not moved back", async () => {
    const phone = mobile();
    const { leadId, at } = await lead({ phone });
    await b.sweep.run(windowAt(at, 25), { leadIds: [leadId] });
    const [send] = await sendsOfLead(b.db, leadId);
    await b.db.transaction((tx) => b.sends.onFailed(tx, { messageId: uuidv7(), channel: "whatsapp", to: phone, error: "plantilla_meta_requerida", correlation: { sendId: send?.id } }, meta()));
    const [after] = await b.db.select().from(schema.sends).where(eq(schema.sends.id, send?.id ?? ""));
    expect(after).toMatchObject({ status: "fallido", error: "plantilla_meta_requerida" });
    expect((await enrollmentsOf(b.db, leadId))[0]).toMatchObject({ status: "activa", currentStep: 1 });
    await b.sweep.run(windowAt(at, 25), { leadIds: [leadId] });
    expect(await sendsOfLead(b.db, leadId)).toHaveLength(1);
  });

  it("stage advanced → etapa_avanzada; ganado → ganado (next tick)", async () => {
    const x = await lead({ phone: mobile() });
    const y = await lead({ phone: mobile() });
    await b.db.transaction(async (tx) => {
      await b.rm.onLeadUpdated(tx, { leadId: x.leadId, stage: "cotizado" }, meta(new Date(Date.now() + 1000)));
      await b.rm.onLeadUpdated(tx, { leadId: y.leadId, stage: "ganado" }, meta(new Date(Date.now() + 1000)));
    });
    await b.sweep.run(windowAt(x.at, 25), { leadIds: [x.leadId, y.leadId] });
    expect((await enrollmentsOf(b.db, x.leadId))[0]?.stopReason).toBe("etapa_avanzada");
    expect((await enrollmentsOf(b.db, y.leadId))[0]?.stopReason).toBe("ganado");
  });

  it("a plan quote enrols recordatorio_cotizacion with its variables; acceptance stops it; visita_extra quotes are ignored", async () => {
    const { leadId } = await lead({ phone: mobile() });
    const quoteId = uuidv7();
    const validUntil = new Date(Date.now() + 15 * 86_400_000);
    const quote = (id: string, kind?: "plan" | "visita_extra") => ({
      quoteId: id,
      number: "COT-TEST-0001",
      leadId,
      contact: { name: "TEST" },
      lines: [{ code: "x", description: "x", qty: 1, unitPrice: { amount: "1.00", currency: "USD" as const }, lineTotal: { amount: "1.00", currency: "USD" as const } }],
      subtotal: { amount: "1.00", currency: "USD" as const },
      discount: { amount: "0.00", currency: "USD" as const },
      itbms: { amount: "0.07", currency: "USD" as const },
      total: { amount: "1.07", currency: "USD" as const },
      monthlyTotal: { amount: "1.07", currency: "USD" as const },
      validUntil: validUntil.toISOString(),
      pdfKey: "k",
      link: { url: "https://vijornetworks.com/cotizacion/x" },
      ...(kind ? { kind } : {}),
    });
    await b.db.transaction(async (tx) => {
      await b.rm.onQuoteSent(tx, quote(quoteId), meta());
      await b.rm.onQuoteSent(tx, quote(uuidv7(), "visita_extra"), meta());
    });
    const seq = await sequenceByCode(b.db, "recordatorio_cotizacion");
    const enrs = (await enrollmentsOf(b.db, leadId)).filter((e) => e.sequenceId === seq.id);
    expect(enrs).toHaveLength(1);
    expect(enrs[0]?.enrollKey).toBe(`recordatorio_cotizacion:${leadId}:${quoteId}`);
    expect(enrs[0]?.variables).toMatchObject({ cotizacion: "COT-TEST-0001", enlace: "https://vijornetworks.com/cotizacion/x" });
    expect(enrs[0]?.endsAt.getTime()).toBeLessThanOrEqual(validUntil.getTime());
    await b.db.transaction((tx) => b.rm.onQuoteAccepted(tx, { quoteId, leadId, acceptedAt: new Date().toISOString() }, meta()));
    const [stopped] = await b.db.select().from(schema.enrollments).where(and(eq(schema.enrollments.leadId, leadId), eq(schema.enrollments.sequenceId, seq.id)));
    expect(stopped).toMatchObject({ status: "detenida", stopReason: "cotizacion_aceptada" });
  });

  it("two concurrent passes never send twice (FOR UPDATE SKIP LOCKED + dedupe)", async () => {
    const { leadId, at } = await lead({ phone: mobile() });
    const t = windowAt(at, 25);
    await Promise.all([b.sweep.run(t, { leadIds: [leadId] }), b.sweep.run(t, { leadIds: [leadId] })]);
    expect(await sendsOfLead(b.db, leadId)).toHaveLength(1);
  });

  it("MARKETING_ENABLED=false: the sweep advances but sends nothing (omitido mercadeo_desactivado)", async () => {
    const prev = b.env.MARKETING_ENABLED;
    b.env.MARKETING_ENABLED = false;
    try {
      const { leadId, at } = await lead({ phone: mobile() });
      await b.sweep.run(windowAt(at, 25), { leadIds: [leadId] });
      expect((await sendsOfLead(b.db, leadId))[0]).toMatchObject({ status: "omitido", skipReason: "mercadeo_desactivado" });
    } finally {
      b.env.MARKETING_ENABLED = prev;
    }
  });

  it("rate per tick: at most MARKETING_RATE_PER_TICK messages per pass", async () => {
    const prev = b.env.MARKETING_RATE_PER_TICK;
    b.env.MARKETING_RATE_PER_TICK = 2;
    try {
      const ls = [await lead({ phone: mobile() }), await lead({ phone: mobile() }), await lead({ phone: mobile() })];
      const t = windowAt(ls[2]?.at ?? new Date(), 25);
      const res = await b.sweep.run(t, { leadIds: ls.map((l) => l.leadId) });
      expect(res.enrollments.sent).toBe(2);
      const sent = (await Promise.all(ls.map((l) => sendsOfLead(b.db, l.leadId)))).flat();
      expect(sent).toHaveLength(2);
    } finally {
      b.env.MARKETING_RATE_PER_TICK = prev;
    }
  });

  it("a step held by another transaction is skipped; deactivating stops the enrolment (secuencia_inactiva) without a send", async () => {
    const { leadId, at } = await lead({ phone: mobile() });
    const [enr] = await enrollmentsOf(b.db, leadId);
    const seq = await sequenceByCode(b.db, "seguimiento_lead_nuevo");
    let release!: () => void;
    const held = new Promise<void>((r) => (release = r));
    let locked!: () => void;
    const isLocked = new Promise<void>((r) => (locked = r));
    const holder = b.db.transaction(async (tx) => {
      await tx.select().from(schema.enrollments).where(eq(schema.enrollments.id, enr?.id ?? "")).for("update");
      locked();
      await held;
    });
    await isLocked;
    const res = await b.sweep.run(windowAt(at, 25), { leadIds: [leadId] });
    expect(res.enrollments.sent).toBe(0);
    release();
    await holder;
    try {
      await request(b.app.getHttpServer()).post(`/api/v1/sequences/${seq.id}/deactivate`).set(as("ventas")).expect(403);
      await request(b.app.getHttpServer()).post(`/api/v1/sequences/${seq.id}/deactivate`).set(as("admin")).expect(200);
      expect((await enrollmentsOf(b.db, leadId))[0]).toMatchObject({ status: "detenida", stopReason: "secuencia_inactiva" });
      await b.sweep.run(windowAt(at, 25), { leadIds: [leadId] });
      expect(await sendsOfLead(b.db, leadId)).toHaveLength(0);
    } finally {
      await b.db.update(schema.sequences).set({ active: true }).where(eq(schema.sequences.id, seq.id)); // afterAll restores the snapshot
    }
  });

  it("GET /sequences lists both seeded sequences with steps; step edit is admin-only and returns warnings", async () => {
    const list = await request(b.app.getHttpServer()).get("/api/v1/sequences").set(as("ventas")).expect(200);
    const codes = (list.body as { code: string }[]).map((s) => s.code);
    expect(codes).toEqual(expect.arrayContaining(["seguimiento_lead_nuevo", "recordatorio_cotizacion"]));
    const seq = await sequenceByCode(b.db, "recordatorio_cotizacion");
    const before = seq.steps;
    const step = { delayHours: 48, channel: "preferido", body: "Hola, {{nombre}}: instalación gratis." };
    await request(b.app.getHttpServer()).put(`/api/v1/sequences/${seq.id}/steps/1`).set(as("ventas")).send(step).expect(403);
    try {
      const res = await request(b.app.getHttpServer()).put(`/api/v1/sequences/${seq.id}/steps/1`).set(as("admin")).send(step).expect(200);
      expect(res.body.warnings).toEqual(["El texto dice «gratis». Revisa que el sitio ya lo muestre."]);
      const bad = await request(b.app.getHttpServer()).put(`/api/v1/sequences/${seq.id}/steps/1`).set(as("admin")).send({ ...step, body: "Hola {{precio}}" }).expect(400);
      expect(bad.body.errors[0].code).toBe("marcador_desconocido");
    } finally {
      await b.db.update(schema.sequences).set({ steps: before }).where(eq(schema.sequences.id, seq.id));
    }
  });
});
