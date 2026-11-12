/**
 * `ops admin <svc> <METHOD> <path> [--body <json>] [--base-url <url>]` — post-deploy admin calls (F1 step 4) with
 * the `vijor-ops` client-credentials token, to the internal URL `http://<svc>:3000` (never through the edge).
 * Example: `ops admin catalogo POST /api/v1/admin/republish`.
 */
import { opsClientToken, type KeycloakConn } from "../adapters/keycloak.js";
import { CheckFailedError, PreconditionError } from "../adapters/support.js";

const SERVICES = new Set([
  "catalogo",
  "ventas",
  "clientes",
  "mesa",
  "integraciones",
  "notificaciones",
  "facturacion",
  "contabilidad",
  "mercadeo",
  "reportes",
]);

export interface AdminCall {
  service: string;
  method: string;
  path: string;
  body?: string | undefined;
  baseUrl?: string | undefined;
}

export function adminUrl(call: AdminCall): string {
  if (!SERVICES.has(call.service)) throw new PreconditionError(`admin: unknown service ${call.service}`);
  if (!/^\/[A-Za-z0-9/_\-.?=&%]*$/.test(call.path)) throw new PreconditionError("admin: path must start with / (e.g. /api/v1/admin/republish)");
  const base = (call.baseUrl ?? `http://${call.service}:3000`).replace(/\/$/, "");
  return `${base}${call.path}`;
}

export async function runAdmin(kc: KeycloakConn, call: AdminCall): Promise<{ status: number; body: string }> {
  const method = call.method.toUpperCase();
  if (!["GET", "POST", "PUT", "PATCH", "DELETE"].includes(method)) throw new PreconditionError(`admin: method ${call.method}`);
  if (call.body !== undefined) {
    try {
      JSON.parse(call.body);
    } catch {
      throw new PreconditionError("admin: --body must be JSON");
    }
  }
  const url = adminUrl(call);
  const token = await opsClientToken(kc);
  const res = await fetch(url, {
    method,
    headers: { authorization: `Bearer ${token}`, ...(call.body !== undefined ? { "content-type": "application/json" } : {}) },
    ...(call.body !== undefined ? { body: call.body } : {}),
    signal: AbortSignal.timeout(120_000),
  });
  const body = await res.text();
  if (!res.ok) throw new CheckFailedError(`admin ${call.service} ${method} ${call.path}: HTTP ${res.status} ${body.slice(0, 300)}`);
  return { status: res.status, body };
}
