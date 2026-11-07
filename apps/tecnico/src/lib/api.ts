import { NextResponse } from "next/server";
import type { ZodType, ZodTypeDef } from "zod";

import { auth } from "@/auth";
import { NO_STORE, type ProblemItem, invalidData, problem, sessionExpired } from "@/lib/problem";
import { t } from "@/lib/t";

/**
 * Server-side calls from the route handlers to mesa with the technician's Keycloak token (ADR-0006, CONTRACT §10.3).
 * The PWA talks only to mesa (trap #37); never imported by client code, so the browser never holds a token or a service URL.
 */
export type Service = "mesa";

const urls: Record<Service, string> = {
  mesa: process.env["MESA_URL"] ?? "http://localhost:3013",
};

/** Below the client's 15-s send timeout, so the PWA receives a 504 (kept pending) instead of an abort. */
const UPSTREAM_TIMEOUT_MS = 12_000;

export class ApiError extends Error {
  constructor(
    public readonly status: number,
    message: string,
    public readonly errors: ProblemItem[] = [],
  ) {
    super(message);
  }
}

/** An upstream success with its status (200 or 201) and whether mesa answered from its idempotency ledger (N3). */
export interface Upstream<T> {
  status: number;
  data: T;
  replayed: boolean;
}

export interface ApiInit {
  method?: string | undefined;
  body?: unknown;
  /** The caller's already-checked token; read from the session when absent. */
  accessToken?: string | undefined;
}

/** The session's access token when it is usable: null without a session, without a token or after a failed refresh. */
export async function accessToken(): Promise<string | null> {
  const session = await auth();
  return session?.accessToken && !session.error ? session.accessToken : null;
}

function expired(): ApiError {
  return new ApiError(401, "sesión vencida", [{ path: "", code: "session_expired", message: "Inicia sesión de nuevo" }]);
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

async function call<T>(service: Service, path: string, init: { method: string; headers: Record<string, string>; body?: BodyInit }, token: string): Promise<Upstream<T>> {
  const res = await fetch(`${urls[service]}/api/v1${path}`, {
    method: init.method,
    headers: { ...init.headers, authorization: `Bearer ${token}` },
    ...(init.body === undefined ? {} : { body: init.body }),
    cache: "no-store",
    signal: AbortSignal.timeout(UPSTREAM_TIMEOUT_MS),
  });
  const data: unknown = res.status === 204 ? null : await res.json().catch(() => null);
  if (!res.ok) {
    const p = data && typeof data === "object" ? (data as { detail?: unknown; errors?: unknown }) : {};
    throw new ApiError(res.status, typeof p.detail === "string" && p.detail ? p.detail : `${service} ${res.status}`, problemItems(p.errors));
  }
  return { status: res.status, data: data as T, replayed: res.headers.get("idempotent-replayed") === "true" };
}

/** JSON call keeping the upstream status. Throws ApiError (401 `session_expired` when there is no usable token). */
export async function apiCall<T>(service: Service, path: string, init: ApiInit = {}): Promise<Upstream<T>> {
  const token = init.accessToken ?? (await accessToken());
  if (!token) throw expired();
  return call<T>(
    service,
    path,
    { method: init.method ?? "GET", headers: { "content-type": "application/json" }, ...(init.body === undefined ? {} : { body: JSON.stringify(init.body) }) },
    token,
  );
}

/** JSON call returning only the body (erp's `api()` shape), e.g. for the bootstrap reads. */
export async function api<T>(service: Service, path: string, init: ApiInit = {}): Promise<T> {
  return (await apiCall<T>(service, path, init)).data;
}

/** Raw body to mesa (photos: `image/jpeg|png|webp`, at most 5 MiB, checked by the route handler first). */
export async function apiRaw<T>(path: string, init: { method?: string | undefined; body: ArrayBuffer; contentType: string; accessToken?: string | undefined }): Promise<Upstream<T>> {
  const token = init.accessToken ?? (await accessToken());
  if (!token) throw expired();
  return call<T>("mesa", path, { method: init.method ?? "POST", headers: { "content-type": init.contentType }, body: init.body }, token);
}

/** Upstream success → the same JSON with the same status, `cache-control: no-store` (and the replay marker). */
export function relay<T>(upstream: Upstream<T>): NextResponse {
  const headers: Record<string, string> = { ...NO_STORE, ...(upstream.replayed ? { "idempotent-replayed": "true" } : {}) };
  if (upstream.status === 204) return new NextResponse(null, { status: 204, headers });
  return NextResponse.json(upstream.data, { status: upstream.status, headers });
}

/** Any failure → `{ status, detail, errors }`: mesa's problem as is, 401 → `session_expired`, network → 502, timeout → 504. */
export function fromError(err: unknown, label: string): NextResponse {
  if (err instanceof ApiError) return err.status === 401 ? sessionExpired() : problem(err.status, err.message, err.errors);
  console.error(`[tecnico] ${label}:`, err instanceof Error ? err.message : err);
  const timedOut = err instanceof Error && (err.name === "TimeoutError" || err.name === "AbortError");
  return timedOut
    ? problem(504, t.errors.upstream_timeout, [{ path: "", code: "upstream_timeout", message: t.errors.upstream_timeout }])
    : problem(502, t.errors.upstream_unavailable, [{ path: "", code: "upstream_unavailable", message: t.errors.upstream_unavailable }]);
}

/** Runs one upstream call and answers the browser: `return forward("checkin", () => apiCall("mesa", …))`. */
export async function forward<T>(label: string, run: () => Promise<Upstream<T>>): Promise<NextResponse> {
  try {
    return relay(await run());
  } catch (err) {
    return fromError(err, label);
  }
}

/** Parses a JSON body with the op's schema; failures become the 400 `{ status, detail: "datos inválidos", errors }`. */
export async function parseBody<T>(req: Request, schema: ZodType<T, ZodTypeDef, unknown>): Promise<{ ok: true; data: T } | { ok: false; response: NextResponse }> {
  const raw: unknown = await req.json().catch(() => undefined);
  const parsed = schema.safeParse(raw);
  if (parsed.success) return { ok: true, data: parsed.data };
  return { ok: false, response: invalidData(parsed.error.issues) };
}
