import { auth } from "@/auth";

/** Server-side calls to the modules with the user's Keycloak token (ADR-0006). Never used from the browser. */
export type Service = "catalogo" | "ventas" | "clientes" | "mesa" | "monitoreo" | "notificaciones";

const urls: Record<Service, string> = {
  catalogo: process.env["CATALOGO_URL"] ?? "http://localhost:3010",
  ventas: process.env["VENTAS_URL"] ?? "http://localhost:3011",
  clientes: process.env["CLIENTES_URL"] ?? "http://localhost:3012",
  mesa: process.env["MESA_URL"] ?? "http://localhost:3013",
  monitoreo: process.env["MONITOREO_URL"] ?? "http://localhost:3014",
  notificaciones: process.env["NOTIFICACIONES_URL"] ?? "http://localhost:3015",
};

/** One entry of a problem+json `errors` list: Zod issues (English) or a domain code with a Spanish message (CONTRACT §4.0). */
export interface ApiErrorItem {
  path: string;
  message: string;
  code?: string | undefined;
}

export class ApiError extends Error {
  constructor(
    public readonly status: number,
    message: string,
    public readonly errors: ApiErrorItem[] = [],
  ) {
    super(message);
  }
}

export async function api<T>(service: Service, path: string, init: { method?: string; body?: unknown } = {}): Promise<T> {
  const session = await auth();
  const res = await fetch(`${urls[service]}/api/v1${path}`, {
    method: init.method ?? "GET",
    headers: { "content-type": "application/json", ...(session?.accessToken ? { authorization: `Bearer ${session.accessToken}` } : {}) },
    ...(init.body === undefined ? {} : { body: JSON.stringify(init.body) }),
    cache: "no-store",
    signal: AbortSignal.timeout(30_000),
  });
  if (res.status === 204) return undefined as T;
  const json: unknown = await res.json().catch(() => null);
  if (!res.ok) {
    const p = (json ?? {}) as { detail?: string; errors?: ApiErrorItem[] };
    throw new ApiError(res.status, p.detail ?? `${service} ${res.status}`, Array.isArray(p.errors) ? p.errors : []);
  }
  return json as T;
}

/** Swallows a failing service into an empty value so one module being down does not blank the whole ERP. */
export async function tryApi<T>(service: Service, path: string, fallback: T): Promise<T> {
  try {
    return await api<T>(service, path);
  } catch (err) {
    console.error(`[erp] ${service} ${path}:`, err instanceof Error ? err.message : err);
    return fallback;
  }
}

export type ApiResult<T> = { ok: true; data: T } | { ok: false; status: number | null; message: string };

/** Next.js signals redirects, notFound() and dynamic rendering with errors that carry a `digest`: never swallow those. */
export function isNextControlFlow(err: unknown): boolean {
  return typeof err === "object" && err !== null && "digest" in err && typeof (err as { digest?: unknown }).digest === "string";
}

/**
 * Never throws for a service failure, but keeps it visible: for panels where an empty fallback would mislead
 * (help desk, SLA, monitoring — trap #54). `status` is null when the service could not be reached.
 */
export async function apiResult<T>(service: Service, path: string): Promise<ApiResult<T>> {
  try {
    return { ok: true, data: await api<T>(service, path) };
  } catch (err) {
    if (isNextControlFlow(err)) throw err;
    console.error(`[erp] ${service} ${path}:`, err instanceof Error ? err.message : err);
    if (err instanceof ApiError) return { ok: false, status: err.status, message: err.message };
    return { ok: false, status: null, message: err instanceof Error ? err.message : "error" };
  }
}
