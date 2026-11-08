import { DAY_MS } from "./time.js";

/**
 * Per-person eligibility of a mercadeo message (CONTRACT D16–D18, D21, §8.2.5). Caps count per person
 * (`personKey`) over sends whose logical instant lies in (now − window, now]: a future `logical_at` never counts.
 */
export type MarketingPurpose = "seguimiento" | "promocional";
export type MessageChannel = "whatsapp" | "email";
export type ConsentState = "sin_respuesta" | "aceptado" | "baja";
export type IneligibleReason = "mercadeo_desactivado" | "sin_direccion" | "baja" | "sin_consentimiento" | "limite_frecuencia";
/** Reasons a campaign recipient is excluded (`campaign_recipients.exclusion`). */
export type ExclusionReason = "sin_consentimiento" | "baja" | "sin_direccion" | "limite_frecuencia" | "otro_canal" | "duplicado";

export const SEGUIMIENTO_WINDOW_MS = DAY_MS;
export const PROMO_WINDOW_7D_MS = 7 * DAY_MS;
export const PROMO_WINDOW_30D_MS = 30 * DAY_MS;

/**
 * `lead:<leadId>` when the contact point has a lead; else `lead:<originating lead>` of its account; else
 * `cuenta:<accountId>`; else `dir:<channel>:<address>` (M6).
 */
export function personKey(
  cp: { channel: MessageChannel; address: string; leadId?: string | null | undefined; accountId?: string | null | undefined },
  accountLead: (accountId: string) => string | undefined,
): string {
  if (cp.leadId) return `lead:${cp.leadId}`;
  if (cp.accountId) {
    const lead = accountLead(cp.accountId);
    return lead ? `lead:${lead}` : `cuenta:${cp.accountId}`;
  }
  return `dir:${cp.channel}:${cp.address}`;
}

export interface EligibilityInput {
  purpose: MarketingPurpose;
  status: ConsentState;
  address?: string | null | undefined;
  initiatedByContact?: boolean | undefined;
  enabled: boolean;
  /** logical_at and purpose of mercadeo sends to the same person_key */
  history: readonly { at: Date; purpose: MarketingPurpose }[];
  now: Date;
  caps: { promo7d: number; promo30d: number };
}

export type EligibilityResult = { ok: true } | { ok: false; reason: IneligibleReason };

/** Entries with at ∈ (now − windowMs, now], optionally of one purpose. */
export function countInWindow(history: EligibilityInput["history"], now: Date, windowMs: number, purpose?: MarketingPurpose): number {
  const to = now.getTime();
  const from = to - windowMs;
  return history.filter((h) => {
    const t = h.at.getTime();
    return t > from && t <= to && (purpose === undefined || h.purpose === purpose);
  }).length;
}

/** Order: desactivado, sin_direccion, baja, consent, frequency. */
export function eligibility(input: EligibilityInput): EligibilityResult {
  if (!input.enabled) return { ok: false, reason: "mercadeo_desactivado" };
  if (!input.address?.trim()) return { ok: false, reason: "sin_direccion" };
  if (input.status === "baja") return { ok: false, reason: "baja" };
  if (input.purpose === "promocional" ? input.status !== "aceptado" : input.initiatedByContact !== true) {
    return { ok: false, reason: "sin_consentimiento" };
  }
  if (input.purpose === "promocional") {
    const in7 = countInWindow(input.history, input.now, PROMO_WINDOW_7D_MS, "promocional");
    const in30 = countInWindow(input.history, input.now, PROMO_WINDOW_30D_MS, "promocional");
    if (in7 >= input.caps.promo7d || in30 >= input.caps.promo30d) return { ok: false, reason: "limite_frecuencia" };
  } else if (countInWindow(input.history, input.now, SEGUIMIENTO_WINDOW_MS) >= 1) {
    return { ok: false, reason: "limite_frecuencia" };
  }
  return { ok: true };
}

export interface ChannelCandidate {
  contactPointId: string;
  channel: MessageChannel;
  eligible: boolean;
  /** Optional: candidates of several persons may be passed at once; without it they are one person. */
  personKey?: string | undefined;
}

/**
 * One channel per person per campaign (D21, M6): the eligible WhatsApp contact point when the campaign has
 * WhatsApp, else the eligible e-mail one; every other eligible contact point of that person → `otro_canal`.
 * Ineligible candidates and candidates of a channel the campaign does not use are not in the map.
 */
export function chooseCampaignChannel(
  candidates: readonly ChannelCandidate[],
  campaignChannels: readonly MessageChannel[],
): Map<string, "elegido" | "otro_canal"> {
  const out = new Map<string, "elegido" | "otro_canal">();
  const persons = new Map<string, ChannelCandidate[]>();
  for (const c of candidates) {
    if (!c.eligible || !campaignChannels.includes(c.channel)) continue;
    const key = c.personKey ?? "";
    persons.set(key, [...(persons.get(key) ?? []), c]);
  }
  for (const group of persons.values()) {
    const chosen = group.find((c) => c.channel === "whatsapp") ?? group.find((c) => c.channel === "email");
    for (const c of group) out.set(c.contactPointId, c === chosen ? "elegido" : "otro_canal");
  }
  return out;
}
