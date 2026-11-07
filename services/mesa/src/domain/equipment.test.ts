import { describe, expect, it } from "vitest";

import {
  EQUIPMENT_SOURCES,
  EQUIPMENT_STATUSES,
  EQUIPMENT_TYPES,
  matchRmmItem,
  normalizeHostname,
  normalizeSerial,
  typeFromMonitoring,
} from "./equipment.js";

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

  it("RMM monitoring type → equipment type", () => {
    expect(typeFromMonitoring("server")).toBe("servidor");
    expect(typeFromMonitoring("workstation")).toBe("computadora");
    expect(typeFromMonitoring(null)).toBe("computadora");
    expect(typeFromMonitoring(undefined)).toBe("computadora");
  });

  it("vocabularies", () => {
    expect(EQUIPMENT_TYPES).toHaveLength(10);
    expect(EQUIPMENT_STATUSES).toEqual(["activo", "retirado", "desconocido"]);
    expect(EQUIPMENT_SOURCES).toEqual(["manual", "rmm"]);
  });
});

describe("matchRmmItem (asset > serial > hostname)", () => {
  const rows = [
    { id: "r1", assetId: "agent-1", serialNorm: "SN1", hostnameNorm: "pc-1" },
    { id: "r2", assetId: null, serialNorm: "SN2", hostnameNorm: "pc-2" },
    { id: "r3", assetId: null, serialNorm: null, hostnameNorm: "pc-3" },
    { id: "r4", assetId: "agent-4", serialNorm: null, hostnameNorm: "pc-4" },
  ];

  it("the asset id wins over serial and hostname", () => {
    expect(matchRmmItem(rows, { rmmAgentId: "agent-1", serial: "sn2", hostname: "PC-3" })).toEqual({ by: "asset", id: "r1" });
  });

  it("then the normalized serial", () => {
    expect(matchRmmItem(rows, { rmmAgentId: "agent-9", serial: "sn-2", hostname: "pc-3" })).toEqual({ by: "serial", id: "r2" });
  });

  it("then the hostname, only against rows without an asset id", () => {
    expect(matchRmmItem(rows, { rmmAgentId: "agent-9", hostname: " PC-3 " })).toEqual({ by: "hostname", id: "r3" });
    expect(matchRmmItem(rows, { rmmAgentId: "agent-9", serial: "zzz", hostname: "pc-3" })).toEqual({ by: "hostname", id: "r3" });
    expect(matchRmmItem(rows, { rmmAgentId: "agent-9", hostname: "pc-4" })).toEqual({ by: "new" });
  });

  it("otherwise new", () => {
    expect(matchRmmItem(rows, { rmmAgentId: "agent-9", serial: "  ", hostname: "pc-9" })).toEqual({ by: "new" });
    expect(matchRmmItem([], { rmmAgentId: "agent-9", hostname: "pc-1" })).toEqual({ by: "new" });
  });
});
