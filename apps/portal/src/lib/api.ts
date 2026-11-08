import { notFound, redirect } from "next/navigation";
import { NextResponse } from "next/server";
import type { ZodType, ZodTypeDef } from "zod";

import { auth } from "@/auth";
import { DEV_USER_HEADER, devIdentityEnabled, encodeDevUser } from "@/lib/dev-identity";
import { NO_STORE, type ProblemItem, invalidData, noAccess, notFoundProblem, problem, sessionExpired } from "@/lib/problem";
import { isPortalCustomer } from "@/lib/route-decision";
import { t } from "@/lib/t";

/**
 * Server-side calls from pages and route handlers to the services (CONTRACT D2, §12.1): the session's access token
 * (+ the dev identity header when `PORTAL_DEV_IDENTITY=true`), a 12-s timeout (35/45 s for the M365 handlers), answers
 * validated with Zod. Never imported by client components: the browser never holds a token or a service URL.
 */
export type Service = "clientes" | "mesa" | "monitoreo" | "facturacion" | "reportes";

const urls: Record<Service, string> = {
  clientes: process.env["CLIENTES_URL"] ?? "http://localhost:3012",
  mesa: process.env["MESA_URL"] ?? "http://localhost:3013",
  monitoreo: process.env["MONITOREO_URL"] ?? "http://localhost:3014",
  facturacion: process.env["FACTURACION_URL"] ?? "http://localhost:3016",
  reportes: process.env["REPORTES_URL"] ?? "http://localhost:3019",
};

export const DEFAULT_TIMEOUT_MS = 12_000;
export const M365_ALTA_TIMEOUT_MS = 35_000;
export const M365_BAJA_TIMEOUT_MS = 45_000;

export class ApiError extends Error {
  constructor(
    public readonly status: number,
    message: string,
    public readonly errors: ProblemItem[] = [],
  ) {
    super(message);
  }
  get code(): string | undefined {
    return this.errors.find((e) => e.code)?.code;
  }
}

/** Who calls: the token, and the dev header when enabled. */
export interface Identity {
  token: string;
  devUser: string | null;
  accountId: string;
}

/** The signed-in customer's identity, or null (no usable session, or not a portal customer). */
export async function identity(): Promise<Identity | null> {
  const session = await auth();
  if (!session?.accessToken || session.error || !isPortalCustomer(session) || !session.accountId) return null;
  const devUser = devIdentityEnabled()
    ? encodeDevUser({ sub: session.sub ?? "", name: session.user?.name, email: session.user?.email, accountId: session.accountId })
    : null;
  return { token: session.accessToken, devUser, accountId: session.accountId };
}

function headersOf(id: Identity, extra: Record<string, string> = {}): Record<string, string> {
  return { ...extra, authorization: `Bearer ${id.token}`, ...(id.devUser ? { [DEV_USER_HEADER]: id.devUser } : {}) };
}

function problemItems(value: unknown): ProblemItem[] {
  if (!Array.isArray(value)) return [];
  return value.flatMap((entry: unknown): ProblemItem[] => {
    if (!entry || typeof entry !== "object") return [];
    const e = entry as Record<string, unknown>;
    const code = typeof e["code"] === "string" ? e["code"] : undefined;
    return [{ path: typeof e["path"] === "string" ? e["path"] : "", message: typeof e["message"] === "string" ? e["message"] : "", ...(code ? { code } : {}) }];
  });
}

export interface CallInit<T> {
  method?: string | undefined;
  body?: unknown;
  schema: ZodType<T, ZodTypeDef, unknown>;
  timeoutMs?: number | undefined;
  identity?: Identity | null | undefined;
}

export interface Upstream<T> {
  status: number;
  data: T;
  replayed: boolean;
}

/** JSON call; throws ApiError (401 without identity, the service's problem, 502 for an answer of the wrong shape). */
export async function call<T>(service: Service, path: string, init: CallInit<T>): Promise<Upstream<T>> {
  const id = init.identity ?? (await identity());
  if (!id) throw new ApiError(401, t("common.sessionExpired"), [{ path: "", code: "session_expired", message: t("common.sessionExpired") }]);
  const res = await fetch(`${urls[service]}/api/v1${path}`, {
    method: init.method ?? "GET",
    headers: headersOf(id, init.body === undefined ? {} : { "content-type": "application/json" }),
    ...(init.body === undefined ? {} : { body: JSON.stringify(init.body) }),
    cache: "no-store",
    signal: AbortSignal.timeout(init.timeoutMs ?? DEFAULT_TIMEOUT_MS),
  });
  const data: unknown = res.status === 204 ? null : await res.json().catch(() => null);
  if (!res.ok) {
    const p = data && typeof data === "object" ? (data as { detail?: unknown; errors?: unknown }) : {};
    throw new ApiError(res.status, typeof p.detail === "string" && p.detail ? p.detail : `${service} ${res.status}`, problemItems(p.errors));
  }
  const parsed = init.schema.safeParse(data);
  if (!parsed.success) {
    console.error(`[portal] ${service} ${path}: unexpected answer`, parsed.error.issues.slice(0, 3));
    throw new ApiError(502, t("common.error"), [{ path: "", code: "respuesta_invalida", message: t("common.error") }]);
  }
  return { status: res.status, data: parsed.data, replayed: res.headers.get("idempotent-replayed") === "true" };
}

