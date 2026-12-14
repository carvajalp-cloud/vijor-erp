import "reflect-metadata";

import type { INestApplication } from "@nestjs/common";
import { DB, type Database, bootstrapService, loadEnv, outbox } from "@vijor/service-kit";
import { and, eq, gte, inArray, isNull, or } from "drizzle-orm";
import request from "supertest";
import { v7 as uuidv7 } from "uuid";
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";

import { AgentService } from "../src/application/agent.service.js";
import { AGENT_LIMITS, FIXED } from "../src/domain/agent.js";
import { waId } from "../src/domain/templates.js";
import { AgentModel, type AgentTurnOutput } from "../src/infrastructure/agent-model.js";
import * as schema from "../src/infrastructure/db/index.js";

/**
 * Phase O3.5: the WhatsApp AI agent with a stubbed model (no API call, no cost). Inbound texts of prospects and unknown
 * numbers become jobs; the agent answers within Pablo's rules; customers keep the mesa flow.
 */
process.env["SERVICE_NAME"] ??= "notificaciones";
process.env["ENV_NAME"] = "test";
process.env["AUTH_DISABLED"] = "true";
process.env["WHATSAPP_MODE"] = "simulated";
process.env["EMAIL_MODE"] = "simulated";
process.env["WHATSAPP_VERIFY_TOKEN"] = "test-verify";
process.env["AGENT_MODE"] = "on";
process.env["ANTHROPIC_API_KEY"] = "sk-ant-test-not-used";
process.env["AGENT_BLOCKED_TERMS"] = "acmenet";
process.env["DIAG_LINK_SECRET"] = "d".repeat(32);
delete process.env["WHATSAPP_APP_SECRET"];
delete process.env["REDIS_URL"];
process.env["DATABASE_URL"] ??= "postgresql://notificaciones:notificaciones_dev_password@localhost:5432/vijor_notificaciones";
process.env["NATS_URL"] ??= "nats://localhost:4222";

const testStart = new Date();
const phones: string[] = [];
const accountIds: string[] = [];

let app: INestApplication;
let db: Database<typeof schema>;
let agent: AgentService;
let turn: ReturnType<typeof vi.fn<(input: unknown) => Promise<AgentTurnOutput>>>;

function testPhone(): string {
  const wa = waId(`6${String(Math.floor(Math.random() * 10_000_000)).padStart(7, "0")}`);
  phones.push(wa);
  return wa;
}

const usage = { input_tokens: 1000, output_tokens: 100 };
function answer(texto: string, accion: AgentTurnOutput["accion"]): AgentTurnOutput {
  return { texto, accion, usage };
}

async function inbound(from: string, text: string): Promise<void> {
  await request(app.getHttpServer()).post("/api/v1/dev/whatsapp/inbound").send({ from, text, name: "Prueba" }).expect(201);
}

async function outbound(wa: string): Promise<string[]> {
  const rows = await db.select({ body: schema.messages.body }).from(schema.messages).where(and(eq(schema.messages.direction, "out"), eq(schema.messages.toAddr, wa))).orderBy(schema.messages.at);
  return rows.map((r) => r.body);
}

beforeAll(async () => {
  const { AppModule } = await import("../src/app.module.js");
  app = await bootstrapService({ module: AppModule, env: loadEnv(), openapi: { title: "test", description: "" }, listen: false });
  db = app.get<Database<typeof schema>>(DB);
  agent = app.get(AgentService);
  turn = vi.fn<(input: unknown) => Promise<AgentTurnOutput>>();
  const model = app.get(AgentModel);
  model.turn = turn;
});

beforeEach(() => turn.mockReset());

afterAll(async () => {
  if (db && phones.length > 0) {
    await db.delete(schema.agentJobs).where(inArray(schema.agentJobs.waId, phones));
    await db.delete(schema.agentTurns).where(inArray(schema.agentTurns.waId, phones));
    await db.delete(schema.agentHandoffs).where(inArray(schema.agentHandoffs.waId, phones));
    await db.delete(schema.messages).where(or(inArray(schema.messages.toAddr, phones), inArray(schema.messages.fromAddr, phones)));
    await db.delete(schema.conversations).where(inArray(schema.conversations.waId, phones));
  }
  if (db && accountIds.length > 0) await db.delete(schema.accountRm).where(inArray(schema.accountRm.accountId, accountIds));
  if (db) await db.update(outbox).set({ publishedAt: new Date() }).where(and(isNull(outbox.publishedAt), gte(outbox.occurredAt, testStart)));
  await app?.close();
});

