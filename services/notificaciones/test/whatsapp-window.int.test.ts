import "reflect-metadata";
import type { INestApplication } from "@nestjs/common";
import { DB, type Database, ENV, LOGGER, type Logger, OutboxWriter, bootstrapService, loadEnv, outbox } from "@vijor/service-kit";
import { and, desc, eq, gte, inArray, isNull, like, or , sql } from "drizzle-orm";
import { v7 as uuidv7 } from "uuid";
import { afterAll, beforeAll, describe, expect, it } from "vitest";

import { type NotifTx, NotifyService } from "../src/application/notify.service.js";
import { OUT_OF_WINDOW_NO_TEMPLATE, type TemplateButtonParams, WA_PARAM_EMPTY, WA_TEMPLATE_LANGUAGE, replyExcerpt } from "../src/domain/whatsapp.js";
import type { EmailAdapter, NotificacionesEnv, SendResult, WhatsappAdapter } from "../src/infrastructure/adapters.js";
import * as schema from "../src/infrastructure/db/index.js";

/**
 * Real WhatsApp (2026-11-10): the dispatcher's decision reads Meta's 24-hour window from `messages` (an inbound row of
 * the number, `at ≥ now − 24 h`) — free text inside it, the Meta template outside it, `failed
 * fuera_de_ventana_sin_plantilla` for a code without a template; `firma_otp` always goes as the AUTHENTICATION
 * template. Simulated adapters for the decision (`whatsappDeliveryOf`), stubbed real adapters for the dispatch. Shared
 * dev database: TEST data by address, the run's outbox rows marked published in afterAll (service stopped meanwhile).
 */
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

const PHONE = "50769990002";
const RUN = String(Date.now()).slice(-6);
const H = 60 * 60 * 1000;
const testStart = new Date();

let app: INestApplication;
let db: Database<typeof schema>;
let notify: NotifyService;
let inboundId: string;
const dedupeKeys: string[] = [];

const inTx = <T>(fn: (t: NotifTx) => Promise<T>): Promise<T> => notify.inTransaction(fn);
const row = async (id: string) => (await db.select().from(schema.messages).where(eq(schema.messages.id, id)))[0];

/** The dev database is shared: never "the last outbox row"; filter by subject and payload. */
async function lastEvent(subject: string, match: (payload: Record<string, unknown>) => boolean) {
  const rows = await db.select().from(outbox).where(eq(outbox.subject, subject)).orderBy(desc(outbox.occurredAt)).limit(50);
  return rows.find((r) => match((r.envelope as { payload: Record<string, unknown> }).payload));
}

async function queue(templateCode: string, variables: Record<string, string | number>): Promise<string> {
  const key = `TEST-wa-${templateCode}-${uuidv7()}`;
  dedupeKeys.push(key);
  return authorized(await inTx((t) => notify.queue(t, { channel: "whatsapp", to: PHONE, templateCode, variables, dedupeKey: key })));
}

/** Not authorized: the row as the notifiers leave it. */
async function queueFirstContact(templateCode: string, variables: Record<string, string | number>): Promise<string> {
  const key = `TEST-wa-${templateCode}-${uuidv7()}`;
  dedupeKeys.push(key);
  return inTx((t) => notify.queue(t, { channel: "whatsapp", to: PHONE, templateCode, variables, dedupeKey: key }));
}

/** Pablo's rule (2026-12-13): a first contact leaves only once an admin authorized it; these tests start from there. */
async function authorized(id: string): Promise<string> {
  await db.execute(sql`update messages set variables = coalesce(variables, '{}'::jsonb) || jsonb_build_object('waApprovedAt', now()::text) where id = ${id}`);
  return id;
}

/** The customer's last WhatsApp to the business number, `at` the given instant (the window the dispatcher reads). */
async function setInboundAt(at: Date): Promise<void> {
  await db.update(schema.messages).set({ at }).where(eq(schema.messages.id, inboundId));
}

