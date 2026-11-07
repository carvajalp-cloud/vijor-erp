import { auth } from "@/auth";

/** Server-side calls to the modules with the user's Keycloak token (ADR-0006). Never used from the browser. */
export type Service = "catalogo" | "ventas" | "clientes" | "mesa" | "notificaciones";

const urls: Record<Service, string> = {
  catalogo: process.env["CATALOGO_URL"] ?? "http://localhost:3010",
  ventas: process.env["VENTAS_URL"] ?? "http://localhost:3011",
  clientes: process.env["CLIENTES_URL"] ?? "http://localhost:3012",
  mesa: process.env["MESA_URL"] ?? "http://localhost:3013",
  notificaciones: process.env["NOTIFICACIONES_URL"] ?? "http://localhost:3015",
};

export class ApiError extends Error {
  constructor(
    public readonly status: number,
    message: string,
    public readonly errors: { path: string; message: string }[] = [],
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
    const p = (json ?? {}) as { detail?: string; errors?: { path: string; message: string }[] };
    throw new ApiError(res.status, p.detail ?? `${service} ${res.status}`, p.errors ?? []);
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
