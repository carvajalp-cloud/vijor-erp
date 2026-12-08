import { createHash } from "node:crypto";

/**
 * CONTRACT §3.3 / §6.4: the customer snapshot integraciones pushes to NetOps
 * (`PUT /api/v1/integrations/customers/{accountId}`), built only here from the clientes read model (`account_rm`).
 */
export type AccountStatus = "activo" | "suspendido" | "cancelado";
/** A4 (Phase 9): "servicios" = a 2027 services contract; its sites are watched by NetOps (Internet vigilado). */
export type ContractKind = "soporte" | "internet" | "servicios";
export type ContractStatus = "activo" | "por_vencer" | "renovado" | "cancelado";

/** Allow-listed contact (critique m2): never `temporaryPassword`, `keycloakUserId(s)` or `portalAccess`. */
export interface RmContact {
  name: string;
  role?: string;
  phone?: string;
  email?: string;
}
export interface RmSite {
  siteId: string;
  name: string;
  address: string;
}
export interface RmContract {
  contractId: string;
  kind: ContractKind;
  status: ContractStatus;
  sites: string[];
  startAt: string;
  endAt: string;
  effectiveEndAt: string | null;
  withinGuarantee: boolean | null;
  /** occurredAt of the last clientes event applied to this contract (per-contract order guard). */
  lastEventAt: string;
}
export interface AccountRmView {
  accountId: string;
  company: string;
  ruc: string;
  dv: string;
  status: AccountStatus;
  whatsapp: string | null;
  contacts: RmContact[];
  sites: RmSite[];
  contracts: RmContract[];
}

export interface NetopsCustomer {
  externalId: string;
  name: string;
  taxId: string;
  status: AccountStatus;
  services: { support: boolean; conecta: boolean };
  sites: { externalId: string; name: string; address: string; conecta: boolean }[];
  noticeContacts: RmContact[];
  updatedAt: string;
}

export const MAX_NOTICE_CONTACTS = 10;
export const WHATSAPP_CONTACT_ROLE = "WhatsApp de la cuenta";
const OPEN_CONTRACT_STATUSES = ["activo", "por_vencer", "renovado"] as const;

/** The stored facts that say whether a contract still binds the customer (clientes `ContractTerm`). */
export interface ContractTerm {
  status: string;
  effectiveEndAt: Date | null;
  withinGuarantee: boolean | null;
}

/**
 * Verbatim port of clientes `domain/lifecycle.ts inForceAt` (critique B2): an open status, or a cancellation outside
 * the guarantee whose effective end is still ahead. A cancellation inside the guarantee ends the service at once.
 */
export function inForceAt(c: ContractTerm, at: Date): boolean {
  if ((OPEN_CONTRACT_STATUSES as readonly string[]).includes(c.status)) return true;
  if (c.status !== "cancelado" || c.withinGuarantee === true || c.effectiveEndAt === null) return false;
  return c.effectiveEndAt.getTime() > at.getTime();
}

export function contractTerm(c: Pick<RmContract, "status" | "effectiveEndAt" | "withinGuarantee">): ContractTerm {
  return { status: c.status, effectiveEndAt: c.effectiveEndAt ? new Date(c.effectiveEndAt) : null, withinGuarantee: c.withinGuarantee };
}

const inForce = (c: RmContract, at: Date) => inForceAt(contractTerm(c), at);

/** clientes `serviceEnded`: the account has contracts and none is in force any more. */
export function serviceEnded(rm: Pick<AccountRmView, "contracts">, at: Date): boolean {
  return rm.contracts.length > 0 && !rm.contracts.some((c) => inForce(c, at));
}

/** cancelado → cancelado; suspendido → suspendido; activo whose service ended → cancelado; else activo. */
export function netopsStatusOf(rm: Pick<AccountRmView, "status" | "contracts">, at: Date): AccountStatus {
  if (rm.status !== "activo") return rm.status;
  return serviceEnded(rm, at) ? "cancelado" : "activo";
}

