import { isoDatePa } from "./time.js";
import type { ChannelKey, LeadSource } from "./touch.js";

/**
 * Campaign segments (CONTRACT §5.2 `SegmentDef`, §8.2.4) evaluated over the read models. Date bounds are
 * inclusive Panamá dates; `companyPrefix` is a case-insensitive startsWith; cancelled accounts never match.
 */
export type LeadStage = "nuevo" | "visita" | "cotizado" | "contrato" | "ganado" | "perdido" | "spam";
export type LeadNeed = "internet" | "soporte" | "combo" | "otros";
export type AccountStatus = "activo" | "suspendido" | "cancelado";

export interface LeadSegmentDef {
  kind: "leads";
  stages?: LeadStage[] | undefined;
  needs?: LeadNeed[] | undefined;
  sources?: LeadSource[] | undefined;
  /** YYYY-MM-DD, inclusive (Panamá) */
  createdFrom?: string | undefined;
  createdTo?: string | undefined;
  firstChannels?: ChannelKey[] | undefined;
  /** utm_campaign codes; a lead matches when its first or last campaign is one of them */
  campaignCodes?: string[] | undefined;
  companyPrefix?: string | undefined;
}

export interface AccountSegmentDef {
  kind: "cuentas";
  /** default ["activo"] (the DTO default) */
  statuses?: ("activo" | "suspendido")[] | undefined;
  withSupport?: boolean | undefined;
  withConecta?: boolean | undefined;
  planCodes?: string[] | undefined;
  companyPrefix?: string | undefined;
}

export type SegmentDef = LeadSegmentDef | AccountSegmentDef;

/** What a segment needs to know about a lead (from `lead_rm`). */
export interface LeadSegmentFacts {
  /** LeadStage (read-model text) */
  stage: string;
  /** LeadNeed */
  need: string;
  /** LeadSource */
  source: string;
  company?: string | null | undefined;
  createdAt: Date;
  /** ChannelKey */
  firstChannel: string;
  firstCampaign?: string | null | undefined;
  lastCampaign?: string | null | undefined;
}

export interface AccountContractFact {
  contractId?: string | undefined;
  /** "soporte" | "internet" */
  kind: string;
  planCode?: string | null | undefined;
  status: string;
}

/** What a segment needs to know about an account (from `account_rm`). */
export interface AccountFacts {
  /** AccountStatus */
  status: string;
  company: string;
  contracts: readonly AccountContractFact[];
}

const startsWithCi = (value: string | null | undefined, prefix: string): boolean =>
  (value ?? "").toLowerCase().startsWith(prefix.toLowerCase());

const inList = <T>(list: readonly T[] | undefined, v: T): boolean => !list || list.length === 0 || list.includes(v);

export function matchesLead(def: LeadSegmentDef, lead: LeadSegmentFacts): boolean {
  if (!inList(def.stages as readonly string[] | undefined, lead.stage)) return false;
  if (!inList(def.needs as readonly string[] | undefined, lead.need)) return false;
  if (!inList(def.sources as readonly string[] | undefined, lead.source)) return false;
  const day = isoDatePa(lead.createdAt);
  if (def.createdFrom && day < def.createdFrom) return false;
  if (def.createdTo && day > def.createdTo) return false;
  if (!inList(def.firstChannels as readonly string[] | undefined, lead.firstChannel)) return false;
  if (def.campaignCodes && def.campaignCodes.length > 0) {
    const codes = def.campaignCodes.map((c) => c.toLowerCase());
    const mine = [lead.firstCampaign, lead.lastCampaign].filter((c): c is string => !!c).map((c) => c.toLowerCase());
    if (!mine.some((c) => codes.includes(c))) return false;
  }
  if (def.companyPrefix && !startsWithCi(lead.company, def.companyPrefix)) return false;
  return true;
}

const live = (c: AccountContractFact): boolean => c.status !== "cancelado";

export function matchesAccount(def: AccountSegmentDef, account: AccountFacts): boolean {
  if (account.status === "cancelado") return false;
  const statuses = def.statuses && def.statuses.length > 0 ? def.statuses : ["activo"];
  if (!(statuses as readonly string[]).includes(account.status)) return false;
  const contracts = account.contracts.filter(live);
  if (def.withSupport !== undefined && contracts.some((c) => c.kind === "soporte") !== def.withSupport) return false;
  if (def.withConecta !== undefined && contracts.some((c) => c.kind === "internet") !== def.withConecta) return false;
  if (def.planCodes && def.planCodes.length > 0) {
    const plans = def.planCodes;
    if (!contracts.some((c) => !!c.planCode && plans.includes(c.planCode))) return false;
  }
  if (def.companyPrefix && !startsWithCi(account.company, def.companyPrefix)) return false;
  return true;
}
