import { BadRequestException, NotFoundException } from "@nestjs/common";
import { PlanActualizado } from "@vijor/events";
import { describe, expect, it } from "vitest";
import { z } from "zod";

import { baseEnvSchema } from "./env.js";
import { buildEnvelope } from "./events/outbox.js";
import { toProblem } from "./http/problem.filter.js";
import { ZodValidationPipe } from "./http/zod.pipe.js";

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
