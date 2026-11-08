import "reflect-metadata";

import { type CallHandler, type ExecutionContext, StreamableFile } from "@nestjs/common";
import { Reflector } from "@nestjs/core";
import type { CustomerDataAccess } from "@vijor/events";
import { lastValueFrom, of, throwError } from "rxjs";
import { describe, expect, it, vi } from "vitest";

import type { AuthUser } from "../auth/jwt.js";
import type { Database } from "../db/database.js";
import type { BaseEnv } from "../env.js";
import { OutboxWriter } from "../events/outbox.js";
import type { Logger } from "../logger.js";

import {
  ACCESS_THROTTLE_MS,
  type AccessInput,
  AccessLogInterceptor,
  AccessRecorder,
  type AccessSink,
  accessActorOf,
  CustomerData,
  type CustomerDataOptions,
  OutboxAccessSink,
} from "./access-log.js";

const ACC = "018f3b1e-6f2a-7c2b-9a7e-0f3c2e8a1b2f";
const OTHER = "018f3b1e-6f2a-7c2b-9a7e-0f3c2e8a1b30";
const TK = "018f3b1e-6f2a-7c2b-9a7e-0f3c2e8a1b2e";
const STAFF: AuthUser = { sub: "kc-staff-1", name: "Ana Soporte", email: "ana@vijor.test", roles: ["coordinador"], clientId: "erp", viaToken: true };
const CUSTOMER: AuthUser = { sub: "kc-portal-1", name: "Cliente Demo", roles: ["cliente"], accountId: ACC, clientId: "portal" };
const DEV: AuthUser = { sub: "dev", name: "Dev", roles: ["admin"] };

function makeLog() {
  return { info: vi.fn(), warn: vi.fn(), error: vi.fn(), debug: vi.fn() } as unknown as Logger & { warn: ReturnType<typeof vi.fn> };
}

class MemorySink implements AccessSink {
  readonly rows: CustomerDataAccess[] = [];
  fail = false;
  write(access: CustomerDataAccess): Promise<void> {
    if (this.fail) return Promise.reject(new Error("db down"));
    this.rows.push(access);
    return Promise.resolve();
  }
}

describe("accessActorOf", () => {
  it("no user → null; the dev admin is staff via api", () => {
    expect(accessActorOf(undefined)).toBeNull();
    expect(accessActorOf(DEV)).toEqual({ kind: "staff", sub: "dev", name: "Dev", app: "api" });
  });

  it("cliente only with an account and no staff role; app from the token client", () => {
    expect(accessActorOf(CUSTOMER)).toEqual({ kind: "cliente", sub: "kc-portal-1", name: "Cliente Demo", app: "portal" });
    expect(accessActorOf(STAFF)).toEqual({ kind: "staff", sub: "kc-staff-1", name: "Ana Soporte", email: "ana@vijor.test", app: "erp" });
    expect(accessActorOf({ ...CUSTOMER, roles: ["cliente", "admin"] })?.kind).toBe("staff");
    expect(accessActorOf({ sub: "c", roles: ["cliente"] })?.kind).toBe("staff");
    expect(accessActorOf({ sub: "t", roles: ["tecnico"], clientId: "tecnico" })?.app).toBe("tecnico");
    expect(accessActorOf({ sub: "w", roles: ["ventas"], clientId: "web", email: "no-es-correo" })).toEqual({ kind: "staff", sub: "w", app: "api" });
  });
});

