import { describe, expect, it } from "vitest";

import {
  ACCOUNT_STATUSES,
  CONTRACT_STATUSES,
  type ContractLike,
  REACTIVATED_TICKET_NOTE,
  SUSPENDED_TICKET_NOTE,
  SUSPENDED_VISIT_MESSAGE,
  SUSPENSION_REASON,
  activeOfKind,
  isActiveContract,
  isReactivation,
  pickContract,
  serviceSuspended,
  suspensionKeys,
} from "./contract.js";

describe("serviceSuspended (Phase 4, P17)", () => {
  it("only suspendido is suspended", () => {
    expect(serviceSuspended("suspendido")).toBe(true);
    expect(serviceSuspended("activo")).toBe(false);
    expect(serviceSuspended("cancelado")).toBe(false);
    expect(serviceSuspended(null)).toBe(false);
    expect(serviceSuspended(undefined)).toBe(false);
  });

  it("reactivation is suspendido → activo only", () => {
    expect(isReactivation("suspendido", "activo")).toBe(true);
    expect(isReactivation("suspendido", "cancelado")).toBe(false);
    expect(isReactivation("suspendido", "suspendido")).toBe(false);
    expect(isReactivation("cancelado", "activo")).toBe(false);
    expect(isReactivation("activo", "activo")).toBe(false);
    expect(isReactivation(undefined, "activo")).toBe(false);
  });

  it("notes, message, reason and keys (contract §7.3 wording)", () => {
    expect(SUSPENDED_TICKET_NOTE).toBe("Cuenta suspendida por falta de pago: el ticket no tiene tiempo de atención hasta que se reactive.");
    expect(REACTIVATED_TICKET_NOTE).toBe("Cuenta reactivada: el tiempo de atención corre desde la reactivación.");
    expect(SUSPENDED_VISIT_MESSAGE).toBe("La cuenta está suspendida por falta de pago: no se agendan visitas hasta que se reactive.");
    expect(SUSPENSION_REASON).toBe("cuenta_suspendida");
    expect(suspensionKeys.exempt("t1")).toBe("susp:t1:exento");
    expect(suspensionKeys.reactivated("t1")).toBe("susp:t1:reactivado");
    for (const text of [SUSPENDED_TICKET_NOTE, REACTIVATED_TICKET_NOTE, SUSPENDED_VISIT_MESSAGE]) expect(text).not.toMatch(/usted/i);
  });
});

const at = new Date("2026-11-12T15:00:00.000Z");
const past = new Date("2026-11-01T05:00:00.000Z");
const future = new Date("2026-12-01T05:00:00.000Z");
const c = (over: Partial<ContractLike> = {}): ContractLike => ({
  contractId: "c1",
  kind: "soporte",
  status: "activo",
  startAt: new Date("2026-10-01T05:00:00.000Z"),
  effectiveEndAt: null,
  visitsIncluded: 2,
  ...over,
});

describe("isActiveContract (§0)", () => {
  it("activo, por_vencer and renovado are active", () => {
    for (const status of ["activo", "por_vencer", "renovado"] as const) expect(isActiveContract(c({ status }), at), status).toBe(true);
  });

  it("a cancelled contract stays active until its effective end", () => {
    expect(isActiveContract(c({ status: "cancelado", effectiveEndAt: future }), at)).toBe(true);
    expect(isActiveContract(c({ status: "cancelado", effectiveEndAt: past }), at)).toBe(false);
    expect(isActiveContract(c({ status: "cancelado" }), at)).toBe(false);
  });

  it("start and effective end bounds", () => {
    expect(isActiveContract(c({ startAt: future }), at)).toBe(false);
    expect(isActiveContract(c({ startAt: at }), at)).toBe(true);
    expect(isActiveContract(c({ effectiveEndAt: past }), at)).toBe(false);
    expect(isActiveContract(c({ effectiveEndAt: at }), at)).toBe(false);
  });

  it("vocabularies", () => {
    expect(CONTRACT_STATUSES).toEqual(["activo", "por_vencer", "renovado", "cancelado"]);
    expect(ACCOUNT_STATUSES).toEqual(["activo", "suspendido", "cancelado"]);
  });
});

describe("pickContract", () => {
  const soporteOld = c({ contractId: "s-old", startAt: new Date("2026-01-01T05:00:00.000Z") });
  const soporteNew = c({ contractId: "s-new", startAt: new Date("2026-09-01T05:00:00.000Z") });
  const internet = c({ contractId: "i", kind: "internet", visitsIncluded: 0 });
  const soporteGone = c({ contractId: "s-gone", status: "cancelado", effectiveEndAt: past });

  it("prefers soporte over internet, the newest start first", () => {
    expect(pickContract([internet, soporteOld], at)?.contractId).toBe("s-old");
    expect(pickContract([soporteOld, internet, soporteNew], at)?.contractId).toBe("s-new");
    expect(pickContract([soporteNew, soporteOld], at)?.contractId).toBe("s-new");
  });

  it("falls back to internet, else null", () => {
    expect(pickContract([soporteGone, internet], at)?.contractId).toBe("i");
    expect(pickContract([soporteGone], at)).toBeNull();
    expect(pickContract([], at)).toBeNull();
  });

  it("activeOfKind", () => {
    expect(activeOfKind([soporteOld, internet], "internet", at)?.contractId).toBe("i");
    expect(activeOfKind([internet], "soporte", at)).toBeNull();
  });
});