/** Raw call for PDF streams: the upstream Response as is (the caller checks `ok`). */
export async function callRaw(service: Service, path: string, id: Identity, timeoutMs = 30_000): Promise<Response> {
  return fetch(`${urls[service]}/api/v1${path}`, { headers: headersOf(id), cache: "no-store", signal: AbortSignal.timeout(timeoutMs) });
}

/** Public call without identity (the tokenized report download, §19 M5). */
export async function callPublic(service: Service, path: string, timeoutMs = 30_000): Promise<Response> {
  return fetch(`${urls[service]}/api/v1${path}`, { cache: "no-store", signal: AbortSignal.timeout(timeoutMs) });
}

// ── pages ────────────────────────────────────────────────────────────────────
export type Loaded<T> = { ok: true; data: T } | { ok: false; status: number };

/** A page read that never throws: the page shows an explicit "no disponible" for a failed panel. 401 → /login. */
export async function load<T>(service: Service, path: string, schema: ZodType<T, ZodTypeDef, unknown>): Promise<Loaded<T>> {
  try {
    return { ok: true, data: (await call(service, path, { schema })).data };
  } catch (err) {
    if (err instanceof ApiError && err.status === 401) redirect("/login");
    if (!(err instanceof ApiError)) console.error(`[portal] ${service} ${path}:`, err instanceof Error ? err.message : err);
    return { ok: false, status: err instanceof ApiError ? err.status : 0 };
  }
}

/** A detail page read: a 404 (another account's id, D3) renders the not-found page. */
export async function loadOrNotFound<T>(service: Service, path: string, schema: ZodType<T, ZodTypeDef, unknown>): Promise<Loaded<T>> {
  const r = await load(service, path, schema);
  if (!r.ok && (r.status === 404 || r.status === 400)) notFound();
  return r;
}

// ── route handlers ───────────────────────────────────────────────────────────
/** Upstream success → the same JSON with the same status, no-store (and the replay marker). */
export function relay<T>(upstream: Upstream<T>): NextResponse {
  const headers: Record<string, string> = { ...NO_STORE, ...(upstream.replayed ? { "idempotent-replayed": "true" } : {}) };
  if (upstream.status === 204) return new NextResponse(null, { status: 204, headers });
  return NextResponse.json(upstream.data, { status: upstream.status, headers });
}

/** Any failure → `{ status, detail, errors }`: the service's problem as is, 404 → Spanish not-found, network → 502, timeout → 504. */
export function fromError(err: unknown, label: string): NextResponse {
  if (err instanceof ApiError) {
    if (err.status === 401) return sessionExpired();
    if (err.status === 404) return notFoundProblem();
    return problem(err.status, err.message, err.errors);
  }
  console.error(`[portal] ${label}:`, err instanceof Error ? err.message : err);
  const timedOut = err instanceof Error && (err.name === "TimeoutError" || err.name === "AbortError");
  return timedOut
    ? problem(504, t("common.error"), [{ path: "", code: "upstream_timeout", message: t("common.error") }])
    : problem(502, t("common.error"), [{ path: "", code: "upstream_unavailable", message: t("common.error") }]);
}

/** The identity of a route handler, or the 401/403 answer to return. */
export async function requireIdentity(): Promise<{ ok: true; id: Identity } | { ok: false; response: NextResponse }> {
  const session = await auth();
  if (!session?.accessToken || session.error) return { ok: false, response: sessionExpired() };
  const id = await identity();
  return id ? { ok: true, id } : { ok: false, response: noAccess() };
}

/** Parses a JSON body; failures become the 400 problem. */
export async function parseBody<T>(req: Request, schema: ZodType<T, ZodTypeDef, unknown>): Promise<{ ok: true; data: T } | { ok: false; response: NextResponse }> {
  const raw: unknown = await req.json().catch(() => undefined);
  const parsed = schema.safeParse(raw);
  if (parsed.success) return { ok: true, data: parsed.data };
  return { ok: false, response: invalidData(parsed.error.issues) };
}

/** Streams an upstream PDF to the browser (attachment), or answers its problem (404 → Spanish not-found). */
export async function streamPdf(run: () => Promise<Response>, label: string): Promise<Response> {
  try {
    const res = await run();
    if (!res.ok) {
      if (res.status === 404 || res.status === 400) return notFoundProblem();
      if (res.status === 401) return sessionExpired();
      const body: unknown = await res.json().catch(() => null);
      const p = body && typeof body === "object" ? (body as { detail?: unknown; errors?: unknown }) : {};
      return problem(res.status, typeof p.detail === "string" ? p.detail : t("common.error"), problemItems(p.errors));
    }
    const headers = new Headers(NO_STORE);
    headers.set("content-type", res.headers.get("content-type") ?? "application/pdf");
    const disposition = res.headers.get("content-disposition");
    if (disposition) headers.set("content-disposition", disposition);
    const length = res.headers.get("content-length");
    if (length) headers.set("content-length", length);
    return new Response(res.body, { status: 200, headers });
  } catch (err) {
    return fromError(err, label);
  }
}
