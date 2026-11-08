/**
 * Pure lead rules: phone normalisation for Panamá, spam heuristics, channel →
 * need mapping, attribution cleaning. No I/O. Tested.
 */
import type { Attribution, Touch } from "@vijor/events";

/** Panamá: mobiles are 8 digits starting with 6, landlines 7 digits starting with 2–9 (country code +507). */
export function normalizePhone(raw: string | undefined): string | undefined {
  if (!raw) return undefined;
  const digits = raw.replace(/[^\d+]/g, "");
  if (digits.startsWith("+")) {
    const body = digits.slice(1);
    return /^\d{8,15}$/.test(body) ? `+${body}` : undefined;
  }
  if (digits.startsWith("00")) {
    const body = digits.slice(2);
    return /^\d{8,15}$/.test(body) ? `+${body}` : undefined;
  }
  if (/^507\d{7,8}$/.test(digits)) return `+${digits}`;
  if (/^6\d{7}$/.test(digits)) return `+507${digits}`; // mobile
  if (/^[2-9]\d{6}$/.test(digits)) return `+507${digits}`; // landline
  return undefined;
}

export function isValidEmail(email: string | undefined): email is string {
  return !!email && /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(email);
}

export type FormKind = "cobertura" | "planes" | "cotizacion" | "contacto" | "visita";
export type Need = "internet" | "soporte" | "combo" | "otros";

/** Which business need a form expresses when the visitor did not say. */
export function defaultNeed(kind: FormKind): Need {
  switch (kind) {
    case "cobertura":
      return "internet";
    case "planes":
      return "soporte";
    case "visita":
      return "combo";
    default:
      return "otros";
  }
}

export function channelFor(kind: FormKind): string {
  return kind === "visita" ? "agenda_visita" : `formulario_${kind}`;
}

export interface SpamSignals {
  honeypot?: string | undefined;
  message?: string | undefined;
}

/** Honeypot filled or a message that is mostly links → bot. We answer 201 anyway and store nothing. */
export function looksLikeSpam(s: SpamSignals): boolean {
  if (s.honeypot && s.honeypot.trim() !== "") return true;
  if (s.message) {
    const links = (s.message.match(/https?:\/\//gi) ?? []).length;
    if (links >= 3) return true;
  }
  return false;
}

/**
 * Attribution as the event contract carries it (`ventas.lead.creado.attribution`, @vijor/events §3.1): flat fields =
 * last non-direct touch (Phase 1 meaning), Phase 6 adds `clickIdKind`, `at` and `firstTouch` (D28, D29).
 */
export type { Attribution, Touch } from "@vijor/events";

const TEXT_KEYS = ["source", "medium", "campaign", "content", "term", "referrer", "landingPath"] as const;
const CLICK_ID_KINDS = ["gclid", "fbclid", "msclkid"] as const;
type ClickIdKind = (typeof CLICK_ID_KINDS)[number];
/** Existing Phase-1 bound: every text value is cut at 200 characters. */
const MAX_TEXT = 200;
const ISO_DATETIME = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}(:\d{2}(\.\d+)?)?(Z|[+-]\d{2}:?\d{2})$/;

/**
 * Referrer minimisation (D28): keep `origin + pathname` only — no query, no fragment, no credentials.
 * Anything that is not an absolute http(s) URL is dropped.
 */
export function sanitizeReferrer(url: string | undefined): string | undefined {
  if (typeof url !== "string" || !url.trim()) return undefined;
  let u: URL;
  try {
    u = new URL(url.trim());
  } catch {
    return undefined;
  }
  if (u.protocol !== "http:" && u.protocol !== "https:") return undefined;
  return `${u.origin}${u.pathname}`;
}

/** A valid ISO date-time with zone → normalised UTC ISO string; anything else → undefined. */
function cleanAt(v: unknown): string | undefined {
  if (typeof v !== "string" || !ISO_DATETIME.test(v.trim())) return undefined;
  const t = Date.parse(v.trim());
  return Number.isNaN(t) ? undefined : new Date(t).toISOString();
}

function cleanTouch(a: Readonly<Record<string, unknown>>): Touch {
  const out: Touch = {};
  for (const key of TEXT_KEYS) {
    const raw = a[key];
    if (typeof raw !== "string" || !raw.trim()) continue;
    const v = key === "referrer" ? sanitizeReferrer(raw) : raw.trim();
    if (v) out[key] = v.slice(0, MAX_TEXT);
  }
  const kind = a["clickIdKind"];
  if (typeof kind === "string" && (CLICK_ID_KINDS as readonly string[]).includes(kind)) out.clickIdKind = kind as ClickIdKind;
  const at = cleanAt(a["at"]);
  if (at) out.at = at;
  return out;
}

const isRecord = (v: unknown): v is Readonly<Record<string, unknown>> => typeof v === "object" && v !== null && !Array.isArray(v);

/**
 * Keeps only what the event contract carries, trimmed and bounded (D29): the flat (last-touch) fields, `clickIdKind`
 * (the three kinds only), `at` (valid ISO only) and `firstTouch` cleaned with the same rules, one level deep
 * (a `firstTouch` nested inside `firstTouch` is dropped). Unknown keys are dropped; empty → undefined.
 */
export function cleanAttribution(a: Readonly<Record<string, unknown>> | undefined): Attribution | undefined {
  if (!isRecord(a)) return undefined;
  const out: Attribution = cleanTouch(a);
  if (isRecord(a["firstTouch"])) {
    const first = cleanTouch(a["firstTouch"]);
    if (Object.keys(first).length > 0) out.firstTouch = first;
  }
  return Object.keys(out).length > 0 ? out : undefined;
}

export function randomToken(bytes: Uint8Array): string {
  return Array.from(bytes, (b) => b.toString(16).padStart(2, "0")).join("");
}
