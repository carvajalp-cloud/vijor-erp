import { eq, inArray } from "drizzle-orm";
import request from "supertest";
import { v7 as uuidv7 } from "uuid";
import { afterAll, beforeAll, describe, expect, it } from "vitest";

import * as schema from "../src/infrastructure/db/index.js";

import { type Booted, activateSeeded, as, boot, cleanup, contactPointsOf, createLead, enrollmentsOf, mail, meta, mobile, outboxPayloads } from "./support.js";

let b: Booted;
const leadIds: string[] = [];
const contactPointIds: string[] = [];

beforeAll(async () => {
  b = await boot();
});

afterAll(async () => {
  if (b) {
    await cleanup(b.db, { leadIds, contactPointIds }, b.since);
    await b.app.close();
  }
});

const http = () => request(b.app.getHttpServer());
const forCp = (id: string) => (p: Record<string, unknown>) => p["contactPointId"] === id;

async function fixture(channel: "whatsapp" | "email", address: string): Promise<{ id: string; token: string }> {
  const res = await http().post("/api/v1/dev/fixtures/contact-point").send({ channel, address }).expect(200);
  contactPointIds.push(res.body.id as string);
  return res.body as { id: string; token: string };
}

describe("mercadeo consent (§17.2, F7)", () => {
  it("staff opt-in needs evidence (400 evidencia_requerida); opt-in and opt-out emit consentimiento.cambiado", async () => {
    const email = mail("consent");
    const l = await createLead(b, { email });
    leadIds.push(l.leadId);
    const [cp] = await contactPointsOf(b.db, l.leadId);
    const id = cp?.id ?? "";
    const r = await http().post(`/api/v1/contact-points/${id}/opt-in`).set(as("ventas")).send({ evidence: "corto" }).expect(400);
    expect(r.body.detail).toBe("Escribe cómo y cuándo la persona aceptó recibir mensajes.");
    await http().post(`/api/v1/contact-points/${id}/opt-in`).set(as("ventas")).send({ evidence: "Lo pidió por correo el 7-11-2026" }).expect(200, { id, status: "aceptado" });
    await http().post(`/api/v1/contact-points/${id}/opt-out`).set(as("ventas")).send({ evidence: "Llamó para pedirlo" }).expect(200, { id, status: "baja" });
    const events = await outboxPayloads(b.db, "mercadeo.consentimiento.cambiado.v1", b.since, forCp(id));
    expect(events.map((e) => e["status"]).sort()).toEqual(["aceptado", "baja"]);
    expect(events[0]).toMatchObject({ channel: "email", address: email, source: "staff" });
    const history = await b.db.select().from(schema.consentEvents).where(eq(schema.consentEvents.contactPointId, id));
    expect(history.map((h) => h.status).sort()).toEqual(["aceptado", "baja"]);
    expect(history.find((h) => h.status === "aceptado")).toMatchObject({ evidence: "Lo pidió por correo el 7-11-2026", actorSub: "test-ventas" });
    const search = await http().get(`/api/v1/contact-points?q=${encodeURIComponent(email)}`).set(as("ventas")).expect(200);
    expect(search.body[0]).toMatchObject({ id, status: "baja", leadId: l.leadId });
    expect(search.body[0].history).toHaveLength(2);
    await http().get(`/api/v1/contact-points`).set(as("contador")).expect(403);
  });

  it("public token endpoints: masked address, 404 for a bad or unknown token, idempotent opt-out with source enlace_correo", async () => {
    const f = await fixture("email", "Ana.Perez.wp6@Empresa-Test.com");
    const got = await http().get(`/api/v1/public/preferences/${f.token}`).expect(200);
    expect(got.body).toEqual({ channel: "email", masked: "a***@empresa-test.com", status: "sin_respuesta" });
    await http().get("/api/v1/public/preferences/zzzz").expect(404);
    await http().get(`/api/v1/public/preferences/${"0".repeat(48)}`).expect(404);
    await http().post(`/api/v1/public/preferences/${"0".repeat(48)}/opt-out`).expect(404);
    await http().post(`/api/v1/public/preferences/${f.token}/opt-out`).expect(200, { status: "baja" });
    await http().post(`/api/v1/public/preferences/${f.token}/opt-out`).expect(200, { status: "baja" });
    const events = await outboxPayloads(b.db, "mercadeo.consentimiento.cambiado.v1", b.since, forCp(f.id));
    expect(events).toHaveLength(1);
    expect(events[0]).toMatchObject({ status: "baja", source: "enlace_correo", channel: "email", address: "ana.perez.wp6@empresa-test.com" });
    const wa = await fixture("whatsapp", "50761124242");
    expect((await http().get(`/api/v1/public/preferences/${wa.token}`).expect(200)).body.masked).toBe("+507 6***-**42");
  });

  it("50 rapid opt-outs for valid tokens all answer 200 (no IP limit in mercadeo, M8)", async () => {
    const fixtures = await Promise.all(Array.from({ length: 50 }, (_, i) => fixture("email", `test-wp6-burst-${i}-${Date.now()}@vijor.test`)));
    const codes = await Promise.all(fixtures.map((f) => http().post(`/api/v1/public/preferences/${f.token}/opt-out`).set("x-forwarded-for", "203.0.113.7").then((r) => r.status)));
    expect(codes.every((c) => c === 200)).toBe(true);
    const rows = await b.db.select({ status: schema.contactPoints.status }).from(schema.contactPoints).where(inArray(schema.contactPoints.id, fixtures.map((f) => f.id)));
    expect(rows.every((r) => r.status === "baja")).toBe(true);
  });

  it("WhatsApp keyword (preferencia.cambiada): contact point baja, source whatsapp_palabra, enrolments stopped, no echo event", async () => {
    const restore = await activateSeeded(b.db);
    try {
      const phone = mobile();
      const l = await createLead(b, { phone });
      leadIds.push(l.leadId);
      expect((await enrollmentsOf(b.db, l.leadId))[0]?.status).toBe("activa");
      await b.db.transaction((tx) =>
        b.consent.onKeywordOptOut(
          tx,
          { messageId: `wamid.${uuidv7()}`, channel: "whatsapp", address: phone, keyword: "baja", optOut: true, forwardedToSupport: false, receivedAt: new Date().toISOString(), matchedLeadId: l.leadId },
          meta(),
        ),
      );
      const [cp] = await contactPointsOf(b.db, l.leadId);
      expect(cp?.status).toBe("baja");
      const [h] = await b.db.select().from(schema.consentEvents).where(eq(schema.consentEvents.contactPointId, cp?.id ?? ""));
      expect(h).toMatchObject({ status: "baja", source: "whatsapp_palabra" });
      expect((await enrollmentsOf(b.db, l.leadId))[0]).toMatchObject({ status: "detenida", stopReason: "baja" });
      expect(await outboxPayloads(b.db, "mercadeo.consentimiento.cambiado.v1", b.since, forCp(cp?.id ?? ""))).toHaveLength(0);

      // an unknown number is remembered as baja (a later lead with that number cannot be messaged)
      const unknown = mobile();
      await b.db.transaction((tx) =>
        b.consent.onKeywordOptOut(tx, { messageId: `wamid.${uuidv7()}`, channel: "whatsapp", address: unknown, keyword: "stop", optOut: true, forwardedToSupport: false, receivedAt: new Date().toISOString() }, meta()),
      );
      const [u] = await b.db.select().from(schema.contactPoints).where(eq(schema.contactPoints.address, unknown));
      expect(u?.status).toBe("baja");
      if (u) contactPointIds.push(u.id);
    } finally {
      await restore();
    }
  });

  it("dev routes refuse outside dev|test (403 dev_only)", async () => {
    const prev = b.env.ENV_NAME;
    b.env.ENV_NAME = "prod";
    try {
      const r = await http().post("/api/v1/dev/marketing/run").send({}).expect(403);
      expect(r.body.detail).toBe("Solo disponible en desarrollo.");
      await http().post("/api/v1/dev/fixtures/contact-point").send({ channel: "email", address: "x@vijor.test" }).expect(403);
    } finally {
      b.env.ENV_NAME = prev;
    }
    const st = await http().get("/api/v1/status").expect(200);
    expect(st.body).toMatchObject({ envName: "test", marketingEnabled: true, waTemplatesRequired: false, sendWindow: "L–V 8:00–18:00, S 8:00–12:00, sin domingos ni feriados" });
    expect(Object.keys(st.body.lag).sort()).toEqual(["clientes", "facturacion", "notificaciones", "ventas"]);
  });
});