/** Sites whose name is in the `sites` of an internet contract in force (clientes snapshots carry names). */
export function conectaSiteIds(rm: Pick<AccountRmView, "sites" | "contracts">, at: Date): string[] {
  // A4: the sites of a services contract are watched too (Internet vigilado): NetOps sees them as monitored sites
  const names = new Set(rm.contracts.filter((c) => (c.kind === "internet" || c.kind === "servicios") && inForce(c, at)).flatMap((c) => c.sites));
  return rm.sites.filter((s) => names.has(s.name)).map((s) => s.siteId);
}

const clean = (v: string | null | undefined): string | undefined => {
  const t = typeof v === "string" ? v.trim() : "";
  return t === "" ? undefined : t;
};

/** Field-by-field copy of a clientes contact (allow-list): only name, role, phone, email survive. */
export function toRmContact(c: { name: string; role?: string | undefined; phone?: string | undefined; email?: string | undefined }): RmContact {
  const out: RmContact = { name: c.name.trim() };
  const role = clean(c.role);
  const phone = clean(c.phone);
  const email = clean(c.email);
  if (role) out.role = role;
  if (phone) out.phone = phone;
  if (email) out.email = email;
  return out;
}

/**
 * Data minimization (Ley 81 de 2019, critique m10): the account WhatsApp first (name = company), then the contacts
 * with a non-empty role and a phone or an e-mail; at most 10; only name, role, phone, email.
 */
export function noticeContacts(rm: Pick<AccountRmView, "company" | "whatsapp" | "contacts">): RmContact[] {
  const out: RmContact[] = [];
  const whatsapp = clean(rm.whatsapp);
  if (whatsapp) out.push({ name: rm.company, role: WHATSAPP_CONTACT_ROLE, phone: whatsapp });
  for (const c of rm.contacts) {
    const contact = toRmContact(c);
    if (!contact.role || (!contact.phone && !contact.email) || contact.name === "") continue;
    out.push(contact);
  }
  return out.slice(0, MAX_NOTICE_CONTACTS);
}

export function customerSnapshot(rm: AccountRmView, at: Date, updatedAt: Date = at): NetopsCustomer {
  const conecta = new Set(conectaSiteIds(rm, at));
  return {
    externalId: rm.accountId,
    name: rm.company,
    taxId: `${rm.ruc} DV ${rm.dv}`,
    status: netopsStatusOf(rm, at),
    services: {
      support: rm.contracts.some((c) => (c.kind === "soporte" || c.kind === "servicios") && inForce(c, at)),
      conecta: rm.contracts.some((c) => (c.kind === "internet" || c.kind === "servicios") && inForce(c, at)),
    },
    sites: rm.sites.map((s) => ({ externalId: s.siteId, name: s.name, address: s.address, conecta: conecta.has(s.siteId) })),
    noticeContacts: noticeContacts(rm),
    updatedAt: updatedAt.toISOString(),
  };
}

function canonical(value: unknown): unknown {
  if (Array.isArray(value)) return value.map(canonical);
  if (value !== null && typeof value === "object") {
    const obj = value as Record<string, unknown>;
    return Object.fromEntries(
      Object.keys(obj)
        .sort()
        .filter((k) => obj[k] !== undefined)
        .map((k) => [k, canonical(obj[k])]),
    );
  }
  return value;
}

/** sha256 of the canonical JSON (keys sorted) without `updatedAt`: equal snapshots are never pushed twice. */
export function snapshotHash(c: NetopsCustomer): string {
  const { updatedAt: _ignored, ...rest } = c;
  return createHash("sha256").update(JSON.stringify(canonical(rest))).digest("hex");
}

/**
 * The next instant the snapshot changes without any clientes event: the earliest future `effectiveEndAt` of a
 * contract cancelled outside the guarantee (the recompute loop rebuilds the snapshot then, §7).
 */
export function nextRecomputeAt(rm: Pick<AccountRmView, "contracts">, at: Date): Date | null {
  let next: number | null = null;
  for (const c of rm.contracts) {
    if (c.status !== "cancelado" || c.withinGuarantee === true || c.effectiveEndAt === null) continue;
    const t = Date.parse(c.effectiveEndAt);
    if (t > at.getTime() && (next === null || t < next)) next = t;
  }
  return next === null ? null : new Date(next);
}
