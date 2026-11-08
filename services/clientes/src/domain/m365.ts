/**
 * Microsoft 365 rules of clientes (Phase 5, CONTRACT §8.2, D9–D13, §19 M8). Pure: no I/O, no clock.
 * The Graph adapters live in `src/infrastructure/graph/**`; the application layer (`m365.service.ts`) combines both.
 */

export type M365Action = "alta" | "baja";

/** Error codes the API answers and the portal translates (§5.1, §12.1). */
export type M365ErrorCode = "m365_usuario_existe" | "m365_sin_permiso" | "m365_no_encontrado" | "m365_no_disponible" | "m365_sin_licencias" | "m365_error";

export type DisableDecision = "ok" | "self" | "already" | "protected";

/** Graph `mailNickname` max length. */
export const ALIAS_MAX_LENGTH = 64;
export const DISPLAY_NAME_MAX_LENGTH = 120;
export const PASSWORD_MIN_LENGTH = 12;
export const PASSWORD_MAX_LENGTH = 64;

// lower-case letters/digits at both ends, `.`, `_`, `-` inside; 1..64 chars (the portal lowercases before sending)
const ALIAS_RE = /^[a-z0-9](?:[a-z0-9._-]{0,62}[a-z0-9])?$/;

/** Local part of a new user's e-mail: `^[a-z0-9]([a-z0-9._-]{0,62}[a-z0-9])?$` and no `..` anywhere (T-G1). */
export function aliasValid(alias: string): boolean {
  return ALIAS_RE.test(alias) && !alias.includes("..");
}

/** Normalized UPN (trimmed, lower case): the key of the mirror (`m365_users.upn_norm`) and of every comparison. */
export function upnNorm(upn: string): string {
  return upn.trim().toLowerCase();
}

/** `alias@domain`, lower case (T-G2). */
export function upnOf(alias: string, domain: string): string {
  return upnNorm(`${alias}@${domain}`);
}

/** "First Last" with spaces trimmed and collapsed, at most 120 characters. */
export function displayNameOf(first: string, last: string): string {
  return `${first} ${last}`.replace(/\s+/g, " ").trim().slice(0, DISPLAY_NAME_MAX_LENGTH).trim();
}

/** 12–64 characters, no whitespace, at least three of: upper case, lower case, digit, symbol (T-G8). */
export function passwordAcceptable(p: string): boolean {
  if (p.length < PASSWORD_MIN_LENGTH || p.length > PASSWORD_MAX_LENGTH || /\s/.test(p)) return false;
  const classes = [/[A-Z]/, /[a-z]/, /[0-9]/, /[^A-Za-z0-9]/].filter((re) => re.test(p)).length;
  return classes >= 3;
}

/**
 * Whether a baja may run (T-G3, T-G9). Order: already disabled → protected (directory role or staff list) → self.
 * `requesterEmail` is null for staff: the self rule does not apply to them; the protected rule always does.
 */
export function canDisable(input: {
  user: { upn: string; enabled: boolean; privileged: boolean };
  requesterEmail: string | null;
  protectedUpns: readonly string[];
}): DisableDecision {
  const upn = upnNorm(input.user.upn);
  if (!input.user.enabled) return "already";
  if (input.user.privileged || input.protectedUpns.some((p) => upnNorm(p) === upn)) return "protected";
  if (input.requesterEmail !== null && upnNorm(input.requesterEmail) === upn) return "self";
  return "ok";
}

/** A free licence of the tenant's default SKU; an unknown total (null, never synced) does not block (T-G4). */
export function licenceAvailable(licences: { total: number | null; consumed: number | null }): boolean {
  if (licences.total === null) return true;
  return (licences.consumed ?? 0) < licences.total;
}

/** licensed = enabled and at least one SKU; enabled = `accountEnabled` (T-G5). */
export function countUsers(users: readonly { accountEnabled: boolean; skuIds: readonly string[] }[]): { licensedUsers: number; enabledUsers: number } {
  let licensedUsers = 0;
  let enabledUsers = 0;
  for (const u of users) {
    if (!u.accountEnabled) continue;
    enabledUsers += 1;
    if (u.skuIds.length > 0) licensedUsers += 1;
  }
  return { licensedUsers, enabledUsers };
}

/**
 * Maps a Graph failure to the API error code (§6 table; T-G6, T-G7). `status` 0 = no answer (timeout, network).
 * Order matters: "already exists" wins over the licence words; licence errors win over a generic 400.
 */
export function graphErrorCode(status: number, code: string, message: string): M365ErrorCode {
  const text = `${code} ${message}`.toLowerCase();
  if (status === 409 || (status === 400 && text.includes("already exists"))) return "m365_usuario_existe";
  if (status === 403 || code === "Authorization_RequestDenied") return "m365_sin_permiso";
  if (status === 404) return "m365_no_encontrado";
  if (status === 0 || status === 429 || status === 503 || status === 504) return "m365_no_disponible";
  if (status === 400 && (text.includes("countviolation") || /licen[cs]e/.test(text))) return "m365_sin_licencias";
  return "m365_error";
}

/** Subject of the mesa ticket of a change: "Microsoft 365: alta de ana@empresa.com". */
export function changeTicketSubject(action: M365Action, upn: string): string {
  return `Microsoft 365: ${action} de ${upnNorm(upn)}`;
}

const SKU_NAMES: Record<string, string> = {
  O365_BUSINESS_ESSENTIALS: "Microsoft 365 Empresa Básico",
  O365_BUSINESS_PREMIUM: "Microsoft 365 Empresa Estándar",
  SPB: "Microsoft 365 Empresa Premium",
};

/** Spanish name of a Microsoft SKU part number (§5.1 `GET /accounts/:id/m365/skus`); unknown → the part number. */
export function skuName(skuPartNumber: string): string {
  return SKU_NAMES[skuPartNumber] ?? skuPartNumber;
}
