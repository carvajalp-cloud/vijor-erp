import { describe, expect, it } from "vitest";

import { EQUIPMENT_SOURCES, EQUIPMENT_STATUSES, EQUIPMENT_TYPES, holdsSerial, normalizeHostname, normalizeSerial } from "./equipment.js";

describe("normalization", () => {
  it("serials: trim, uppercase, no spaces or dashes; empty → null", () => {
    expect(normalizeSerial(" ab-12 34 ")).toBe("AB1234");
    expect(normalizeSerial("")).toBeNull();
    expect(normalizeSerial("  -  ")).toBeNull();
    expect(normalizeSerial(null)).toBeNull();
    expect(normalizeSerial(undefined)).toBeNull();
  });

  it("hostnames: trim, lowercase", () => {
    expect(normalizeHostname("  PC-Recepcion ")).toBe("pc-recepcion");
  });

  it("vocabularies (rmm kept as history, Phase 8)", () => {
    expect(EQUIPMENT_TYPES).toHaveLength(10);
    expect(EQUIPMENT_STATUSES).toEqual(["activo", "retirado", "desconocido"]);
    expect(EQUIPMENT_SOURCES).toEqual(["manual", "rmm"]);
  });
});

describe("serial ownership (Phase 8, B3)", () => {
  it.each([
    ["activo", true],
    ["desconocido", true],
    ["retirado", false],
  ] as const)("%s holds its serial: %s", (status, holds) => {
    expect(holdsSerial(status)).toBe(holds);
  });
});
