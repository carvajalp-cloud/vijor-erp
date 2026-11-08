/**
 * Phase 6 (CONTRACT D24, §8.4): the WhatsApp opt-out keyword. An inbound message whose WHOLE text, normalized, is
 * "baja" or "stop" is an opt-out from mercadeo messages; anything else ("dar de baja a Juan", "baja por favor") is a
 * normal message. Pure: no I/O.
 */
import { waId } from "./templates.js";

export type OptOutKeyword = "baja" | "stop";

/** NFD, diacritics removed, lower case, only letters and spaces, spaces collapsed, trimmed. */
export function normalizeKeywordText(text: string): string {
  return text
    .normalize("NFD")
    .replace(/[̀-ͯ]/g, "")
    .toLowerCase()
    .replace(/[^a-zñ ]+/g, " ")
    .replace(/\s+/g, " ")
    .trim();
}

export function optOutKeyword(text: string | undefined): OptOutKeyword | null {
  if (!text) return null;
  const normalized = normalizeKeywordText(text);
  return normalized === "baja" || normalized === "stop" ? normalized : null;
}

/**
 * Suppression-list address, the same form as `messages.to_addr`: WhatsApp = `waId` (E.164 digits without +, 507 added
 * to a Panamá number typed without it), e-mail = trimmed lower case.
 */
export function suppressionAddress(channel: "whatsapp" | "email", address: string): string {
  return channel === "whatsapp" ? waId(address) : address.trim().toLowerCase();
}

/**
 * RFC 8058 one-click target: the portal's route handler `/api/preferencias/<token>` for the page link
 * `/preferencias/<token>` that mercadeo sends (D25). Any other URL is used as is.
 */
export function oneClickUrl(unsubscribeUrl: string): string {
  try {
    const u = new URL(unsubscribeUrl);
    if (!u.pathname.startsWith("/api/")) u.pathname = u.pathname.replace(/\/preferencias\//, "/api/preferencias/");
    return u.toString();
  } catch {
    return unsubscribeUrl;
  }
}

/**
 * Headers of every mercadeo e-mail (CONTRACT §6, D25, M5): `List-Unsubscribe` + `List-Unsubscribe-Post` when the message
 * has a preferences link, `Reply-To` when a reply mailbox is configured.
 */
export function marketingEmailHeaders(unsubscribeUrl: string | undefined, replyTo: string | undefined): Record<string, string> {
  return {
    ...(unsubscribeUrl ? { "List-Unsubscribe": `<${oneClickUrl(unsubscribeUrl)}>`, "List-Unsubscribe-Post": "List-Unsubscribe=One-Click" } : {}),
    ...(replyTo ? { "Reply-To": replyTo } : {}),
  };
}

export interface WaTemplateRef {
  name: string;
  language: string;
  params: string[];
}

/** The Meta template stored in a message's `variables.waTemplate` (mercadeo.mensaje.solicitado), when well formed. */
export function waTemplateOf(variables: Record<string, unknown>): WaTemplateRef | undefined {
  const t = variables["waTemplate"];
  if (typeof t !== "object" || t === null) return undefined;
  const { name, language, params } = t as Record<string, unknown>;
  if (typeof name !== "string" || !name || typeof language !== "string" || !language) return undefined;
  const list = Array.isArray(params) ? params.filter((p): p is string => typeof p === "string") : [];
  return { name, language, params: list };
}