beforeAll(async () => {
  const env = loadEnv();
  const { AppModule } = await import("../src/app.module.js");
  app = await bootstrapService({ module: AppModule, env, openapi: { title: "test", description: "" }, listen: false });
  db = app.get<Database<typeof schema>>(DB);
  notify = app.get(NotifyService);
  await inTx((tx) => notify.upsertAccountRm(tx, { accountId: uuidv7(), company: `TEST Ventana ${RUN}`, whatsapp: PHONE, contacts: [{ name: "Ana Ventana" }] }));
  // one inbound row of the number; each case moves its `at`
  inboundId = uuidv7();
  await db.insert(schema.messages).values({
    id: inboundId,
    direction: "in",
    channel: "whatsapp",
    toAddr: "vijor",
    fromAddr: PHONE,
    body: "TEST hola",
    status: "received",
    providerId: `TEST-wamid-${RUN}`,
    correlation: {},
    at: new Date(Date.now() - 25 * H),
  });
});

afterAll(async () => {
  await db.delete(schema.messages).where(or(eq(schema.messages.toAddr, PHONE), eq(schema.messages.fromAddr, PHONE), inArray(schema.messages.dedupeKey, dedupeKeys.length ? dedupeKeys : ["-"])));
  await db.delete(schema.conversations).where(eq(schema.conversations.waId, PHONE));
  await db.delete(schema.accountRm).where(like(schema.accountRm.company, "TEST Ventana %"));
  await db.update(outbox).set({ publishedAt: new Date() }).where(and(isNull(outbox.publishedAt), gte(outbox.occurredAt, testStart)));
  await app.close();
});

