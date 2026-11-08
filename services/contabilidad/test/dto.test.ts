import { BadRequestException } from "@nestjs/common";
import { describe, expect, it } from "vitest";

import { createAccountBody, devOutboxQuery, entriesQuery, rangeQuery, reverseBody, setRoleBody, SpanishZodPipe } from "../src/http/dto.js";

/** Runs the pipe and returns the problem body it throws. */
function problem(schema: ConstructorParameters<typeof SpanishZodPipe>[0], value: unknown): { message: string; code: string; errors: { path: string; code: string; message: string }[] } {
  try {
    new SpanishZodPipe(schema).transform(value);
  } catch (err) {
    expect(err).toBeInstanceOf(BadRequestException);
    return (err as BadRequestException).getResponse() as never;
  }
  throw new Error("the pipe accepted an invalid value");
}

const ENGLISH = /\b(Required|Invalid|Expected|received|String must|Number must|Unrecognized key)/;

describe("SpanishZodPipe", () => {
  it("datos_invalidos: every errors[i].message is Spanish (missing, wrong type, enum, unknown key, uuid)", () => {
    const p = problem(createAccountBody, { name: 5, kind: "otro", extra: 1 });
    expect(p.code).toBe("datos_invalidos");
    expect(p.message).toBe("Revisa los datos enviados.");
    const byPath = Object.fromEntries(p.errors.map((e) => [e.path, e.message]));
    expect(byPath.code).toBe("Este dato es obligatorio.");
    expect(byPath.name).toBe("El tipo de dato no es válido.");
    expect(byPath.kind).toMatch(/^Valor no permitido\. Opciones: /);
    expect(byPath[""]).toBe("Campos no permitidos: extra.");
    expect(problem(setRoleBody, { accountId: "x" }).errors[0]?.message).toBe("El formato no es válido.");
    for (const e of p.errors) expect(e.message).not.toMatch(ENGLISH);
  });

  it("numeric and string bounds without a schema text are Spanish", () => {
    expect(problem(entriesQuery, { limit: "0" }).errors[0]?.message).toBe("Debe ser mayor o igual a 1.");
    expect(problem(entriesQuery, { limit: "500" }).errors[0]?.message).toBe("Debe ser menor o igual a 200.");
    expect(problem(devOutboxQuery, { subject: "" }).errors[0]?.message).toBe("Debe tener al menos 1 carácter.");
    expect(problem(devOutboxQuery, { subject: "x".repeat(121) }).errors[0]?.message).toBe("Admite hasta 120 caracteres.");
  });

  it("schema texts still win, and periodo_invalido / motivo_requerido keep their codes and messages", () => {
    expect(problem(createAccountBody, { code: "1", name: "Caja general", kind: "activo" }).errors[0]?.message).toBe("El código de cuenta debe tener de 3 a 8 dígitos.");
    const r = problem(rangeQuery, { from: "2001-13", to: "2001-01" });
    expect(r.code).toBe("periodo_invalido");
    expect(r.errors[0]?.code).toBe("periodo_invalido");
    const m = problem(reverseBody, {});
    expect(m.code).toBe("motivo_requerido");
    expect(m.message).not.toMatch(ENGLISH);
  });

  it("valid input passes through parsed", () => {
    expect(new SpanishZodPipe(entriesQuery).transform({ limit: "5", late: "true" })).toMatchObject({ limit: 5, late: true });
  });
});