describe("AccessRecorder", () => {
  const input: AccessInput = { accountId: ACC, resource: "ticket", resourceId: TK, resourceLabel: "TK-2026-0042", action: "consulta" };

  it("writes a valid access and throttles the same key for 10 minutes", async () => {
    let now = Date.parse("2026-11-07T12:00:00.000Z");
    const sink = new MemorySink();
    const rec = new AccessRecorder(sink, makeLog(), () => now);
    await rec.record(STAFF, input);
    await rec.record(STAFF, input);
    expect(sink.rows).toHaveLength(1);
    expect(sink.rows[0]).toMatchObject({ accountId: ACC, resource: "ticket", resourceId: TK, resourceLabel: "TK-2026-0042", action: "consulta", at: "2026-11-07T12:00:00.000Z", actor: { kind: "staff", app: "erp" } });
    expect(sink.rows[0]?.accessId).toMatch(/^[0-9a-f-]{36}$/);
    now += ACCESS_THROTTLE_MS - 1;
    await rec.record(STAFF, input);
    expect(sink.rows).toHaveLength(1);
    now += 1;
    await rec.record(STAFF, input);
    expect(sink.rows).toHaveLength(2);
  });

  it("another actor, account, resource id or action is another key", async () => {
    const sink = new MemorySink();
    const rec = new AccessRecorder(sink, makeLog(), () => 0);
    await rec.record(STAFF, input);
    await rec.record(CUSTOMER, input);
    await rec.record(STAFF, { ...input, accountId: OTHER });
    await rec.record(STAFF, { ...input, resourceId: undefined });
    await rec.record(STAFF, { ...input, action: "descarga" });
    expect(sink.rows).toHaveLength(5);
    expect(rec.size).toBe(5);
  });

  it("no user or an account that is not a uuid → nothing recorded", async () => {
    const sink = new MemorySink();
    const rec = new AccessRecorder(sink, makeLog());
    await rec.record(undefined, input);
    await rec.record(STAFF, { ...input, accountId: "acc-1" });
    expect(sink.rows).toHaveLength(0);
  });

  it("a sink error is swallowed (warn) and the key is released for the next read", async () => {
    const sink = new MemorySink();
    sink.fail = true;
    const log = makeLog();
    const rec = new AccessRecorder(sink, log, () => 0);
    await expect(rec.record(STAFF, input)).resolves.toBeUndefined();
    expect(log.warn).toHaveBeenCalledWith(expect.objectContaining({ err: expect.any(Error) as unknown }), "access not recorded");
    sink.fail = false;
    await rec.record(STAFF, input);
    expect(sink.rows).toHaveLength(1);
  });

  it("keeps at most 10 000 throttle keys (oldest evicted)", async () => {
    const sink = new MemorySink();
    const rec = new AccessRecorder(sink, makeLog(), () => 0);
    for (let i = 0; i < 10_005; i++) await rec.record(STAFF, { ...input, resourceId: `id-${i}` });
    expect(rec.size).toBe(10_000);
    await rec.record(STAFF, { ...input, resourceId: "id-0" });
    expect(sink.rows).toHaveLength(10_006);
  });
});

function handlerWith(opts?: CustomerDataOptions): () => void {
  const handler = () => undefined;
  if (opts) CustomerData(opts)({}, "handler", { value: handler });
  return handler;
}

function ctxFor(req: Record<string, unknown>, handler: () => void): ExecutionContext {
  return {
    getHandler: () => handler,
    getClass: () => class FakeController {},
    getType: () => "http",
    switchToHttp: () => ({ getRequest: () => req }),
  } as unknown as ExecutionContext;
}

async function run(opts: CustomerDataOptions | undefined, req: Record<string, unknown>, result: unknown) {
  const record = vi.fn((_u: AuthUser | undefined, _i: AccessInput) => Promise.resolve());
  const interceptor = new AccessLogInterceptor(new Reflector(), { record } as unknown as AccessRecorder);
  const next: CallHandler = { handle: () => of(result) };
  const answer = await lastValueFrom(interceptor.intercept(ctxFor({ method: "GET", params: {}, query: {}, ...req }, handlerWith(opts)), next));
  return { answer, record };
}