describe("the decision reads the 24-hour window from messages (whatsappDeliveryOf)", () => {
  it("W1 no recent inbound → the Meta template with the params in order of appearance; an empty segment → '—'", async () => {
    const id = await queue("ticket_abierto", { name: "Ana Ventana", number: `TK-2026-${RUN}`, hoursNote: "" });
    const m = await row(id);
    expect(m).toMatchObject({ status: "queued", toAddr: PHONE });
    await expect(notify.whatsappDeliveryOf(m!)).resolves.toEqual({
      kind: "template",
      name: "vijor_ticket_abierto",
      language: WA_TEMPLATE_LANGUAGE,
      params: ["Ana Ventana", `TK-2026-${RUN}`, WA_PARAM_EMPTY],
      buttons: [],
    });
  });

  it("W2 an inbound of the number 1 h ago → free text; moved to 25 h ago → the template again; exactly inside the edge → text", async () => {
    const id = await queue("ticket_abierto", { name: "Ana Ventana", number: `TK-2026-${RUN}`, hoursNote: "" });
    const m = (await row(id))!;
    await setInboundAt(new Date(Date.now() - H));
    await expect(notify.whatsappDeliveryOf(m)).resolves.toEqual({ kind: "text" });
    await setInboundAt(new Date(Date.now() - 25 * H));
    await expect(notify.whatsappDeliveryOf(m)).resolves.toMatchObject({ kind: "template", name: "vijor_ticket_abierto" });
    const now = new Date();
    await setInboundAt(new Date(now.getTime() - 24 * H + 60_000));
    await expect(notify.whatsappDeliveryOf(m, now)).resolves.toEqual({ kind: "text" });
    await setInboundAt(new Date(now.getTime() - 24 * H - 60_000));
    await expect(notify.whatsappDeliveryOf(m, now)).resolves.toMatchObject({ kind: "template" });
  });

  it("W3 a code without a Meta template: text inside the window, failed fuera_de_ventana_sin_plantilla outside it", async () => {
    const id = await queue("ticket_escalado", { number: `TK-2026-${RUN}`, company: `TEST Ventana ${RUN}`, priority: "alta", elapsed: 60, level: 60, due: "mañana", subject: "x", assignee: "y", link: "http://localhost:3101/tickets/x" });
    const m = (await row(id))!;
    await setInboundAt(new Date(Date.now() - 25 * H));
    await expect(notify.whatsappDeliveryOf(m)).resolves.toEqual({ kind: "failed", reason: OUT_OF_WINDOW_NO_TEMPLATE });
    await setInboundAt(new Date(Date.now() - H));
    await expect(notify.whatsappDeliveryOf(m)).resolves.toEqual({ kind: "text" });
  });

  it("W4 firma_otp → the AUTHENTICATION template with the copy-code button, inside and outside the window", async () => {
    const id = await queue("firma_otp", { code: "483920" });
    const m = (await row(id))!;
    const expected = { kind: "template", name: "vijor_firma_otp", language: "es", params: ["483920"], buttons: [{ subType: "url", index: 0, params: ["483920"] }] };
    await setInboundAt(new Date(Date.now() - H));
    await expect(notify.whatsappDeliveryOf(m)).resolves.toEqual(expected);
    await setInboundAt(new Date(Date.now() - 25 * H));
    await expect(notify.whatsappDeliveryOf(m)).resolves.toEqual(expected);
  });

  it("W5 ticket_respuesta outside the window → the fixed notice with the 120-character excerpt, never the whole reply", async () => {
    const reply = `Hola, Ana:\nya reiniciamos el servidor de correo y volvió a funcionar.\n\nAvísanos si sigue fallando. Mañana pasamos a revisar el cableado de la oficina ${RUN}.`;
    const id = await queue("ticket_respuesta", { body: reply, agent: "Carla Soporte", number: `TK-2026-${RUN}`, name: "Ana Ventana", excerpt: replyExcerpt(reply) });
    const m = (await row(id))!;
    expect(m.body).toBe(`${reply}\n\n— Carla Soporte, Vijor Networks · ticket TK-2026-${RUN}`);
    await setInboundAt(new Date(Date.now() - 25 * H));
    const d = await notify.whatsappDeliveryOf(m);
    expect(d).toMatchObject({ kind: "template", name: "vijor_ticket_respuesta", params: ["Ana Ventana", "Carla Soporte", `TK-2026-${RUN}`, expect.stringMatching(/^Hola, Ana: ya reiniciamos .*…$/)] });
    expect((d as { params: string[] }).params[3]?.length).toBe(120);
    expect(JSON.stringify(d)).not.toContain("cableado");
    await setInboundAt(new Date(Date.now() - H));
    await expect(notify.whatsappDeliveryOf(m)).resolves.toEqual({ kind: "text" });
  });
});

