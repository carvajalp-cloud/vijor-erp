import { FOOTER_EMAIL_PROMOCIONAL, FOOTER_EMAIL_SEGUIMIENTO, FOOTER_WHATSAPP } from "./texts.js";
import { withUtm, type Utm } from "./utm.js";

/**
 * Message rendering (CONTRACT D23, D25, §8.2.7, §12.1): placeholders, UTM on own-site links, the footer appended
 * by the domain (never typed by staff), length limits after the footer.
 */
export const CAMPAIGN_PLACEHOLDERS = ["nombre", "empresa"] as const;
export const SEQUENCE_PLACEHOLDERS = ["nombre", "empresa", "cotizacion", "enlace", "vence"] as const;
export type Placeholder = (typeof SEQUENCE_PLACEHOLDERS)[number];

export const WHATSAPP_MAX_CHARS = 1024;
export const EMAIL_MAX_CHARS = 10_000;

export class UnknownPlaceholderError extends Error {
  constructor(readonly placeholder: string) {
    super(`unknown placeholder {{${placeholder}}}`);
    this.name = "UnknownPlaceholderError";
  }
}

export class TooLongError extends Error {
  constructor(
    readonly length: number,
    readonly max: number,
  ) {
    super(`message too long: ${length} > ${max}`);
    this.name = "TooLongError";
  }
}

export class MissingUnsubscribeUrlError extends Error {
  constructor() {
    super("an e-mail needs unsubscribeUrl (D25)");
    this.name = "MissingUnsubscribeUrlError";
  }
}

const PLACEHOLDER_RE = /\{\{\s*([A-Za-z_][A-Za-z0-9_]*)\s*\}\}/g;

/** Placeholder names in order of appearance (repeats kept). */
export function placeholdersIn(text: string): string[] {
  return [...text.matchAll(PLACEHOLDER_RE)].map((m) => m[1] ?? "");
}

/** Throws `UnknownPlaceholderError` for the first placeholder outside `allowed` (DTO check: 400 marcador_desconocido). */
export function assertPlaceholders(text: string, allowed: readonly string[] = CAMPAIGN_PLACEHOLDERS): void {
  const bad = placeholdersIn(text).find((p) => !allowed.includes(p));
  if (bad !== undefined) throw new UnknownPlaceholderError(bad);
}

/** {{nombre}} = first word of the contact name (§12.1). */
export function firstName(contactName: string | null | undefined): string {
  return (contactName ?? "").trim().split(/\s+/)[0] ?? "";
}

export type RenderVars = Partial<Record<Placeholder, string | undefined>>;

export interface RenderInput {
  channel: "whatsapp" | "email";
  purpose: "seguimiento" | "promocional";
  subject?: string | undefined;
  body: string;
  vars: RenderVars;
  unsubscribeUrl?: string | undefined;
  utm?: Utm | undefined;
  siteHosts: readonly string[];
  /** Allowed placeholders; default every sequence placeholder. Campaign texts pass CAMPAIGN_PLACEHOLDERS. */
  placeholders?: readonly string[] | undefined;
}

function substitute(text: string, vars: RenderVars, allowed: readonly string[], params: string[] | null): string {
  assertPlaceholders(text, allowed);
  // Empty name: "Hola, {{nombre}}:" renders "Hola:" (the comma and spaces before it go too).
  const nombre = vars.nombre?.trim() ?? "";
  const pre = nombre ? text : text.replace(/,?[ \t]*\{\{\s*nombre\s*\}\}/g, "{{nombre}}");
  return pre.replace(PLACEHOLDER_RE, (_m, name: string) => {
    const value = (vars[name as Placeholder] ?? "").trim();
    params?.push(value);
    return value;
  });
}

export function renderMessage(input: RenderInput): { subject?: string; body: string; params: string[] } {
  const allowed = input.placeholders ?? SEQUENCE_PLACEHOLDERS;
  const params: string[] = [];
  let body = substitute(input.body, input.vars, allowed, params);
  if (input.utm) body = withUtm(body, input.utm, input.siteHosts);
  if (input.channel === "whatsapp") {
    body = `${body}${FOOTER_WHATSAPP}`;
    if (body.length > WHATSAPP_MAX_CHARS) throw new TooLongError(body.length, WHATSAPP_MAX_CHARS);
    return { body, params };
  }
  if (!input.unsubscribeUrl) throw new MissingUnsubscribeUrlError();
  const footer = input.purpose === "promocional" ? FOOTER_EMAIL_PROMOCIONAL : FOOTER_EMAIL_SEGUIMIENTO;
  body = `${body}${footer.replace("{{bajaUrl}}", input.unsubscribeUrl)}`;
  if (body.length > EMAIL_MAX_CHARS) throw new TooLongError(body.length, EMAIL_MAX_CHARS);
  const out: { subject?: string; body: string; params: string[] } = { body, params };
  if (input.subject !== undefined) out.subject = substitute(input.subject, input.vars, allowed, null);
  return out;
}
