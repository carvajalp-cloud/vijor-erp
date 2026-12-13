import "reflect-metadata";

import type { INestApplication } from "@nestjs/common";
import { DB, type Database, DEV_USER_HEADER, encodeDevUser, PdfService, StorageService, bootstrapService, loadEnv, outbox } from "@vijor/service-kit";
import { and, eq, gte, inArray, isNull, like, notExists, sql } from "drizzle-orm";
import request from "supertest";
import { afterAll, beforeAll, describe, expect, it } from "vitest";

import { PipelineService } from "../src/application/pipeline.service.js";
import * as schema from "../src/infrastructure/db/index.js";

/**
 * Phase 8 end to end against the dev database: CSV import (dry run, duplicates, consent false) → activities and next
 * steps (funnel, owner, next_action_at) → "Mis pendientes" → won/lost automatic tasks → weekly scorecard → project
 * proposal (approval by admin only, PDF stored on send). Gotenberg and Garage are replaced in memory: the PDF HTML is
 * covered by its own unit test. Stop the running ventas before this suite (shared database and outbox).
 */
process.env["SERVICE_NAME"] ??= "ventas";
process.env["ENV_NAME"] = "test";
process.env["AUTH_DISABLED"] = "true";
process.env["THROTTLE_LIMIT"] = "1000";
delete process.env["TURNSTILE_SECRET"];
process.env["DATABASE_URL"] ??= "postgresql://ventas:ventas_dev_password@localhost:5432/vijor_ventas";
process.env["NATS_URL"] ??= "nats://localhost:4222";
process.env["S3_ENDPOINT"] ??= "http://localhost:3900";
process.env["GOTENBERG_URL"] ??= "http://localhost:3005";

let app: INestApplication;
let db: Database<typeof schema>;
const startedAt = new Date();
const stamp = Date.now().toString(36);
const stored = new Map<string, Buffer>();
const rendered: string[] = [];

const VENDEDORA = encodeDevUser({ sub: `test-vendedora-${stamp}`, name: "TEST Vendedora", roles: ["ventas"] });
const asVendedora = { [DEV_USER_HEADER]: VENDEDORA };
const http = () => request(app.getHttpServer());

beforeAll(async () => {
  const env = loadEnv();
  const { AppModule, VENTAS_TRUST_PROXY } = await import("../src/app.module.js");
  app = await bootstrapService({ module: AppModule, env, openapi: { title: "test", description: "" }, listen: false, trustProxy: VENTAS_TRUST_PROXY });
  db = app.get<Database<typeof schema>>(DB);
  const pdf = app.get(PdfService);
  pdf.fromHtml = (html: string) => {
    rendered.push(html);
    return Promise.resolve(Buffer.from(`%PDF-fake ${html.length}`));
  };
  const storage = app.get(StorageService);
  storage.put = (_bucket: string, key: string, body: Buffer) => {
    stored.set(key, body);
    return Promise.resolve(undefined as never);
  };
  storage.get = (_bucket: string, key: string) => Promise.resolve(stored.get(key)!);
});

afterAll(async () => {
  const ids = (
    await db
      .select({ id: schema.leads.id })
      .from(schema.leads)
      // leads with contracts belong to sales.int.test.ts (it cleans them in its own order): another file's run order must not matter
      .where(and(like(schema.leads.contactName, "TEST %"), notExists(db.select({ x: schema.contracts.id }).from(schema.contracts).where(eq(schema.contracts.leadId, schema.leads.id)))))
  ).map((l) => l.id);
  if (ids.length > 0) {
    await db.delete(schema.projectProposals).where(inArray(schema.projectProposals.leadId, ids));
    await db.delete(schema.leads).where(inArray(schema.leads.id, ids));
  }
  await db.delete(schema.importBatches).where(like(schema.importBatches.filename, "TEST %"));
  await db.delete(schema.salesTeam).where(like(schema.salesTeam.ownerId, "test-%"));
  await db.update(outbox).set({ publishedAt: new Date() }).where(and(isNull(outbox.publishedAt), gte(outbox.occurredAt, startedAt)));
  await app?.close();
});

