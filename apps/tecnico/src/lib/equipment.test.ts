import { describe, expect, it } from "vitest";

import { equipmentChanges, equipmentForm } from "./equipment";
import type { EquipmentView } from "./types";

/** A row as the device cached it at its last sync. */
const cached: EquipmentView = {
  id: "0193f0c2-7a10-7c3e-9b61-3f2a5d8e9c01",
  accountId: "0193f0c2-7a10-7c3e-9b61-3f2a5d8e9c02",
  siteId: null,
  assetId: null,
  type: "computadora",
  hostname: "TEST PC recepción",
  serial: null,
  os: "Windows 10",
  status: "activo",
  source: "manual",
  note: null,
  lastSeenAt: null,
  updatedAt: "2026-11-06T14:00:00.000Z",
};

/** The same row after an RMM sync in mesa: newer OS, serial linked (F8.4). */
const current: EquipmentView = { ...cached, os: "Windows 11 Pro", serial: "SN-TEST-123", assetId: "rmm-1", updatedAt: "2026-11-09T13:00:00.000Z" };

describe("equipment Editar (CONTRACT §10.1, F8.2)", () => {
  it("opens on the row as it is now and sends only what the technician changed", () => {
    const form = { ...equipmentForm(current), note: "TEST disco cambiado" };
    expect(form).toMatchObject({ os: "Windows 11 Pro", serial: "SN-TEST-123" });
    // never the OS or the serial mesa learned after the device cached the row
    expect(equipmentChanges(current, form)).toEqual({ note: "TEST disco cambiado" });
  });

  it("an untouched form sends nothing", () => {
    expect(equipmentChanges(current, equipmentForm(current))).toEqual({});
    expect(equipmentChanges(current, { ...equipmentForm(current), note: "  " })).toEqual({});
  });

  it("sends a new type, a renamed host and cleared fields (empty → null in mesa); never a blank name", () => {
    const form = { ...equipmentForm(current), type: "laptop" as const, hostname: "TEST laptop recepción", serial: "", os: "" };
    expect(equipmentChanges(current, form)).toEqual({ type: "laptop", hostname: "TEST laptop recepción", serial: "", os: "" });
    expect(equipmentChanges(current, { ...equipmentForm(current), hostname: "   " })).toEqual({});
  });
});