describe("AccessLogInterceptor", () => {
  it("does nothing for a handler without @CustomerData", async () => {
    const { answer, record } = await run(undefined, { user: STAFF, params: { id: ACC } }, { ok: true });
    expect(answer).toEqual({ ok: true });
    expect(record).not.toHaveBeenCalled();
  });

  it("param:id account + param id + result label", async () => {
    const { record } = await run({ resource: "cuenta", account: "param:id", id: "param:id", label: "company" }, { user: STAFF, params: { id: ACC } }, { id: ACC, company: "Cliente Demo SA" });
    expect(record).toHaveBeenCalledWith(STAFF, { accountId: ACC, resource: "cuenta", resourceId: ACC, resourceLabel: "Cliente Demo SA", action: "consulta" });
  });

  it("query:accountId; a list without the filter records nothing", async () => {
    const opts: CustomerDataOptions = { resource: "mensajes", account: "query:accountId" };
    const a = await run(opts, { user: STAFF, query: { accountId: ACC } }, [{ id: 1 }]);
    expect(a.record).toHaveBeenCalledWith(STAFF, expect.objectContaining({ accountId: ACC, resource: "mensajes", action: "consulta" }));
    const b = await run(opts, { user: STAFF, query: {} }, [{ id: 1 }]);
    expect(b.record).not.toHaveBeenCalled();
  });

  it("result: a plain object gives accountId, id and label; an array or a file gives nothing", async () => {
    const opts: CustomerDataOptions = { resource: "ticket", account: "result", id: "result", label: "number" };
    const a = await run(opts, { user: STAFF }, { id: TK, accountId: ACC, number: "TK-2026-0042" });
    expect(a.record).toHaveBeenCalledWith(STAFF, { accountId: ACC, resource: "ticket", resourceId: TK, resourceLabel: "TK-2026-0042", action: "consulta" });
    const b = await run(opts, { user: STAFF }, [{ id: TK, accountId: ACC }]);
    expect(b.record).not.toHaveBeenCalled();
    const c = await run(opts, { user: STAFF }, new StreamableFile(Buffer.from("%PDF")));
    expect(c.record).not.toHaveBeenCalled();
    const d = await run(opts, { user: STAFF }, { id: TK, accountId: "no-uuid" });
    expect(d.record).not.toHaveBeenCalled();
  });

  it("portal: the signed-in customer's account; a staff user records nothing; POST defaults to cambio; explicit action wins", async () => {
    const a = await run({ resource: "facturas", account: "portal" }, { user: CUSTOMER }, [{ id: 1 }]);
    expect(a.record).toHaveBeenCalledWith(CUSTOMER, expect.objectContaining({ accountId: ACC, resource: "facturas", action: "consulta" }));
    const b = await run({ resource: "facturas", account: "portal" }, { user: DEV }, []);
    expect(b.record).not.toHaveBeenCalled();
    const c = await run({ resource: "microsoft_365", account: "portal" }, { user: CUSTOMER, method: "POST" }, { change: 1 });
    expect(c.record).toHaveBeenCalledWith(CUSTOMER, expect.objectContaining({ action: "cambio" }));
    const d = await run({ resource: "factura", account: "portal", id: "param:id", action: "descarga" }, { user: CUSTOMER, params: { id: "inv-1" } }, new StreamableFile(Buffer.from("%PDF")));
    expect(d.record).toHaveBeenCalledWith(CUSTOMER, expect.objectContaining({ resource: "factura", resourceId: "inv-1", action: "descarga" }));
  });

  it("an error from the handler records nothing", async () => {
    const record = vi.fn(() => Promise.resolve());
    const interceptor = new AccessLogInterceptor(new Reflector(), { record } as unknown as AccessRecorder);
    const next: CallHandler = { handle: () => throwError(() => new Error("boom")) };
    await expect(lastValueFrom(interceptor.intercept(ctxFor({ method: "GET", params: { id: ACC }, user: STAFF }, handlerWith({ resource: "cuenta", account: "param:id" })), next))).rejects.toThrow("boom");
    expect(record).not.toHaveBeenCalled();
  });
});

describe("OutboxAccessSink", () => {
  function fakeDb() {
    const rows: { subject: string; envelope: { payload: unknown; producer: string } }[] = [];
    const db = { insert: () => ({ values: (v: (typeof rows)[number]) => { rows.push(v); return Promise.resolve(); } }) } as unknown as Database;
    return { db, rows };
  }
  const access: CustomerDataAccess = {
    accessId: "018f3b1e-6f2a-7c2b-9a7e-0f3c2e8a1b60",
    accountId: ACC,
    actor: { kind: "staff", sub: "kc-staff-1", app: "erp" },
    resource: "ticket",
    resourceId: TK,
    action: "consulta",
    at: "2026-11-07T12:00:00.000Z",
  };

  it("SERVICE_NAME mesa → one mesa.consulta.registrada.v1 outbox row with the access as payload", async () => {
    const { db, rows } = fakeDb();
    const env = { SERVICE_NAME: "mesa", TENANT_ID: "vijor" } as BaseEnv;
    await new OutboxAccessSink(db, new OutboxWriter(env), env).write(access);
    expect(rows).toHaveLength(1);
    expect(rows[0]?.subject).toBe("mesa.consulta.registrada.v1");
    expect(rows[0]?.envelope.producer).toBe("mesa");
    expect(rows[0]?.envelope.payload).toEqual(access);
  });

  it("SERVICE_NAME ventas (no such event) → no-op", async () => {
    const { db, rows } = fakeDb();
    const env = { SERVICE_NAME: "ventas", TENANT_ID: "vijor" } as BaseEnv;
    await new OutboxAccessSink(db, new OutboxWriter(env), env).write(access);
    expect(rows).toHaveLength(0);
  });
});
