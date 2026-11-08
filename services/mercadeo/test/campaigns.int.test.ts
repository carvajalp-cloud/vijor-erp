import { eq } from "drizzle-orm";
import request from "supertest";
import { afterAll, beforeAll, describe, expect, it } from "vitest";

import * as schema from "../src/infrastructure/db/index.js";

import { type Booted, as, boot, cleanup, contactPointsOf, createLead, mail, mobile, outboxPayloads, stamp, windowAt } from "./support.js";

let b: Booted;
const leadIds: string[] = [];
const campaignIds: string[] = [];

beforeAll(async () => {
  b = await boot();
});

afterAll(async () => {
  if (b) {
    await cleanup(b.db, { leadIds, campaignIds }, b.since);
    await b.app.close();
  }
});

const http = () => request(b.app.getHttpServer());

describe("mercadeo campaigns (§17.2, F6)", () => {
  const prefix = `TEST WP6C ${stamp()} `;
  const code = `t6-${stamp()}`;
  const people: Record<"A" | "B" | "C" | "D", { leadId: string; wa?: string; email?: string }> = {} as never;
  let campaignId = "";
  let second = "";
  let T = new Date();

  it("setup: A (WhatsApp + e-mail, both opted in), B (no opt-in), C (opted out), D (e-mail opted in)", async () => {
    const mk = async (k: "A" | "B" | "C" | "D", o: { wa?: boolean; email?: boolean }) => {
      const wa = o.wa ? mobile() : undefined;
      const email = o.email ? mail(k.toLowerCase()) : undefined;
      const l = await createLead(b, { company: `${prefix}${k}`, phone: wa, email, name: `TEST ${k} Persona` });
      leadIds.push(l.leadId);
      people[k] = { leadId: l.leadId, ...(wa ? { wa } : {}), ...(email ? { email } : {}) };
      return contactPointsOf(b.db, l.leadId);
    };
    const evidence = { evidence: "Lo pidió por WhatsApp el 7-11-2026 (TEST)" };
    for (const cp of await mk("A", { wa: true, email: true })) await http().post(`/api/v1/contact-points/${cp.id}/opt-in`).set(as("ventas")).send(evidence).expect(200);
    await mk("B", { wa: true });
    for (const cp of await mk("C", { wa: true })) await http().post(`/api/v1/contact-points/${cp.id}/opt-out`).set(as("ventas")).send({}).expect(200);
    for (const cp of await mk("D", { email: true })) await http().post(`/api/v1/contact-points/${cp.id}/opt-in`).set(as("ventas")).send(evidence).expect(200);
    T = windowAt(new Date(Date.now() + 60_000));
  });

  it("drafts by ventas; duplicate code 409; unknown placeholder 400; approve without every message 409 sin_mensaje", async () => {
    const body = { code, name: "TEST WP6 campaña", channels: ["whatsapp", "email"], segment: { kind: "leads", companyPrefix: prefix } };
    const res = await http().post("/api/v1/campaigns").set(as("ventas")).send(body).expect(201);
    campaignId = res.body.id as string;
    campaignIds.push(campaignId);
    expect(res.body).toMatchObject({ status: "borrador", code });
    const dup = await http().post("/api/v1/campaigns").set(as("ventas")).send(body).expect(409);
    expect(dup.body.detail).toBe("Ya existe una campaña con ese código.");
    const bad = await http().put(`/api/v1/campaigns/${campaignId}/messages/whatsapp`).set(as("ventas")).send({ body: "Hola {{precio}}" }).expect(400);
    expect(bad.body.detail).toBe("Solo puedes usar {{nombre}} y {{empresa}} en el texto.");
    await http()
      .put(`/api/v1/campaigns/${campaignId}/messages/whatsapp`)
      .set(as("ventas"))
      .send({ body: "Hola, {{nombre}}: conoce nuestro soporte en https://vijornetworks.com/soporte-ti." })
      .expect(200);
    const miss = await http().post(`/api/v1/campaigns/${campaignId}/approve`).set(as("admin")).expect(409);
    expect(miss.body.errors[0].code).toBe("sin_mensaje");
    const em = await http()
      .put(`/api/v1/campaigns/${campaignId}/messages/email`)
      .set(as("ventas"))
      .send({ subject: "Novedades para {{empresa}}", body: "Hola, {{nombre}}:\n\nRevisión gratis de tu red: https://vijornetworks.com/soporte-ti" })
      .expect(200);
    expect(em.body.warnings).toEqual(["El texto dice «gratis». Revisa que el sitio ya lo muestre."]);
  });

  it("preview {at}: one channel per person (otro_canal), exclusions by reason, rendered sample with UTM, warnings", async () => {
    const res = await http().post(`/api/v1/campaigns/${campaignId}/preview`).set(as("ventas")).send({ at: T.toISOString() }).expect(200);
    expect(res.body.audience).toEqual({ whatsapp: 1, email: 1 });
    expect(res.body.excluded).toMatchObject({ otro_canal: 1, sin_consentimiento: 1, baja: 1, limite_frecuencia: 0, sin_direccion: 0, duplicado: 0 });
    expect(res.body.sample.whatsapp.body).toContain(`https://vijornetworks.com/soporte-ti?utm_source=whatsapp&utm_medium=mensaje&utm_campaign=${code}.`);
    expect(res.body.sample.whatsapp.body).toMatch(/^Hola, TEST: /);
    expect(res.body.sample.email.subject).toBe(`Novedades para ${prefix}D`);
    expect(res.body.sample.email.body).toContain("utm_source=correo&utm_medium=mensaje");
    expect(res.body.warnings).toHaveLength(1);
  });

  it("approval is admin-only; templates rule (409 plantilla_requerida); schedule needs approval and MARKETING_ENABLED", async () => {
    await http().post(`/api/v1/campaigns/${campaignId}/approve`).set(as("ventas")).expect(403);
    const early = await http().post(`/api/v1/campaigns/${campaignId}/schedule`).set(as("ventas")).send({ at: T.toISOString() }).expect(409);
    expect(early.body.detail).toBe("Un administrador debe aprobar la campaña antes de programarla.");
    b.env.MARKETING_WA_TEMPLATES_REQUIRED = true;
    try {
      const tpl = await http().post(`/api/v1/campaigns/${campaignId}/approve`).set(as("admin")).expect(409);
      expect(tpl.body.detail).toBe("Para enviar por WhatsApp en este ambiente, el mensaje necesita una plantilla aprobada por Meta.");
    } finally {
      b.env.MARKETING_WA_TEMPLATES_REQUIRED = false;
    }
    const ok = await http().post(`/api/v1/campaigns/${campaignId}/approve`).set(as("admin")).expect(200);
    expect(ok.body).toMatchObject({ status: "aprobada" });
    expect(ok.body.warnings).toHaveLength(1);
    await http().put(`/api/v1/campaigns/${campaignId}/messages/email`).set(as("ventas")).send({ subject: "x", body: "y" }).expect(409);
    b.env.MARKETING_ENABLED = false;
    try {
      const off = await http().post(`/api/v1/campaigns/${campaignId}/schedule`).set(as("ventas")).send({ at: T.toISOString() }).expect(409);
      expect(off.body.errors[0].code).toBe("mercadeo_desactivado");
    } finally {
      b.env.MARKETING_ENABLED = true;
    }
    await http().post(`/api/v1/campaigns/${campaignId}/schedule`).set(as("ventas")).send({ at: T.toISOString() }).expect(200);
  });

  it("the sweep snapshots the audience and sends exactly two messages (A WhatsApp, D e-mail); campaign terminada", async () => {
    const res = await b.sweep.run(T, { leadIds: [] });
    const mine = res.campaigns.find((c) => c.id === campaignId);
    expect(mine).toMatchObject({ sent: 2, excluded: 3 });
    const sends = await b.db.select().from(schema.sends).where(eq(schema.sends.campaignId, campaignId));
    expect(sends.map((s) => `${s.channel}:${s.toAddr}`).sort()).toEqual([`email:${people.D.email}`, `whatsapp:${people.A.wa}`].sort());
    for (const s of sends) expect(s).toMatchObject({ purpose: "promocional", kind: "campana", status: "solicitado" });
    const payloads = await outboxPayloads(b.db, "mercadeo.mensaje.solicitado.v1", b.since, (p) => p["campaignId"] === campaignId);
    const wa = payloads.find((p) => p["channel"] === "whatsapp");
    const em = payloads.find((p) => p["channel"] === "email");
    expect(wa?.["body"]).toContain(`utm_source=whatsapp&utm_medium=mensaje&utm_campaign=${code}`);
    const [dcp] = await contactPointsOf(b.db, people.D.leadId);
    expect(em).toMatchObject({ purpose: "promocional", unsubscribeUrl: `http://localhost:3102/preferencias/${dcp?.publicToken}` });
    expect(String(em?.["body"])).toMatch(/Te escribimos porque aceptaste recibir novedades de Vijor Networks\. .*\nVijor Networks, S\.A\.$/s);
    const detail = await http().get(`/api/v1/campaigns/${campaignId}`).set(as("ventas")).expect(200);
    expect(detail.body).toMatchObject({ status: "terminada", counts: { recipients: 5, exclusions: { otro_canal: 1, sin_consentimiento: 1, baja: 1 } } });
    const list = await http().get(`/api/v1/campaigns/${campaignId}/sends`).set(as("ventas")).expect(200);
    expect(list.body).toHaveLength(5);
    // a second pass sends nothing more
    await b.sweep.run(T, { leadIds: [] });
    expect(await b.db.select().from(schema.sends).where(eq(schema.sends.campaignId, campaignId))).toHaveLength(2);
  });

  it("caps per person: a second campaign excludes A on both channels (limite_frecuencia); a future logical_at never counts", async () => {
    const res = await http()
      .post("/api/v1/campaigns")
      .set(as("ventas"))
      .send({ code: `${code}-b`, name: "TEST WP6 segunda", channels: ["whatsapp", "email"], segment: { kind: "leads", companyPrefix: prefix } })
      .expect(201);
    second = res.body.id as string;
    campaignIds.push(second);
    await http().put(`/api/v1/campaigns/${second}/messages/whatsapp`).set(as("ventas")).send({ body: "Hola, {{nombre}}." }).expect(200);
    await http().put(`/api/v1/campaigns/${second}/messages/email`).set(as("ventas")).send({ subject: "Hola", body: "Hola, {{nombre}}." }).expect(200);
    const later = await http().post(`/api/v1/campaigns/${second}/preview`).set(as("ventas")).send({ at: new Date(T.getTime() + 60_000).toISOString() }).expect(200);
    expect(later.body.audience).toEqual({ whatsapp: 0, email: 0 });
    expect(later.body.excluded).toMatchObject({ limite_frecuencia: 3, baja: 1, sin_consentimiento: 1, otro_canal: 0 });
    const before = await http().post(`/api/v1/campaigns/${second}/preview`).set(as("ventas")).send({ at: new Date(T.getTime() - 3_600_000).toISOString() }).expect(200);
    expect(before.body.audience).toEqual({ whatsapp: 1, email: 1 });
  });

  it("preview {at} is refused outside dev|test (400 solo_desarrollo); cancel; a finished campaign cannot be cancelled", async () => {
    const prev = b.env.ENV_NAME;
    b.env.ENV_NAME = "staging";
    try {
      const r = await http().post(`/api/v1/campaigns/${second}/preview`).set(as("ventas")).send({ at: T.toISOString() }).expect(400);
      expect(r.body.errors[0].code).toBe("solo_desarrollo");
    } finally {
      b.env.ENV_NAME = prev;
    }
    await http().post(`/api/v1/campaigns/${second}/cancel`).set(as("ventas")).expect(200);
    const [row] = await b.db.select().from(schema.campaigns).where(eq(schema.campaigns.id, second));
    expect(row?.status).toBe("cancelada");
    const done = await http().post(`/api/v1/campaigns/${campaignId}/cancel`).set(as("ventas")).expect(409);
    expect(done.body.detail).toBe("La campaña ya terminó.");
  });
});
