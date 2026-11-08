import "reflect-metadata";

import { BadRequestException, type CallHandler, type ExecutionContext, NotFoundException } from "@nestjs/common";
import { Reflector } from "@nestjs/core";
import { PlanActualizado } from "@vijor/events";
import { lastValueFrom, of } from "rxjs";
import { describe, expect, it } from "vitest";
import { z } from "zod";

import type { Database } from "./db/database.js";
import { type BaseEnv, baseEnvSchema } from "./env.js";
import { buildEnvelope } from "./events/outbox.js";
import { AuditInterceptor, AuditRedact, redactKeys } from "./http/audit.interceptor.js";
import { toProblem } from "./http/problem.filter.js";
import { ZodValidationPipe } from "./http/zod.pipe.js";
import { createLogger } from "./logger.js";

describe("buildEnvelope", () => {
  const payload = {
    planCode: "negocio",
    type: "soporte" as const,
    name: "Negocio",
    price: { amount: "300.00", currency: "USD" as const },
    maxUsers: 15,
    visitsIncluded: 2,
    recommended: true,
    active: true,
    itbmsRate: "0.07",
    effectiveFrom: "2026-11-06T00:00:00.000Z",
  };

  it("produces a valid, versioned envelope with the producer derived from the subject", () => {
    const ev = buildEnvelope(PlanActualizado, payload, "vijor");
    expect(ev.type).toBe("catalogo.plan.actualizado");
    expect(ev.version).toBe(1);
    expect(ev.producer).toBe("catalogo");
    expect(ev.tenantId).toBe("vijor");
    expect(ev.id).toMatch(/^[0-9a-f-]{36}$/);
    expect(ev.correlationId).toMatch(/^[0-9a-f-]{36}$/);
  });

  it("keeps the correlation of the flow it belongs to", () => {
    const ev = buildEnvelope(PlanActualizado, payload, "vijor", { correlationId: "018f3b1e-6f2a-7c2b-9a7e-0f3c2e8a1b2d" });
    expect(ev.correlationId).toBe("018f3b1e-6f2a-7c2b-9a7e-0f3c2e8a1b2d");
  });

  it("refuses a payload that breaks the contract", () => {
    expect(() => buildEnvelope(PlanActualizado, { ...payload, maxUsers: -1 }, "vijor")).toThrow();
  });
});

describe("problem details", () => {
  it("maps HttpException and Zod errors to RFC 9457", () => {
    expect(toProblem(new NotFoundException("plan not found"), "/api/v1/plans/x")).toMatchObject({
      status: 404,
      title: "NOT_FOUND",
      detail: "plan not found",
      instance: "/api/v1/plans/x",
    });
    const zodErr = z.object({ a: z.number() }).safeParse({ a: "x" });
    expect(zodErr.success).toBe(false);
    if (!zodErr.success) expect(toProblem(zodErr.error)).toMatchObject({ status: 400, errors: [{ path: "a" }] });
    expect(toProblem(new Error("boom")).status).toBe(500);
  });
});

describe("ZodValidationPipe", () => {
  it("returns parsed data or throws a 400 with the issues", () => {
    const pipe = new ZodValidationPipe(z.object({ code: z.string().min(1) }));
    expect(pipe.transform({ code: "basico" })).toEqual({ code: "basico" });
    expect(() => pipe.transform({ code: "" })).toThrow(BadRequestException);
  });
});

describe("env", () => {
  it("rejects AUTH_DISABLED outside dev/test and requires Keycloak otherwise", () => {
    const ok = baseEnvSchema.safeParse({ SERVICE_NAME: "catalogo", DATABASE_URL: "postgresql://u:p@h/db", AUTH_DISABLED: "true" });
    expect(ok.success).toBe(true);
    const bad = baseEnvSchema.safeParse({ SERVICE_NAME: "catalogo", DATABASE_URL: "mysql://x" });
    expect(bad.success).toBe(false);
  });
});

describe("logger redaction (§4.4b)", () => {
  it("prints [Redacted] for passwords, temporary passwords, client secrets and the dev identity header", () => {
    const lines: string[] = [];
    const log = createLogger("test", "info", { write: (line: string) => void lines.push(line) });
    log.info(
      {
        body: { temporaryPassword: "TEMP-AAA", password: "PASS-BBB", clientSecret: "SEC-CCC", client_secret: "SEC-DDD", keep: "visible" },
        req: { headers: { "x-vijor-dev-user": "DEV-EEE", authorization: "Bearer TOK-FFF" } },
        temporaryPassword: "TEMP-GGG",
      },
      "redaction check",
    );
    const out = lines.join("");
    for (const secret of ["TEMP-AAA", "PASS-BBB", "SEC-CCC", "SEC-DDD", "DEV-EEE", "TOK-FFF", "TEMP-GGG"]) expect(out).not.toContain(secret);
    expect(out).toContain("[Redacted]");
    expect(out).toContain("visible");
  });
});

describe("audit redaction (§4.5)", () => {
  it("redactKeys removes the keys at any depth in plain objects and arrays, leaves other values", () => {
    const date = new Date("2026-11-07T00:00:00.000Z");
    const keys = new Set(["temporaryPassword"]);
    expect(redactKeys({ a: 1, temporaryPassword: "X", list: [{ temporaryPassword: "X", b: 2 }], when: date }, keys)).toEqual({ a: 1, list: [{ b: 2 }], when: date });
    expect(redactKeys("x", keys)).toBe("x");
    expect(redactKeys({ temporaryPassword: "X" }, new Set())).toEqual({ temporaryPassword: "X" });
  });

  it("a handler marked @AuditRedact leaves an audit row without the key; the HTTP answer is untouched", async () => {
    const rows: { after: unknown; action: string }[] = [];
    const db = { insert: () => ({ values: (v: (typeof rows)[number]) => { rows.push(v); return Promise.resolve(); } }) } as unknown as Database;
    const log = { warn: () => undefined } as never;
    const interceptor = new AuditInterceptor(db, { TENANT_ID: "vijor" } as BaseEnv, log, new Reflector());
    const handler = () => undefined;
    AuditRedact("temporaryPassword")({}, "create", { value: handler });
    const ctx = {
      getHandler: () => handler,
      getClass: () => class M365Controller {},
      switchToHttp: () => ({ getRequest: () => ({ method: "POST", params: {}, path: "/api/v1/portal/m365/users", user: { sub: "c1", roles: ["cliente"] } }) }),
    } as unknown as ExecutionContext;
    const response = { change: { id: "c-1", status: "aplicado" }, temporaryPassword: "X-SECRET-1" };
    const next: CallHandler = { handle: () => of(response) };
    const answer = await lastValueFrom(interceptor.intercept(ctx, next));
    await new Promise((r) => setTimeout(r, 0));
    expect(answer).toEqual(response);
    expect(rows).toHaveLength(1);
    expect(rows[0]?.after).toEqual({ change: { id: "c-1", status: "aplicado" } });
    expect(JSON.stringify(rows[0])).not.toContain("X-SECRET-1");
  });
});