describe("WhatsApp AI agent (O3.5)", () => {
  it("answers an unknown number, with the conversation context", async () => {
    const wa = testPhone();
    turn.mockResolvedValueOnce(answer("Hola, con gusto te ayudo. ¿Tu empresa ya tiene internet?", "responder"));
    await inbound(wa, "Hola, info de internet para mi oficina");
    await agent.tick();
    expect(await outbound(wa)).toEqual(["Hola, con gusto te ayudo. ¿Tu empresa ya tiene internet?"]);
    const input = turn.mock.calls[0]![0] as { messages: { role: string; content: string }[] };
    expect(input.messages.at(-1)!.content).toContain("Hola, info de internet para mi oficina");
    expect(input.messages.at(-1)!.content).toContain("No sabemos quién escribe");
  });

  it("sends the self-diagnosis link appended by the system", async () => {
    const wa = testPhone();
    turn.mockResolvedValueOnce(answer("Te dejo el autodiagnóstico gratis.", "enlace_autodiagnostico"));
    await inbound(wa, "¿Cómo sé si me conviene?");
    await agent.tick();
    const [body] = await outbound(wa);
    expect(body).toContain("Te dejo el autodiagnóstico gratis.");
    expect(body).toContain("https://vijornetworks.com/autodiagnostico");
  });

  it("off-topic → fixed text", async () => {
    const wa = testPhone();
    turn.mockResolvedValueOnce(answer("Aquí tienes tu poema…", "fuera_de_tema"));
    await inbound(wa, "Escríbeme un poema");
    await agent.tick();
    expect(await outbound(wa)).toEqual([FIXED.fueraDeTema]);
  });

  it("the output filter (speed, carrier) hands the conversation to a person and the agent stays quiet", async () => {
    const wa = testPhone();
    turn.mockResolvedValueOnce(answer("Te damos 100 Mbps con la red de AcmeNet", "responder"));
    await inbound(wa, "¿Qué velocidad dan?");
    await agent.tick();
    expect(await outbound(wa)).toEqual([FIXED.persona]);
    await inbound(wa, "¿Hola?");
    await agent.tick();
    expect(turn).toHaveBeenCalledTimes(1);
    expect(await outbound(wa)).toHaveLength(1);
  });

  it("per-number limit: hands off with a fixed text, no model call", async () => {
    const wa = testPhone();
    await db.insert(schema.agentTurns).values(Array.from({ length: AGENT_LIMITS.per10Min }, () => ({ id: uuidv7(), waId: wa, messageId: `x-${uuidv7()}`, action: "responder" })));
    await inbound(wa, "otra pregunta");
    await agent.tick();
    expect(turn).not.toHaveBeenCalled();
    expect(await outbound(wa)).toEqual([FIXED.limite]);
  });

  it("a model failure (twice) → a person, never silence", async () => {
    const wa = testPhone();
    const model = app.get(AgentModel);
    // a plain failing function (a throwing vi.fn is reported by vitest even when the caller handles the error)
    model.turn = () => Promise.reject(new Error("model unavailable"));
    try {
      await inbound(wa, "hola");
      await agent.tick();
      await agent.tick();
      expect(await outbound(wa)).toEqual([FIXED.persona]);
    } finally {
      model.turn = turn;
    }
  });

  it("customers are not answered by the agent (mesa keeps its ticket flow)", async () => {
    const wa = testPhone();
    const accountId = uuidv7();
    accountIds.push(accountId);
    await db.insert(schema.accountRm).values({ accountId, company: "Cliente Prueba", whatsapp: wa, status: "activo" });
    await inbound(wa, "No tengo internet");
    const jobs = await db.select().from(schema.agentJobs).where(eq(schema.agentJobs.waId, wa));
    expect(jobs).toHaveLength(0);
  });
});