const CSV = [
  "Empresa;Contacto;Cargo;Teléfono;Correo;Rubro;Empleados;Sedes;Señal;Fuente;Prioridad;Valor estimado",
  `TEST Ferretería ${stamp};TEST Ana ${stamp};Gerente;6${stamp.length > 7 ? "1" : "2"}00-${String(Date.now()).slice(-4)};ana.${stamp}@test.vijor;Ferretería;120;5;Abrió sede;LinkedIn;1;450`,
  `TEST Clínica ${stamp};TEST Luis ${stamp};;;luis.${stamp}@test.vijor;Salud;;;;Referido;2;`,
  `TEST Clínica ${stamp};TEST Otro ${stamp};;;;;;;;;;`,
  `;Sin datos;;;;;;;;;;`,
].join("\n");

describe("Phase 8 · prospecting", () => {
  let anaId = "";
  let luisId = "";

  it("previews the import without writing, then imports with consent false and owner = importer", async () => {
    const dry = await http().post("/api/v1/lead-imports").set(asVendedora).send({ csv: CSV, dryRun: true, filename: `TEST ${stamp}.csv` }).expect(201);
    expect(dry.body).toMatchObject({ read: 3, toCreate: 2, created: 0, batchId: null });
    expect(dry.body.duplicates).toHaveLength(1);
    expect(dry.body.duplicates[0].existingName).toBe("fila 3");
    expect(dry.body.issues.map((i: { line: number }) => i.line)).toEqual([5]);
    const before = await db.select({ n: sql<number>`count(*)::int` }).from(schema.leads).where(like(schema.leads.contactName, `TEST % ${stamp}`));
    expect(before[0]!.n).toBe(0);

    const res = await http().post("/api/v1/lead-imports").set(asVendedora).send({ csv: CSV, filename: `TEST ${stamp}.csv` }).expect(201);
    expect(res.body.created).toBe(2);
    const rows = await db.select().from(schema.leads).where(eq(schema.leads.importBatchId, res.body.batchId));
    expect(rows).toHaveLength(2);
    const ana = rows.find((r) => r.contactName.startsWith("TEST Ana"))!;
    anaId = ana.id;
    luisId = rows.find((r) => r.contactName.startsWith("TEST Luis"))!.id;
    expect(ana).toMatchObject({ source: "manual", channel: "prospeccion", consent: false, funnelStep: "por_contactar", priority: 1, prospectSource: "linkedin", sector: "Ferretería", employees: 120, sites: 5, estimatedValue: "450.00", ownerId: `test-vendedora-${stamp}`, ownerName: "TEST Vendedora" });
    const ev = await db.select().from(outbox).where(and(eq(outbox.subject, "ventas.lead.creado.v1"), sql`${outbox.envelope}->'payload'->>'leadId' = ${anaId}`));
    expect((ev[0]!.envelope as { payload: { consent: boolean; channel: string } }).payload).toMatchObject({ consent: false, channel: "prospeccion" });

    // a second import finds them in the base
    const again = await http().post("/api/v1/lead-imports").set(asVendedora).send({ csv: CSV, dryRun: true }).expect(201);
    expect(again.body.toCreate).toBe(0);
    expect(again.body.duplicates.filter((d: { existingLeadId: string | null }) => d.existingLeadId === anaId)).toHaveLength(1);
    const list = await http().get(`/api/v1/leads?batch=${res.body.batchId}&priority=1`).expect(200);
    expect(list.body.map((l: { id: string }) => l.id)).toEqual([anaId]);
  });

  it("logs a touch with its next step: funnel forward, next_action_at, pending list", async () => {
    const tomorrow = new Date(Date.now() + 86_400_000);
    await http()
      .post(`/api/v1/leads/${anaId}/activities`)
      .set(asVendedora)
      .send({ kind: "llamada", outcome: "contesto", notes: "Le interesa el monitoreo", next: { kind: "reunion", dueAt: tomorrow.toISOString(), subject: "Diagnóstico" } })
      .expect(201);
    const lead = await db.query.leads.findFirst({ where: eq(schema.leads.id, anaId) });
    expect(lead!.funnelStep).toBe("conversacion");
    expect(lead!.nextActionAt!.getTime()).toBe(new Date(tomorrow.toISOString()).getTime());
    expect(lead!.lastTouchAt).not.toBeNull();

    const pending = await http().get("/api/v1/pending?days=2").set(asVendedora).expect(200);
    const task = pending.body.tasks.find((t: { lead: { id: string } }) => t.lead.id === anaId);
    expect(task).toMatchObject({ kind: "reunion", subject: "Diagnóstico" });
    expect(["hoy", "manana"]).toContain(task.bucket);
    expect(pending.body.toContact.map((l: { id: string }) => l.id)).toContain(luisId);

    // completing the meeting with an outcome moves the funnel again and clears the next step
    await http().post(`/api/v1/activities/${task.id}/complete`).set(asVendedora).send({ outcome: "reunion_agendada" }).expect(201);
    const after = await db.query.leads.findFirst({ where: eq(schema.leads.id, anaId) });
    expect(after!.funnelStep).toBe("diagnostico_agendado");
    expect(after!.nextActionAt).toBeNull();
    const orphan = await http().get("/api/v1/pending").set(asVendedora).expect(200);
    expect(orphan.body.withoutNextStep.map((l: { id: string }) => l.id)).toContain(anaId);
    await http().post(`/api/v1/activities/${task.id}/complete`).set(asVendedora).send({}).expect(400);
    await http().post(`/api/v1/leads/${anaId}/activities`).set(asVendedora).send({ kind: "tarea" }).expect(400);
  });

  it("a task can be rescheduled and deleted; the next step follows", async () => {
    const due = new Date(Date.now() + 3 * 86_400_000);
    const t = await http().post(`/api/v1/leads/${luisId}/activities`).set(asVendedora).send({ kind: "tarea", subject: "Buscar el correo del gerente", dueAt: due.toISOString() }).expect(201);
    expect(t.body.doneAt).toBeNull();
    const later = new Date(Date.now() + 5 * 86_400_000);
    await http().patch(`/api/v1/activities/${t.body.id}`).send({ dueAt: later.toISOString() }).expect(200);
    expect((await db.query.leads.findFirst({ where: eq(schema.leads.id, luisId) }))!.nextActionAt!.getTime()).toBe(new Date(later.toISOString()).getTime());
    await http().delete(`/api/v1/activities/${t.body.id}`).expect(200);
    expect((await db.query.leads.findFirst({ where: eq(schema.leads.id, luisId) }))!.nextActionAt).toBeNull();
  });

  it("won → 30-day follow-up once; lost for no answer → retry in 90 days", async () => {
    await http().patch(`/api/v1/leads/${anaId}`).send({ stage: "ganado" }).expect(200);
    const pipeline = app.get(PipelineService);
    // the account event of clientes on the same lead must not double the task
    await db.transaction((tx) => pipeline.applyAccountCreated(tx, { leadId: anaId, accountId: "0190f3c4-0000-7000-8000-000000000001", company: "TEST" } as never));
    const auto = await db.select().from(schema.leadActivities).where(eq(schema.leadActivities.leadId, anaId));
    const follow = auto.filter((a) => a.autoKey === `seguimiento_30d:${anaId}`);
    expect(follow).toHaveLength(1);
    const days = (follow[0]!.dueAt!.getTime() - Date.now()) / 86_400_000;
    expect(days).toBeGreaterThan(29);
    expect(days).toBeLessThan(31.5);
    expect(follow[0]!.ownerId).toBe(`test-vendedora-${stamp}`);
    expect((await db.query.leads.findFirst({ where: eq(schema.leads.id, anaId) }))!.wonAt).not.toBeNull();

    await http().patch(`/api/v1/leads/${luisId}`).send({ stage: "perdido", lostReasonCode: "no_responde", lostReason: "5 toques sin respuesta" }).expect(200);
    const lost = await db.query.leads.findFirst({ where: eq(schema.leads.id, luisId) });
    expect(lost!.lostReason).toBe("no_responde: 5 toques sin respuesta");
    const retry = await db.select().from(schema.leadActivities).where(and(eq(schema.leadActivities.leadId, luisId), like(schema.leadActivities.autoKey, "reintento_90d:%")));
    expect(retry).toHaveLength(1);
  });

  it("assign to me and the card fields", async () => {
    const res = await http()
      .patch(`/api/v1/leads/${luisId}`)
      .send({ assignToMe: true, sector: "Clínicas", linkedinUrl: "https://linkedin.com/in/luis", estimatedValue: "1200.50", priority: null })
      .expect(200);
    expect(res.body).toMatchObject({ ownerId: "dev", ownerName: "Dev", sector: "Clínicas", linkedinUrl: "https://linkedin.com/in/luis", estimatedValue: "1200.50", priority: null });
  });

  it("weekly scorecard counts the vendedora's week against her profile", async () => {
    await http().put(`/api/v1/sales-team/test-vendedora-${stamp}`).send({ profile: "vendedora" }).expect(200);
    await http().put(`/api/v1/sales-team/test-vendedora-${stamp}`).set(asVendedora).send({ profile: null }).expect(403);
    const res = await http().get("/api/v1/reports/weekly-activity").expect(200);
    const row = res.body.rows.find((r: { ownerId: string }) => r.ownerId === `test-vendedora-${stamp}`);
    expect(row).toMatchObject({ ownerName: "TEST Vendedora", profile: "vendedora" });
    expect(row.scores.llamadas).toBeGreaterThanOrEqual(1);
    expect(row.scores.conversaciones).toBeGreaterThanOrEqual(1);
    expect(row.scores.prospectos).toBe(2);
    expect(row.progress.llamadas).toBe(Math.round((row.scores.llamadas / 150) * 100));
    expect(Array.isArray(res.body.funnel)).toBe(true); // both test leads are closed by now
  });
});

