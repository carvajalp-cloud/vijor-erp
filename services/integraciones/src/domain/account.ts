import type { ContractStatus, RmContract } from "./customer.js";

/** clientes contract kinds; A3 "productos" (the "Otros productos y servicios" row) is never kept: NetOps never sees it. */
export type PatchContractKind = "soporte" | "internet" | "productos" | "servicios";

/**
 * CONTRACT §2.6 / §5.1 (critique B2): how the clientes events merge into the contracts of `account_rm`, per
 * contract id. Each contract keeps the occurredAt of the last event applied to it, so a redelivered or replayed older
 * event never overwrites newer facts; a known `withinGuarantee` is never erased by a later snapshot (snapshots do not
 * carry it). Pure: the service reads the row FOR UPDATE, merges and writes it back.
 */
export type ContractPatch =
  | {
      kind: "activado";
      contractId: string;
      contractKind: PatchContractKind;
      sites?: string[] | undefined;
      startAt: string;
      endAt: string;
    }
  | {
      kind: "cancelado";
      contractId: string;
      contractKind: PatchContractKind;
      effectiveAt: string;
      withinGuarantee: boolean;
    }
  | { kind: "renovado"; contractId: string; newEndAt: string }
  | { kind: "por_vencer"; contractId: string; endAt: string }
  | {
      kind: "snapshot";
      contractId: string;
      contractKind: PatchContractKind;
      status: ContractStatus;
      sites: string[];
      startAt: string;
      endAt: string;
      effectiveEndAt?: string | undefined;
    };

export type MergeResult = { contracts: RmContract[]; applied: boolean; reason?: "anterior" | "desconocido" | "productos" };

const isOpen = (s: ContractStatus) => s !== "cancelado";

/** Applies one patch dated `at` (the clientes envelope occurredAt). */
export function mergeContract(contracts: readonly RmContract[], patch: ContractPatch, at: string): MergeResult {
  // A3 (ADR-0017): the products row is not a NetOps service (no support, no Conecta site): left out of the snapshot
  if ("contractKind" in patch && patch.contractKind === "productos") return { contracts: [...contracts], applied: false, reason: "productos" };
  const idx = contracts.findIndex((c) => c.contractId === patch.contractId);
  const prev = idx >= 0 ? contracts[idx] : undefined;
  if (prev && Date.parse(prev.lastEventAt) > Date.parse(at)) return { contracts: [...contracts], applied: false, reason: "anterior" };
  let next: RmContract | null;
  switch (patch.kind) {
    case "activado":
      next = {
        contractId: patch.contractId,
        kind: patch.contractKind as RmContract["kind"],
        // never revives a cancelled contract (a replayed activation after the cancellation)
        status: prev?.status ?? "activo",
        sites: patch.sites ?? prev?.sites ?? [],
        startAt: patch.startAt,
        // a renewal seen before this (replayed) activation keeps its later term end
        endAt: prev && Date.parse(prev.endAt) > Date.parse(patch.endAt) ? prev.endAt : patch.endAt,
        effectiveEndAt: prev?.effectiveEndAt ?? null,
        withinGuarantee: prev?.withinGuarantee ?? null,
        lastEventAt: at,
      };
      break;
    case "cancelado":
      next = {
        contractId: patch.contractId,
        kind: patch.contractKind as RmContract["kind"],
        status: "cancelado",
        sites: prev?.sites ?? [],
        startAt: prev?.startAt ?? patch.effectiveAt,
        endAt: prev?.endAt ?? patch.effectiveAt,
        effectiveEndAt: patch.effectiveAt,
        withinGuarantee: patch.withinGuarantee,
        lastEventAt: at,
      };
      break;
    case "renovado":
      // renewal publishes no cuenta.actualizada (clientes accounts.service): the new term end comes from here
      next = prev ? { ...prev, status: isOpen(prev.status) ? "renovado" : prev.status, endAt: patch.newEndAt, lastEventAt: at } : null;
      break;
    case "por_vencer":
      // future-proofing no-op upsert: only the term end is refreshed; the status stays (inForceAt treats them alike)
      next = prev ? { ...prev, endAt: isOpen(prev.status) ? patch.endAt : prev.endAt, lastEventAt: at } : null;
      break;
    case "snapshot":
      next = {
        contractId: patch.contractId,
        kind: patch.contractKind as RmContract["kind"],
        status: patch.status,
        sites: patch.sites,
        startAt: patch.startAt,
        endAt: patch.endAt,
        effectiveEndAt: patch.effectiveEndAt ?? (patch.status === "cancelado" ? (prev?.effectiveEndAt ?? null) : null),
        withinGuarantee: prev?.withinGuarantee ?? null,
        lastEventAt: at,
      };
      break;
  }
  if (!next) return { contracts: [...contracts], applied: false, reason: "desconocido" };
  const out = [...contracts];
  if (idx >= 0) out[idx] = next;
  else out.push(next);
  return { contracts: out, applied: true };
}

/** Applies several patches with the same date (a `cuenta.actualizada` snapshot). */
export function mergeContracts(contracts: readonly RmContract[], patches: readonly ContractPatch[], at: string): { contracts: RmContract[]; applied: number } {
  let current: RmContract[] = [...contracts];
  let applied = 0;
  for (const p of patches) {
    const r = mergeContract(current, p, at);
    current = r.contracts;
    if (r.applied) applied++;
  }
  return { contracts: current, applied };
}
