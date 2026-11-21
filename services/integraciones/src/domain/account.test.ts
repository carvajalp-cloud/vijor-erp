import { describe, expect, it } from "vitest";

import { mergeContract, mergeContracts } from "./account.js";
import type { RmContract } from "./customer.js";

const T1 = "2026-11-01T10:00:00.000Z";
const T2 = "2026-11-02T10:00:00.000Z";
const T3 = "2026-11-03T10:00:00.000Z";
const activado = { kind: "activado" as const, contractId: "c1", contractKind: "internet" as const, sites: ["Sede principal"], startAt: "2026-11-01T05:00:00.000Z", endAt: "2027-11-01T05:00:00.000Z" };
const base = (): RmContract[] => mergeContract([], activado, T1).contracts;

describe("mergeContract (CONTRACT §2.6, critique B2)", () => {
  it("activado creates the contract activo with its sites", () => {
    const r = mergeContract([], activado, T1);
    expect(r.applied).toBe(true);
    expect(r.contracts).toEqual([
      {
        contractId: "c1",
        kind: "internet",
        status: "activo",
        sites: ["Sede principal"],
        startAt: activado.startAt,
        endAt: activado.endAt,
        effectiveEndAt: null,
        withinGuarantee: null,
        lastEventAt: T1,
      },
    ]);
    expect(mergeContract([], { ...activado, sites: undefined }, T1).contracts[0]?.sites).toEqual([]);
  });

  it("cancelado sets withinGuarantee and effectiveEndAt; a replayed activation never revives it", () => {
    const cancelled = mergeContract(base(), { kind: "cancelado", contractId: "c1", contractKind: "internet", effectiveAt: "2027-11-01T05:00:00.000Z", withinGuarantee: false }, T2).contracts;
    expect(cancelled[0]).toMatchObject({ status: "cancelado", withinGuarantee: false, effectiveEndAt: "2027-11-01T05:00:00.000Z", sites: ["Sede principal"] });
    const replay = mergeContract(cancelled, activado, T3);
    expect(replay.contracts[0]).toMatchObject({ status: "cancelado", withinGuarantee: false });
  });

  it("cancelado for an unknown contract creates it cancelled", () => {
    const r = mergeContract([], { kind: "cancelado", contractId: "c9", contractKind: "soporte", effectiveAt: T2, withinGuarantee: true }, T2);
    expect(r.contracts[0]).toMatchObject({ contractId: "c9", status: "cancelado", withinGuarantee: true, startAt: T2, endAt: T2, sites: [] });
  });

  it("an older event than the stored one is ignored (anterior)", () => {
    const later = mergeContract(base(), { kind: "renovado", contractId: "c1", newEndAt: "2028-11-01T05:00:00.000Z" }, T3).contracts;
    const r = mergeContract(later, { kind: "cancelado", contractId: "c1", contractKind: "internet", effectiveAt: T2, withinGuarantee: false }, T2);
    expect(r).toMatchObject({ applied: false, reason: "anterior" });
    expect(r.contracts[0]?.status).toBe("renovado");
  });

  it("renovado moves endAt and keeps the contract in force; unknown contract → desconocido", () => {
    const r = mergeContract(base(), { kind: "renovado", contractId: "c1", newEndAt: "2028-11-01T05:00:00.000Z" }, T2);
    expect(r.contracts[0]).toMatchObject({ status: "renovado", endAt: "2028-11-01T05:00:00.000Z" });
    expect(mergeContract([], { kind: "renovado", contractId: "x", newEndAt: T2 }, T2)).toMatchObject({ applied: false, reason: "desconocido" });
  });

  it("renovado of a cancelled contract keeps the cancellation", () => {
    const cancelled = mergeContract(base(), { kind: "cancelado", contractId: "c1", contractKind: "internet", effectiveAt: T2, withinGuarantee: true }, T2).contracts;
    expect(mergeContract(cancelled, { kind: "renovado", contractId: "c1", newEndAt: "2028-11-01T05:00:00.000Z" }, T3).contracts[0]?.status).toBe("cancelado");
  });

  it("por_vencer refreshes endAt only (no-op upsert); unknown → desconocido; cancelled keeps its end", () => {
    const r = mergeContract(base(), { kind: "por_vencer", contractId: "c1", endAt: "2027-12-01T05:00:00.000Z" }, T2);
    expect(r.contracts[0]).toMatchObject({ status: "activo", endAt: "2027-12-01T05:00:00.000Z", lastEventAt: T2 });
    expect(mergeContract([], { kind: "por_vencer", contractId: "x", endAt: T2 }, T2).applied).toBe(false);
    const cancelled = mergeContract(base(), { kind: "cancelado", contractId: "c1", contractKind: "internet", effectiveAt: T2, withinGuarantee: true }, T2).contracts;
    expect(mergeContract(cancelled, { kind: "por_vencer", contractId: "c1", endAt: "2030-01-01T00:00:00.000Z" }, T3).contracts[0]?.endAt).toBe(cancelled[0]?.endAt);
  });

  it("a snapshot replaces the facts but never erases a known withinGuarantee", () => {
    const cancelled = mergeContract(base(), { kind: "cancelado", contractId: "c1", contractKind: "internet", effectiveAt: "2027-11-01T05:00:00.000Z", withinGuarantee: false }, T2).contracts;
    const snap = {
      kind: "snapshot" as const,
      contractId: "c1",
      contractKind: "internet" as const,
      status: "cancelado" as const,
      sites: ["Sede principal", "Bodega"],
      startAt: activado.startAt,
      endAt: activado.endAt,
    };
    const r = mergeContract(cancelled, snap, T3);
    expect(r.contracts[0]).toMatchObject({ withinGuarantee: false, effectiveEndAt: "2027-11-01T05:00:00.000Z", sites: ["Sede principal", "Bodega"] });
    const withEnd = mergeContract(cancelled, { ...snap, effectiveEndAt: "2027-10-01T05:00:00.000Z" }, T3);
    expect(withEnd.contracts[0]?.effectiveEndAt).toBe("2027-10-01T05:00:00.000Z");
    const open = mergeContract([], { ...snap, status: "activo" }, T3);
    expect(open.contracts[0]).toMatchObject({ status: "activo", effectiveEndAt: null, withinGuarantee: null });
  });

  it("an activation after a renewal keeps the later term end", () => {
    const renewed = mergeContract(base(), { kind: "renovado", contractId: "c1", newEndAt: "2028-11-01T05:00:00.000Z" }, T2).contracts;
    expect(mergeContract(renewed, activado, T3).contracts[0]?.endAt).toBe("2028-11-01T05:00:00.000Z");
  });
});

