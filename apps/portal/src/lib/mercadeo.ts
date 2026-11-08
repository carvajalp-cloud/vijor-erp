import { z } from "zod";

/**
 * Server-only client of mercadeo's public preference endpoints (CONTRACT D25, F7, §5.2, §5.5, §13.2). Imported only
 * by the `/preferencias/[token]` page and the `/api/preferencias/[token]` route handler (server code): the browser
 * never sees `MERCADEO_URL`. No session, no token header: these two endpoints are `@Public()` in mercadeo and the
 * contact point's 48-hex token is the only credential. 5-s timeout; answers validated with Zod; never throws.
 */
export const MERCADEO_TIMEOUT_MS = 5_000;

/** The contact point token: `randomBytes(24)` as 48 lowercase hex characters (D25). Checked before any call. */
export const PREFERENCE_TOKEN = /^[0-9a-f]{48}$/;

export function isPreferenceToken(value: unknown): value is string {
  return typeof value === "string" && PREFERENCE_TOKEN.test(value);
}

function baseUrl(): string {
  return (process.env["MERCADEO_URL"] ?? "http://localhost:3018").replace(/\/+$/, "");
}

export const preferenceSchema = z.object({
  channel: z.enum(["whatsapp", "email"]),
  masked: z.string().min(1).max(320),
  status: z.enum(["sin_respuesta", "aceptado", "baja"]),
});
export type Preference = z.infer<typeof preferenceSchema>;

const optOutSchema = z.object({ status: z.literal("baja") });

export type LookupResult = { kind: "found"; preference: Preference } | { kind: "not_found" } | { kind: "error" };
export type OptOutResult = { kind: "done" } | { kind: "not_found" } | { kind: "error" };

type Fetch = typeof fetch;

async function request(path: string, method: "GET" | "POST", fetchImpl: Fetch): Promise<Response> {
  return fetchImpl(`${baseUrl()}/api/v1${path}`, {
    method,
    cache: "no-store",
    headers: { accept: "application/json" },
    signal: AbortSignal.timeout(MERCADEO_TIMEOUT_MS),
  });
}

/** `GET /public/preferences/:token` → the masked address and status; 404 (bad/unknown token) → `not_found`. */
export async function lookupPreference(token: string, fetchImpl: Fetch = fetch): Promise<LookupResult> {
  if (!isPreferenceToken(token)) return { kind: "not_found" };
  try {
    const res = await request(`/public/preferences/${token}`, "GET", fetchImpl);
    if (res.status === 404 || res.status === 400) return { kind: "not_found" };
    if (res.status !== 200) return { kind: "error" };
    const parsed = preferenceSchema.safeParse(await res.json());
    return parsed.success ? { kind: "found", preference: parsed.data } : { kind: "error" };
  } catch (err) {
    console.error("[portal] mercadeo preference lookup:", err instanceof Error ? err.message : err);
    return { kind: "error" };
  }
}

/** `POST /public/preferences/:token/opt-out` (idempotent, 200 for a known token); 404 → `not_found`. */
export async function optOutPreference(token: string, fetchImpl: Fetch = fetch): Promise<OptOutResult> {
  if (!isPreferenceToken(token)) return { kind: "not_found" };
  try {
    const res = await request(`/public/preferences/${token}/opt-out`, "POST", fetchImpl);
    if (res.status === 404 || res.status === 400) return { kind: "not_found" };
    if (res.status !== 200 && res.status !== 201) return { kind: "error" };
    return optOutSchema.safeParse(await res.json()).success ? { kind: "done" } : { kind: "error" };
  } catch (err) {
    console.error("[portal] mercadeo opt-out:", err instanceof Error ? err.message : err);
    return { kind: "error" };
  }
}
