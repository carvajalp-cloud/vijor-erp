import { describe, expect, it } from "vitest";

import { equipmentRows } from "./equipment";
import type { EquipmentItem } from "./schemas";
import { tOr } from "./t";

const item = (over: Partial<EquipmentItem> = {}): EquipmentItem => ({
  id: "eq-1",
  type: "computadora",
  typeLabel: "Computadora",
  hostname: "PC-01",
  os: "Windows 11",
  serial: null,
  siteName: "Principal",
  source: "manual",
  status: "activo",
  ...over,
});

describe("equipmentRows (Phase 8: mesa's register only)", () => {
  it("maps every item once, in mesa's order, with no live state", () => {
    const rows = equipmentRows([item(), item({ id: "eq-2", hostname: "Router comodato", typeLabel: "Router", os: null, siteName: null, status: "desconocido" })]);
    expect(rows).toEqual([
      { key: "eq-1", hostname: "PC-01", typeLabel: "Computadora", os: "Windows 11", siteName: "Principal", status: "activo" },
      { key: "eq-2", hostname: "Router comodato", typeLabel: "Router", os: null, siteName: null, status: "desconocido" },
    ]);
    expect(rows[0]).not.toHaveProperty("state");
    expect(rows[0]).not.toHaveProperty("backup");
  });

  it("an empty register gives no rows (no appended monitored agents any more)", () => {
    expect(equipmentRows([])).toEqual([]);
  });

  it("a blank hostname shows a dash; old rmm-sourced rows look like any other", () => {
    expect(equipmentRows([item({ hostname: "  ", source: "rmm" })])[0]).toMatchObject({ hostname: "—", status: "activo" });
  });

  it("every portal status has a Spanish label", () => {
    expect(tOr("equipment.status.activo", "")).toBe("Activo");
    expect(tOr("equipment.status.desconocido", "")).toBe("Por confirmar");
  });
});
