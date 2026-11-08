import { describe, expect, it } from "vitest";

import { mergeEquipment } from "./equipment";
import type { EquipmentItem, Monitoring } from "./schemas";

const item = (over: Partial<EquipmentItem> = {}): EquipmentItem => ({
  id: "eq-1",
  type: "pc",
  typeLabel: "Computadora",
  hostname: "PC-01",
  os: "Windows 11",
  serial: null,
  siteName: "Principal",
  source: "rmm",
  status: "activo",
  lastSeenAt: null,
  assetId: "agent-1",
  ...over,
});

const agent = (over: Partial<Monitoring["agents"][number]> = {}): Monitoring["agents"][number] => ({
  rmmAgentId: "agent-1",
  hostname: "pc-01",
  online: true,
  lastSeenAt: "2026-11-07T10:00:00Z",
  backup: { ok: true, lastOkAt: "2026-11-07T02:00:00Z" },
  ...over,
});

const mon = (agents: Monitoring["agents"]): Monitoring => ({ simulated: true, agents, links: [] });

describe("mergeEquipment (D8: mesa inventory + monitoreo live state)", () => {
  it("merges by assetId = rmmAgentId", () => {
    const rows = mergeEquipment([item({ hostname: "OTRO-NOMBRE" })], mon([agent()]));
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({ key: "eq-1", hostname: "OTRO-NOMBRE", state: "online", backup: { ok: true } });
  });

  it("falls back to a case-insensitive hostname match when assetId is null or unknown", () => {
    expect(mergeEquipment([item({ assetId: null, hostname: " PC-01 " })], mon([agent({ online: false })]))[0]?.state).toBe("offline");
    expect(mergeEquipment([item({ assetId: "otro" })], mon([agent()]))).toHaveLength(1);
  });

  it("a failed or too-old backup (ok=false) is kept as monitoreo states it", () => {
    const rows = mergeEquipment([item()], mon([agent({ backup: { ok: false, lastOkAt: null } })]));
    expect(rows[0]?.backup).toEqual({ ok: false, lastOkAt: null });
  });

  it("without monitoring the inventory shows 'none'", () => {
    const rows = mergeEquipment([item()], null);
    expect(rows[0]).toMatchObject({ state: "none", backup: null });
  });

  it("appends monitored agents not yet in the inventory, once", () => {
    const rows = mergeEquipment([item()], mon([agent(), agent({ rmmAgentId: "agent-2", hostname: "SRV-01", backup: null })]));
    expect(rows.map((r) => r.key)).toEqual(["eq-1", "rmm:agent-2"]);
    expect(rows[1]).toMatchObject({ hostname: "SRV-01", typeLabel: null, state: "online", backup: null });
  });
});
