import { auth } from "@/auth";

/** Server-side calls to the modules with the user's Keycloak token (ADR-0006). Never used from the browser. */
export type Service = "catalogo" | "ventas" | "clientes" | "mesa" | "integraciones" | "notificaciones" | "facturacion" | "reportes" | "contabilidad" | "mercadeo";

const urls: Record<Service, string> = {
  catalogo: process.env["CATALOGO_URL"] ?? "http://localhost:3010",
  ventas: process.env["VENTAS_URL"] ?? "http://localhost:3011",
  clientes: process.env["CLIENTES_URL"] ?? "http://localhost:3012",
  mesa: process.env["MESA_URL"] ?? "http://localhost:3013",
  // Phase 8 (ADR-0016): the integration with Vijor NetOps (controls of the promises, technical notices, monthly usage)
  integraciones: process.env["INTEGRACIONES_URL"] ?? "http://localhost:3014",
  notificaciones: process.env["NOTIFICACIONES_URL"] ?? "http://localhost:3015",
  facturacion: process.env["FACTURACION_URL"] ?? "http://localhost:3016",
  // Phase 5 (§12.2): monthly reports and the access log
  reportes: process.env["REPORTES_URL"] ?? "http://localhost:3019",
  // Phase 6 (§13.3): accounting and marketing
  contabilidad: process.env["CONTABILIDAD_URL"] ?? "http://localhost:3017",
  mercadeo: process.env["MERCADEO_URL"] ?? "http://localhost:3018",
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

export async function api<T>(service: Service, path: string, init: { method?: string; body?: unknown; timeoutMs?: number } = {}): Promise<T> {
  const session = await auth();
  const res = await fetch(`${urls[service]}/api/v1${path}`, {
    method: init.method ?? "GET",
    headers: { "content-type": "application/json", ...(session?.accessToken ? { authorization: `Bearer ${session.accessToken}` } : {}) },
    ...(init.body === undefined ? {} : { body: JSON.stringify(init.body) }),
    cache: "no-store",
    // Phase 5: the staff Microsoft 365 alta/baja wait longer (several Graph calls of up to 10 s each, §19 B5)
    signal: AbortSignal.timeout(init.timeoutMs ?? 30_000),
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
 * (help desk, SLA, integrations — trap #54). `status` is null when the service could not be reached.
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

/**
 * A binary document (an invoice or credit-note PDF) proxied to the browser with the user's token (route handlers of
 * /facturacion): the browser never talks to a service. 404 stays 404; any other failure is a short Spanish text.
 */
/** A raw upload (Gastos: the invoice photo) with the user's token; throws ApiError like `api`. */
export async function apiUpload(service: Service, path: string, body: Blob, contentType: string): Promise<void> {
  const session = await auth();
  const res = await fetch(`${urls[service]}/api/v1${path}`, {
    method: "POST",
    headers: { "content-type": contentType, ...(session?.accessToken ? { authorization: `Bearer ${session.accessToken}` } : {}) },
    body,
    cache: "no-store",
    signal: AbortSignal.timeout(30_000),
  });
  if (res.ok) return;
  const p = ((await res.json().catch(() => null)) ?? {}) as { detail?: string; errors?: ApiErrorItem[] };
  throw new ApiError(res.status, p.detail ?? `${service} ${res.status}`, Array.isArray(p.errors) ? p.errors : []);
}

export async function proxyDocument(service: Service, path: string, filename: string): Promise<Response> {
  const session = await auth();
  try {
    const res = await fetch(`${urls[service]}/api/v1${path}`, {
      headers: session?.accessToken ? { authorization: `Bearer ${session.accessToken}` } : {},
      cache: "no-store",
      signal: AbortSignal.timeout(30_000),
    });
    if (!res.ok || !res.body) {
      const text = res.status === 404 ? "Documento no encontrado." : res.status === 403 ? "Tu usuario no tiene acceso a este documento." : "El documento no está disponible en este momento.";
      return new Response(text, { status: res.status === 404 || res.status === 403 ? res.status : 502, headers: { "content-type": "text/plain; charset=utf-8" } });
    }
    return new Response(res.body, {
      status: 200,
      headers: {
        "content-type": res.headers.get("content-type") ?? "application/pdf",
        "content-disposition": `inline; filename="${filename.replace(/[^A-Za-z0-9._-]/g, "_")}"`,
        "cache-control": "no-store",
      },
    });
  } catch (err) {
    console.error(`[erp] ${service} ${path}:`, err instanceof Error ? err.message : err);
    return new Response("El documento no está disponible en este momento.", { status: 502, headers: { "content-type": "text/plain; charset=utf-8" } });
  }
}

const TEXT = { "content-type": "text/plain; charset=utf-8" } as const;

/** The `filename` of an upstream `content-disposition` (the service decides the `-provisional` suffix, §10), sanitized. */
function upstreamFilename(header: string | null): string | null {
  const m = header ? /filename="?([^";]+)"?/i.exec(header) : null;
  const name = m?.[1]?.trim();
  return name ? name.replace(/[^A-Za-z0-9._-]/g, "_") : null;
}

/**
 * Phase 6 (§13.3, F4): a CSV export (contabilidad `/exports/*.csv`, mercadeo `/attribution.csv`) proxied to the browser
 * with the user's token, so the browser never talks to a service. The body is streamed byte for byte (BOM, CRLF); the
 * file name is the service's when it sends one, else `filename`. A refusal keeps the service's Spanish message (400,
 * 403, 404 and 409 keep their status); anything else is a short Spanish text with 502.
 */
export async function proxyCsv(service: Service, path: string, filename: string): Promise<Response> {
  const session = await auth();
  try {
    const res = await fetch(`${urls[service]}/api/v1${path}`, {
      headers: session?.accessToken ? { authorization: `Bearer ${session.accessToken}` } : {},
      cache: "no-store",
      signal: AbortSignal.timeout(120_000),
    });
    if (!res.ok || !res.body) {
      const json = (await res.json().catch(() => null)) as { detail?: string; errors?: ApiErrorItem[] } | null;
      const errs = json?.errors;
      const first = Array.isArray(errs) ? errs[0] : undefined;
      // contabilidad's `datos_invalidos` keeps the raw Zod text in errors[0]; its Spanish text is the problem `detail`
      const message = first?.code === "datos_invalidos" && json?.detail ? json.detail : first?.code ? first.message : res.status === 403 ? "Tu usuario no tiene acceso a esta descarga." : res.status === 401 ? "Tu sesión venció. Sal y vuelve a entrar." : "El archivo no está disponible en este momento.";
      const status = [400, 401, 403, 404, 409].includes(res.status) ? res.status : 502;
      return new Response(message, { status, headers: TEXT });
    }
    const name = upstreamFilename(res.headers.get("content-disposition")) ?? filename.replace(/[^A-Za-z0-9._-]/g, "_");
    return new Response(res.body, {
      status: 200,
      headers: { "content-type": "text/csv; charset=utf-8", "content-disposition": `attachment; filename="${name}"`, "cache-control": "no-store" },
    });
  } catch (err) {
    console.error(`[erp] ${service} ${path}:`, err instanceof Error ? err.message : err);
    return new Response("El archivo no está disponible en este momento.", { status: 502, headers: TEXT });
  }
}
