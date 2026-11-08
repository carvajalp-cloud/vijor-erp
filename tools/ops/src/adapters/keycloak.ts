/**
 * Keycloak admin access for the realm partial export and `ops admin` (CONTRACT §9.2, D27): client credentials of
 * the confidential client `vijor-ops`; in dev only (`BACKUP_ENV=dev`), fallback to the master admin from
 * `KEYCLOAK_ADMIN*`. Tokens are never logged.
 */
import type { OpsEnv } from "../env.js";

import { registerSecret } from "./exec.js";

export type KeycloakConn = Pick<
  OpsEnv,
  "KEYCLOAK_URL" | "KEYCLOAK_REALM" | "VIJOR_OPS_CLIENT_ID" | "VIJOR_OPS_SECRET" | "KEYCLOAK_ADMIN" | "KEYCLOAK_ADMIN_PASSWORD"
> & { BACKUP_ENV?: OpsEnv["BACKUP_ENV"] | undefined };

async function tokenRequest(url: string, form: Record<string, string>): Promise<string> {
  const res = await fetch(url, {
    method: "POST",
    headers: { "content-type": "application/x-www-form-urlencoded" },
    body: new URLSearchParams(form).toString(),
    signal: AbortSignal.timeout(20_000),
  });
  if (!res.ok) throw new Error(`token request failed: HTTP ${res.status}`);
  const body = (await res.json()) as { access_token?: unknown };
  if (typeof body.access_token !== "string") throw new Error("token response without access_token");
  registerSecret(body.access_token);
  return body.access_token;
}

/** Token of `vijor-ops` (client credentials). */
export async function opsClientToken(kc: KeycloakConn): Promise<string> {
  if (!kc.VIJOR_OPS_SECRET) throw new Error("VIJOR_OPS_SECRET is required");
  return tokenRequest(`${kc.KEYCLOAK_URL}/realms/${kc.KEYCLOAK_REALM}/protocol/openid-connect/token`, {
    grant_type: "client_credentials",
    client_id: kc.VIJOR_OPS_CLIENT_ID,
    client_secret: kc.VIJOR_OPS_SECRET,
  });
}

/** Admin token for the realm export: vijor-ops, or the master admin in dev only. */
export async function exportToken(kc: KeycloakConn): Promise<{ token: string; via: "vijor-ops" | "master-admin" }> {
  let firstError: unknown = null;
  if (kc.VIJOR_OPS_SECRET) {
    try {
      return { token: await opsClientToken(kc), via: "vijor-ops" };
    } catch (e) {
      firstError = e;
    }
  }
  if (kc.BACKUP_ENV === "dev" && kc.KEYCLOAK_ADMIN && kc.KEYCLOAK_ADMIN_PASSWORD) {
    const token = await tokenRequest(`${kc.KEYCLOAK_URL}/realms/master/protocol/openid-connect/token`, {
      grant_type: "password",
      client_id: "admin-cli",
      username: kc.KEYCLOAK_ADMIN,
      password: kc.KEYCLOAK_ADMIN_PASSWORD,
    });
    return { token, via: "master-admin" };
  }
  if (firstError instanceof Error) throw firstError;
  if (firstError !== null) throw new Error("vijor-ops token request failed");
  throw new Error("Keycloak export needs VIJOR_OPS_SECRET (or KEYCLOAK_ADMIN* with BACKUP_ENV=dev)");
}

/** Partial export of the realm (clients, groups, roles; secrets masked by Keycloak). */
export async function partialExport(kc: KeycloakConn): Promise<Buffer> {
  const { token } = await exportToken(kc);
  const res = await fetch(`${kc.KEYCLOAK_URL}/admin/realms/${kc.KEYCLOAK_REALM}/partial-export?exportClients=true&exportGroupsAndRoles=true`, {
    method: "POST",
    headers: { authorization: `Bearer ${token}` },
    signal: AbortSignal.timeout(60_000),
  });
  if (!res.ok) throw new Error(`realm partial export failed: HTTP ${res.status}`);
  const buf = Buffer.from(await res.arrayBuffer());
  JSON.parse(buf.toString("utf8"));
  return buf;
}

/** Client ids present in a realm export (used by the drill). */
export function clientIdsOf(realm: unknown): string[] {
  if (typeof realm !== "object" || realm === null) return [];
  const clients = (realm as { clients?: unknown }).clients;
  if (!Array.isArray(clients)) return [];
  return clients
    .map((c: unknown) => (typeof c === "object" && c !== null ? (c as { clientId?: unknown }).clientId : undefined))
    .filter((x): x is string => typeof x === "string");
}

export const REQUIRED_REALM_CLIENTS = ["erp", "portal", "tecnico", "clientes-service", "vijor-ops"] as const;