describe("Phase 8 · project proposals", () => {
  let leadId = "";
  let id = "";
  const lines = [
    { kind: "equipo", description: "FortiGate 40F", sku: "FG-40F", qty: 1, unitCost: "450", unitPrice: "620.50" },
    { kind: "mano_obra", description: "Instalación y configuración", qty: 1, unitCost: "0", unitPrice: "150", taxable: false },
  ];

  beforeAll(async () => {
    const r = await http().post("/api/v1/leads/manual").send({ name: `TEST Proyecto ${stamp}`, company: "TEST Proyectos", email: `proy.${stamp}@test.vijor`, sector: "Logística" }).expect(201);
    leadId = r.body.id;
    const lead = await db.query.leads.findFirst({ where: eq(schema.leads.id, leadId) });
    expect(lead).toMatchObject({ consent: false, sector: "Logística", funnelStep: "por_contactar" });
  });

  it("previews and creates with totals from the domain", async () => {
    const p = await http().post("/api/v1/proposals/preview").send({ lines }).expect(201);
    expect(p.body).toMatchObject({ subtotal: "770.50", tax: "43.44", total: "813.94", costTotal: "450.00", marginPercent: "41.60", lowMargin: false });
    const c = await http().post(`/api/v1/leads/${leadId}/proposals`).set(asVendedora).send({ title: "Firewall para la sede", lines, paymentTerms: "50 % de anticipo" }).expect(201);
    id = c.body.id;
    expect(c.body.number).toMatch(/^PRO-\d{4}-\d{4}$/);
    expect(c.body.status).toBe("borrador");
    await http().post("/api/v1/proposals/preview").send({ lines: [{ ...lines[0], qty: 0 }] }).expect(400);
  });

  it("cannot be sent before approval, and only an admin approves", async () => {
    await http().post(`/api/v1/proposals/${id}/actions`).set(asVendedora).send({ action: "marcar_enviada" }).expect(409);
    await http().post(`/api/v1/proposals/${id}/actions`).set(asVendedora).send({ action: "enviar_a_aprobacion" }).expect(201);
    await http().put(`/api/v1/proposals/${id}`).set(asVendedora).send({ title: "x cambio", lines }).expect(409);
    await http().post(`/api/v1/proposals/${id}/actions`).set(asVendedora).send({ action: "aprobar" }).expect(403);
    await http().post(`/api/v1/proposals/${id}/actions`).send({ action: "devolver" }).expect(400);
    const back = await http().post(`/api/v1/proposals/${id}/actions`).send({ action: "devolver", note: "Sube el margen de la instalación" }).expect(201);
    expect(back.body).toMatchObject({ status: "borrador", reviewNote: "Sube el margen de la instalación" });
    await http()
      .put(`/api/v1/proposals/${id}`)
      .set(asVendedora)
      .send({ title: "Firewall para la sede", lines: [lines[0], { ...lines[1], unitPrice: "200" }] })
      .expect(200);
    await http().post(`/api/v1/proposals/${id}/actions`).set(asVendedora).send({ action: "enviar_a_aprobacion" }).expect(201);
    const ok = await http().post(`/api/v1/proposals/${id}/actions`).send({ action: "aprobar" }).expect(201);
    expect(ok.body).toMatchObject({ status: "aprobada", approvedBy: "dev", approvedByName: "Dev", total: "863.94" });
  });

  it("send stores the PDF (prices only, never costs) and counts as a touch", async () => {
    const draft = await http().get(`/api/v1/proposals/${id}/pdf`).expect(200);
    expect(draft.headers["content-disposition"]).toContain(".pdf");
    const sent = await http().post(`/api/v1/proposals/${id}/actions`).set(asVendedora).send({ action: "marcar_enviada" }).expect(201);
    expect(sent.body.status).toBe("enviada");
    expect(sent.body.pdfKey).toBe(`proposals/${id}/${sent.body.number}.pdf`);
    expect(stored.has(sent.body.pdfKey)).toBe(true);
    const html = rendered.at(-1)!;
    expect(html).toContain("FortiGate 40F");
    expect(html).toContain("$863.94");
    expect(html).not.toContain("450.00");
    expect(html).not.toContain("BORRADOR");
    const lead = await db.query.leads.findFirst({ where: eq(schema.leads.id, leadId) });
    expect(lead!.funnelStep).toBe("propuesta_enviada");
    const pdf = await http().get(`/api/v1/proposals/${id}/pdf`).expect(200);
    expect(pdf.headers["content-disposition"]).toContain(`${sent.body.number}.pdf`);
    const won = await http().post(`/api/v1/proposals/${id}/actions`).send({ action: "aceptar", note: "Firmó la orden" }).expect(201);
    expect(won.body.status).toBe("aceptada");
    const detail = await http().get(`/api/v1/leads/${leadId}`).expect(200);
    expect(detail.body.proposals[0]).toMatchObject({ id, status: "aceptada" });
    expect(detail.body.activities.some((a: { outcome: string }) => a.outcome === "propuesta_enviada")).toBe(true);
  });

  it("spam leaves every list, keeps the sender's mail out and can be undone", async () => {
    const email = `spam.${stamp}@test.vijor`;
    const r = await http().post("/api/v1/leads/manual").send({ name: `TEST Spam ${stamp}`, email }).expect(201);
    const id: string = r.body.id;
    await http().patch(`/api/v1/leads/${id}`).send({ stage: "spam" }).expect(200);
    const ids = (body: { id: string }[]) => body.map((l) => l.id);
    expect(ids((await http().get(`/api/v1/leads?q=${stamp}&limit=200`).expect(200)).body)).not.toContain(id);
    expect(ids((await http().get(`/api/v1/leads?stage=spam&q=${stamp}&limit=200`).expect(200)).body)).toContain(id);
    // new mail from that sender (any case) opens no lead and lands on no timeline
    const pipeline = app.get(PipelineService);
    await db.transaction((tx) => pipeline.applyEmailInbound(tx as never, { messageId: `m-${stamp}`, from: email.toUpperCase(), subject: "oferta", text: "x", receivedAt: new Date().toISOString() }));
    const same = await db.select({ id: schema.leads.id }).from(schema.leads).where(sql`lower(${schema.leads.email}) = ${email}`);
    expect(same).toHaveLength(1);
    const mail = await db.select().from(schema.leadEvents).where(and(eq(schema.leadEvents.leadId, id), eq(schema.leadEvents.kind, "correo_recibido")));
    expect(mail).toHaveLength(0);
    // "No es spam": back in the pipeline
    await http().patch(`/api/v1/leads/${id}`).send({ stage: "nuevo" }).expect(200);
    expect(ids((await http().get(`/api/v1/leads?q=${stamp}&limit=200`).expect(200)).body)).toContain(id);
  });
});