describe("mergeContracts", () => {
  it("applies every patch of a snapshot and counts the applied ones", () => {
    const r = mergeContracts(
      base(),
      [
        { kind: "snapshot", contractId: "c1", contractKind: "internet", status: "activo", sites: ["Sede principal"], startAt: activado.startAt, endAt: activado.endAt },
        { kind: "snapshot", contractId: "c2", contractKind: "soporte", status: "por_vencer", sites: [], startAt: activado.startAt, endAt: activado.endAt },
      ],
      T2,
    );
    expect(r.applied).toBe(2);
    expect(r.contracts.map((c) => [c.contractId, c.status])).toEqual([
      ["c1", "activo"],
      ["c2", "por_vencer"],
    ]);
    expect(mergeContracts(r.contracts, [{ kind: "renovado", contractId: "c1", newEndAt: T3 }], T1).applied).toBe(0);
  });
});

describe("A3: the productos row stays out of NetOps", () => {
  it("activado, cancelado and snapshot patches of kind productos are not kept", () => {
    const T = "2026-11-21T15:00:00.000Z";
    for (const p of [
      { kind: "activado" as const, contractId: "p1", contractKind: "productos" as const, startAt: T, endAt: T },
      { kind: "cancelado" as const, contractId: "p1", contractKind: "productos" as const, effectiveAt: T, withinGuarantee: false },
      { kind: "snapshot" as const, contractId: "p1", contractKind: "productos" as const, status: "activo" as const, sites: [], startAt: T, endAt: T },
    ]) {
      expect(mergeContract([], p, T)).toEqual({ contracts: [], applied: false, reason: "productos" });
    }
    expect(mergeContracts([], [{ kind: "activado", contractId: "s1", contractKind: "soporte", startAt: T, endAt: T }, { kind: "activado", contractId: "p1", contractKind: "productos", startAt: T, endAt: T }], T).contracts.map((c) => c.contractId)).toEqual(["s1"]);
  });
});
