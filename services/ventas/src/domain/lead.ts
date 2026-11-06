/**
 * Pure lead rules: phone normalisation for Panamá, spam heuristics, channel →
 * need mapping. No I/O. Tested.
 */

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

export interface Attribution {
  source?: string;
  medium?: string;
  campaign?: string;
  content?: string;
  term?: string;
  referrer?: string;
  landingPath?: string;
}

/** Keeps only what the event contract carries, trimmed and bounded. */
export function cleanAttribution(a: Partial<Record<keyof Attribution, unknown>> | undefined): Attribution | undefined {
  if (!a) return undefined;
  const out: Attribution = {};
  for (const key of ["source", "medium", "campaign", "content", "term", "referrer", "landingPath"] as const) {
    const v = a[key];
    if (typeof v === "string" && v.trim()) out[key] = v.trim().slice(0, 200);
  }
  return Object.keys(out).length > 0 ? out : undefined;
}

export function randomToken(bytes: Uint8Array): string {
  return Array.from(bytes, (b) => b.toString(16).padStart(2, "0")).join("");
}