describe("real-mode dispatch with stubbed adapters", () => {
  interface Call {
    kind: "text" | "template";
    args: unknown[];
  }
  const calls: Call[] = [];
  let real: NotifyService;

  beforeAll(() => {
    const env = app.get<NotificacionesEnv>(ENV);
    const realEnv: NotificacionesEnv = { ...env, WHATSAPP_MODE: "real", EMAIL_MODE: "real" };
    const ok = (prefix: string): SendResult => ({ providerId: `${prefix}-${uuidv7()}`, simulated: false });
    const wa = {
      simulated: false,
      sendText: (to: string, body: string) => {
        calls.push({ kind: "text", args: [to, body] });
        return Promise.resolve(ok("stub-wa"));
      },
      sendTemplate: (to: string, name: string, language: string, params: string[], buttons?: TemplateButtonParams[]) => {
        calls.push({ kind: "template", args: [to, name, language, params, buttons] });
        return Promise.resolve(ok("stub-wat"));
      },
    } as unknown as WhatsappAdapter;
    const mail = { simulated: false, send: () => Promise.resolve(ok("stub-mail")) } as unknown as EmailAdapter;
    real = new NotifyService(db, app.get(OutboxWriter), app.get<Logger>(LOGGER), realEnv, wa, mail);
  });

  it("R1 outside the window a code with a Meta name → sendTemplate(name, es, params, []); row sent + mensaje.enviado", async () => {
    await setInboundAt(new Date(Date.now() - 25 * H));
    // Pablo's rule: Vijor writing first (no message from the customer in 24 h) is held until an admin authorizes it
    await setInboundAt(new Date(Date.now() - 25 * 60 * 60 * 1000));
    const heldId = await queueFirstContact("ticket_abierto", { name: "Ana Ventana", number: `TK-2026-${RUN}`, hoursNote: "" });
    await real.tick([heldId]);
    const [heldRow] = await db.select().from(schema.messages).where(eq(schema.messages.id, heldId));
    expect(heldRow).toMatchObject({ status: "held", error: "primer_contacto_por_autorizar", providerId: null });
    expect(await real.authorizeHeld(heldId, "test-admin")).toBe(true);
    await real.tick([heldId]);
    expect((await db.select().from(schema.messages).where(eq(schema.messages.id, heldId)))[0]?.status).toBe("sent");
    expect(await real.discardHeld(heldId, "test-admin")).toBe(false);
    calls.length = 0;
    const id = await queue("ticket_abierto", { name: "Ana Ventana", number: `TK-2026-${RUN}`, hoursNote: "" });
    calls.length = 0;
    await real.tick([id]);
    expect(calls).toEqual([{ kind: "template", args: [PHONE, "vijor_ticket_abierto", "es", ["Ana Ventana", `TK-2026-${RUN}`, "—"], []] }]);
    expect(await row(id)).toMatchObject({ status: "sent", attempts: 1 });
    expect(await lastEvent("notificaciones.mensaje.enviado.v1", (p) => p["messageId"] === id)).toBeDefined();
  });

  it("R2 outside the window a code without a Meta name → nothing sent, failed fuera_de_ventana_sin_plantilla, mensaje.fallido, no retry", async () => {
    await setInboundAt(new Date(Date.now() - 25 * H));
    const id = await queue("ticket_escalado", { number: `TK-2026-${RUN}`, company: "x", priority: "alta", elapsed: 60, level: 60, due: "mañana", subject: "x", assignee: "y", link: "http://localhost:3101/tickets/x" });
    calls.length = 0;
    await real.tick([id]);
    expect(calls).toEqual([]);
    expect(await row(id)).toMatchObject({ status: "failed", error: OUT_OF_WINDOW_NO_TEMPLATE, attempts: 1 });
    const ev = await lastEvent("notificaciones.mensaje.fallido.v1", (p) => p["messageId"] === id);
    expect((ev?.envelope as { payload: { error: string } } | undefined)?.payload.error).toBe("fuera_de_ventana_sin_plantilla");
    // a later pass never picks it up again
    await real.tick([id]);
    expect(calls).toEqual([]);
    expect(await row(id)).toMatchObject({ status: "failed", attempts: 1 });
  });

  it("R3 inside the window → sendText with the rendered body, also for a code with a Meta name", async () => {
    await setInboundAt(new Date(Date.now() - H));
    const id = await queue("ticket_abierto", { name: "Ana Ventana", number: `TK-2026-${RUN}`, hoursNote: "" });
    calls.length = 0;
    await real.tick([id]);
    expect(calls).toEqual([{ kind: "text", args: [PHONE, (await row(id))?.body] }]);
    expect(await row(id)).toMatchObject({ status: "sent" });
  });

  it("R4 firma_otp inside the window still goes as the AUTHENTICATION template with the copy-code button", async () => {
    await setInboundAt(new Date(Date.now() - H));
    const id = await queue("firma_otp", { code: "654321" });
    calls.length = 0;
    await real.tick([id]);
    expect(calls).toEqual([{ kind: "template", args: [PHONE, "vijor_firma_otp", "es", ["654321"], [{ subType: "url", index: 0, params: ["654321"] }]] }]);
    expect(await row(id)).toMatchObject({ status: "sent" });
  });
});
