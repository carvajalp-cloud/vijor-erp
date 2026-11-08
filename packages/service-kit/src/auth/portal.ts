import { createParamDecorator, type ExecutionContext, ForbiddenException } from "@nestjs/common";
import type { Request } from "express";

import { currentEnv } from "../env.js";

import type { AuthUser } from "./jwt.js";

/** Phase 5 (CONTRACT §4.2, D3/D4): the customer role of the portal. */
export const CUSTOMER_ROLE = "cliente";
/** Any of these makes a user staff: a staff user never passes a portal endpoint, even when it also holds `cliente`. */
export const STAFF_ROLES = ["admin", "ventas", "tecnico", "coordinador", "contador"] as const;
export type StaffRole = (typeof STAFF_ROLES)[number];

const PORTAL_CLIENT_ID = "portal";
const SOLO_CLIENTES = "Esta sección es solo para clientes";
/** Phase 7 (D25): the `acr` a portal token must carry when `PORTAL_MFA_ENFORCED=true`. */
export const PORTAL_MFA_ACR = "mfa";
const MFA_REQUERIDO = "Necesitas entrar con verificación en dos pasos.";

export interface PortalAccountOptions {
  /** `PORTAL_MFA_ENFORCED`: refuse a user whose `acr` is not "mfa" (verified token and dev header alike). */
  mfaEnforced?: boolean | undefined;
}

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/** True when the user holds any staff role. */
export function hasStaffRole(user: Pick<AuthUser, "roles"> | undefined): boolean {
  return !!user && user.roles.some((r) => (STAFF_ROLES as readonly string[]).includes(r));
}

function mfaRequerido(): ForbiddenException {
  return new ForbiddenException({ message: MFA_REQUERIDO, errors: [{ path: "", code: "mfa_requerido", message: MFA_REQUERIDO }] });
}

function soloClientes(): ForbiddenException {
  return new ForbiddenException({ message: SOLO_CLIENTES, errors: [{ path: "", code: "solo_clientes", message: SOLO_CLIENTES }] });
}

/**
 * The account of a portal user (D4): role `cliente` + `accountId` claim + no STAFF_ROLES role
 * + (only when `user.viaToken`, i.e. a verified JWT) `clientId === "portal"`; anything else → 403 solo_clientes.
 * Under AUTH_DISABLED the dev header's `clientId`, when present, must also be "portal".
 * Phase 7 (D25): after those checks, `opts.mfaEnforced` and `user.acr !== "mfa"` → 403 mfa_requerido.
 */
export function portalAccountOf(user: AuthUser | undefined, opts?: PortalAccountOptions): string {
  if (!user) throw soloClientes();
  if (!user.roles.includes(CUSTOMER_ROLE)) throw soloClientes();
  if (hasStaffRole(user)) throw soloClientes();
  if (!user.accountId || !UUID.test(user.accountId)) throw soloClientes();
  if (user.viaToken === true && user.clientId !== PORTAL_CLIENT_ID) throw soloClientes();
  if (user.viaToken !== true && user.clientId !== undefined && user.clientId !== PORTAL_CLIENT_ID) throw soloClientes();
  if (opts?.mfaEnforced === true && user.acr !== PORTAL_MFA_ACR) throw mfaRequerido();
  return user.accountId;
}

/** Handler parameter: the signed-in customer's account id (the only account a `/portal/*` endpoint may touch). */
export const PortalAccount = createParamDecorator((_data: unknown, ctx: ExecutionContext): string => {
  return portalAccountOf(ctx.switchToHttp().getRequest<Request & { user?: AuthUser }>().user, { mfaEnforced: currentEnv().PORTAL_MFA_ENFORCED });
});
