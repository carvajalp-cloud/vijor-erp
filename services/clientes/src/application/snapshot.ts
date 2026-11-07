import { CuentaActualizada, type PayloadOf } from "@vijor/events";
import { z } from "zod";

export type AccountSnapshot = PayloadOf<typeof CuentaActualizada>;
export type SnapshotReason = AccountSnapshot["reason"];

/** The stored rows a snapshot reads (structural, so the mapper stays pure and is unit-tested without a database). */
export interface SnapshotAccountRow {
  id: string;
  company: string;
  ruc: string;
  dv: string;
  leadId: string | null;
  billingEmail: string;
  whatsapp: string;
  status: string;
  contacts: readonly {
    id: string;
    name: string;
    role: string | null;
    phone: string | null;
    email: string | null;
    portalAccess: boolean;
    createdAt: Date;
  }[];
  sites: readonly { id: string; name: string; address: string; onsiteCoverage: boolean; createdAt: Date }[];
  contracts: readonly {
    id: string;
    salesContractId: string;
    number: string;
    kind: string;
    planCode: string;
    planName: string;
    users: number;
    visitsIncluded: number;
    slaPolicy: unknown;
    sites: unknown;
    startAt: Date;
    endAt: Date;
    status: string;
    effectiveEndAt: Date | null;
    createdAt: Date;
  }[];
}

const email = z.string().email();
const oldestFirst = <T extends { createdAt: Date }>(rows: readonly T[]): T[] =>
  [...rows].sort((a, b) => a.createdAt.getTime() - b.createdAt.getTime());

/**
 * `clientes.cuenta.actualizada` payload (decision 20, F13): identity, contacts mapped field by field WITHOUT
 * credentials (never `keycloakUserId`, `keycloakUserIds` or a password: CONTRACT §5.4, trap #40), sites, every
 * contract with its status, and the account status. Returns the validated payload, or the issues when a stored
 * row cannot be represented (the caller logs and skips it instead of failing a whole batch).
 */
export function accountSnapshot(
  a: SnapshotAccountRow,
  reason: SnapshotReason,
): { ok: true; payload: AccountSnapshot } | { ok: false; issues: string } {
  const parsed = CuentaActualizada.payload.safeParse({
    accountId: a.id,
    company: a.company,
    ruc: a.ruc,
    dv: a.dv,
    ...(a.leadId ? { leadId: a.leadId } : {}),
    billingEmail: a.billingEmail,
    whatsapp: a.whatsapp,
    status: a.status,
    contacts: oldestFirst(a.contacts).map((c) => ({
      contactId: c.id,
      name: c.name,
      ...(c.role ? { role: c.role } : {}),
      ...(c.phone ? { phone: c.phone } : {}),
      ...(c.email && email.safeParse(c.email).success ? { email: c.email } : {}),
      portalAccess: c.portalAccess,
    })),
    sites: oldestFirst(a.sites).map((s) => ({ siteId: s.id, name: s.name, address: s.address, onsiteCoverage: s.onsiteCoverage })),
    contracts: oldestFirst(a.contracts).map((c) => ({
      contractId: c.id,
      salesContractId: c.salesContractId,
      number: c.number,
      kind: c.kind,
      planCode: c.planCode,
      planName: c.planName,
      users: c.users,
      visitsIncluded: c.visitsIncluded,
      slaPolicy: c.slaPolicy,
      sites: Array.isArray(c.sites) ? c.sites.filter((s): s is string => typeof s === "string" && s.length > 0) : [],
      startAt: c.startAt.toISOString(),
      endAt: c.endAt.toISOString(),
      status: c.status,
      ...(c.effectiveEndAt ? { effectiveEndAt: c.effectiveEndAt.toISOString() } : {}),
    })),
    reason,
  });
  if (parsed.success) return { ok: true, payload: parsed.data };
  return { ok: false, issues: parsed.error.issues.map((i) => `${i.path.join(".")}: ${i.message}`).join("; ") };
}
