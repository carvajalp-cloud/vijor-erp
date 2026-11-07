import { describe, expect, it } from "vitest";

import { ACCOUNT_STATUSES, CONTRACT_STATUSES, type ContractLike, activeOfKind, isActiveContract, pickContract } from "./contract.js";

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
