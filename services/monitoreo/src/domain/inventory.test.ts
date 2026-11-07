import { describe, expect, it } from "vitest";

import { type InventoryFacts, equipmentType, inventoryHash, simAgentId, slug } from "./inventory.js";

const pc = (over: Partial<InventoryFacts> = {}): InventoryFacts => ({
  rmmAgentId: "sim-a",
  hostname: "PC-RECEPCION",
  os: "Windows 11 Pro",
  serial: "SN-1",
  monitoringType: "workstation",
  retired: false,
  ...over,
});

describe("inventoryHash", () => {
  it("does not depend on the order of the agents", () => {
    const a = pc();
    const b = pc({ rmmAgentId: "sim-b", hostname: "SRV-ARCHIVOS", monitoringType: "server" });
    expect(inventoryHash([a, b])).toBe(inventoryHash([b, a]));
    expect(inventoryHash([a, b])).toMatch(/^[0-9a-f]{64}$/);
  });

  it("changes when an identity field, the agent set or the retirement changes", () => {
    const base = inventoryHash([pc()]);
    expect(inventoryHash([pc({ hostname: "PC-OTRO" })])).not.toBe(base);
    expect(inventoryHash([pc({ os: null })])).not.toBe(base);
    expect(inventoryHash([pc({ serial: null })])).not.toBe(base);
    expect(inventoryHash([pc({ monitoringType: null })])).not.toBe(base);
    expect(inventoryHash([pc({ retired: true })])).not.toBe(base);
    expect(inventoryHash([pc(), pc({ rmmAgentId: "sim-c" })])).not.toBe(base);
    expect(inventoryHash([])).not.toBe(base);
  });

  it("is stable for the same content (equal ids sort as equal)", () => {
    expect(inventoryHash([pc(), pc()])).toBe(inventoryHash([pc(), pc()]));
  });
});

describe("equipmentType", () => {
  it("maps the RMM monitoring type to mesa's equipment types", () => {
    expect(equipmentType("server")).toBe("servidor");
    expect(equipmentType("workstation")).toBe("computadora");
    expect(equipmentType(null)).toBeUndefined();
  });
});

describe("slug and simAgentId", () => {
  it("slugs hostnames to lowercase ASCII", () => {
    expect(slug("PC-Recepción 01")).toBe("pc-recepcion-01");
    expect(slug("--SRV__ARCHIVOS--")).toBe("srv-archivos");
    expect(slug("###")).toBe("agente");
  });

  it("builds sim-<accountId>-<slug>", () => {
    expect(simAgentId("018F3B1E-6f2a-7c2b-9a7e-0f3c2e8a1b2f", "PC-RECEPCION")).toBe(
      "sim-018f3b1e-6f2a-7c2b-9a7e-0f3c2e8a1b2f-pc-recepcion",
    );
  });

  it("differs for two uuidv7 accounts created in the same minute (same first 8 hex digits)", () => {
    const a = simAgentId("018f3b1e-6f2a-7c2b-9a7e-0f3c2e8a1b2f", "PC-RECEPCION");
    const b = simAgentId("018f3b1e-7a01-7d4c-8b11-5e6f7a8b9c0d", "PC-RECEPCION");
    expect(a).not.toBe(b);
  });

  it("fits the longest hostname of the simulator body (63) in 120 characters", () => {
    const id = simAgentId("018f3b1e-6f2a-7c2b-9a7e-0f3c2e8a1b2f", "h".repeat(63));
    expect(id).toBe(`sim-018f3b1e-6f2a-7c2b-9a7e-0f3c2e8a1b2f-${"h".repeat(63)}`);
    expect(id.length).toBeLessThanOrEqual(120);
  });

  it("never exceeds the 120 characters of an RMM id", () => {
    expect(simAgentId("018f3b1e-6f2a-7c2b-9a7e-0f3c2e8a1b2f", "x".repeat(300)).length).toBe(120);
  });
});
