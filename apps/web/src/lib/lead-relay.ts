/**
 * Phase 13: the site's lead handler on Cloudflare Workers (no private network to the ERP).
 * Browser → /api/leads (this Worker) → Turnstile siteverify → signed POST to `LEADS_ENDPOINT`
 * (https://api.vijornetworks.com/leads, edge allow-list → ventas `POST /api/v1/site/leads`).
 *
 * Signature (same scheme as ventas/src/domain/site-lead.ts, shared test vector):
 *   X-Vijor-Signature: t=<unix seconds>,v1=<hex HMAC-SHA256(LEADS_HMAC_SECRET, "<t>.<raw body>")>
 *   X-Vijor-Delivery:  <uuid>   (one per submission; ventas stores one lead per delivery)
 * Web Crypto only (runs in workerd and in Node 22 for the unit tests).
 */
export interface RelayEnv {
  turnstileSecret?: string | undefined;
  hmacSecret?: string | undefined;
  endpoint?: string | undefined;
  /** dev|test may skip Turnstile without a secret, like ventas always did. */
  envName?: string | undefined;
}

export function relayEnv(env: Readonly<Record<string, string | undefined>> = process.env): RelayEnv {
  return { turnstileSecret: env["TURNSTILE_SECRET"], hmacSecret: env["LEADS_HMAC_SECRET"], endpoint: env["LEADS_ENDPOINT"], envName: env["ENV_NAME"] };
}

const SITEVERIFY = "https://challenges.cloudflare.com/turnstile/v0/siteverify";
const enc = new TextEncoder();

function hex(buf: ArrayBuffer): string {
  return [...new Uint8Array(buf)].map((b) => b.toString(16).padStart(2, "0")).join("");
}

export async function signatureHeader(secret: string, t: number, rawBody: string): Promise<string> {
  const key = await crypto.subtle.importKey("raw", enc.encode(secret), { name: "HMAC", hash: "SHA-256" }, false, ["sign"]);
  const mac = await crypto.subtle.sign("HMAC", key, enc.encode(`${t}.${rawBody}`));
  return `t=${t},v1=${hex(mac)}`;
}

export type TurnstileResult = { ok: true; hostname?: string | undefined } | { ok: false; reason: "sin_token" | "rechazado" | "no_configurado" | "error" };

/** Cloudflare Turnstile siteverify with the visitor's IP. Without a secret only dev|test pass (fail-closed elsewhere). */
export async function verifyTurnstile(token: unknown, ip: string | undefined, env: RelayEnv, fetchImpl: typeof fetch = fetch): Promise<TurnstileResult> {
  if (!env.turnstileSecret) return env.envName === "dev" || env.envName === "test" ? { ok: true } : { ok: false, reason: "no_configurado" };
  if (typeof token !== "string" || token.length === 0 || token.length > 4000) return { ok: false, reason: "sin_token" };
  try {
    const body = new URLSearchParams({ secret: env.turnstileSecret, response: token, ...(ip ? { remoteip: ip } : {}) });
    const res = await fetchImpl(SITEVERIFY, { method: "POST", body, signal: AbortSignal.timeout(5000) });
    const json = (await res.json()) as { success?: boolean; hostname?: string };
    return json.success === true ? { ok: true, hostname: json.hostname } : { ok: false, reason: "rechazado" };
  } catch {
    return { ok: false, reason: "error" };
  }
}

export interface FieldError {
  path: string;
  message: string;
}

/** What the handler answers the browser. `fallback` = the ERP did not answer: the form offers WhatsApp. */
export type RelayOutcome =
  | { status: 201; body: { id: string | null } }
  | { status: 400 | 422; body: { status: number; detail: string; errors: FieldError[] } }
  | { status: 503; body: { status: 503; detail: "erp_no_disponible"; fallback: "whatsapp" } };

const FALLBACK: RelayOutcome = { status: 503, body: { status: 503, detail: "erp_no_disponible", fallback: "whatsapp" } };

/** Signs and sends the verified lead. Timeouts, network errors, 5xx, 401/404 (misconfiguration) → WhatsApp fallback. */
export async function relayLead(
  lead: Record<string, unknown>,
  client: { ip?: string | undefined; userAgent?: string | undefined },
  turnstileHostname: string | undefined,
  env: RelayEnv,
  opts: { fetchImpl?: typeof fetch; now?: () => number; deliveryId?: string } = {},
): Promise<RelayOutcome> {
  if (!env.hmacSecret || !env.endpoint) return FALLBACK;
  const fetchImpl = opts.fetchImpl ?? fetch;
  const { turnstileToken: _t, ...clean } = lead;
  const envelope = {
    lead: clean,
    client: { ...(client.ip ? { ip: client.ip.slice(0, 64) } : {}), ...(client.userAgent ? { userAgent: client.userAgent.slice(0, 300) } : {}) },
    turnstile: { verified: true as const, ...(turnstileHostname ? { hostname: turnstileHostname.slice(0, 200) } : {}) },
  };
  const raw = JSON.stringify(envelope);
  const t = Math.floor((opts.now ?? Date.now)() / 1000);
  try {
    const res = await fetchImpl(env.endpoint, {
      method: "POST",
      headers: {
        "content-type": "application/json",
        "x-vijor-signature": await signatureHeader(env.hmacSecret, t, raw),
        "x-vijor-delivery": opts.deliveryId ?? crypto.randomUUID(),
      },
      body: raw,
      signal: AbortSignal.timeout(8000),
    });
    if (res.status === 201 || res.status === 200) {
      const json = (await res.json().catch(() => ({}))) as { id?: string | null };
      return { status: 201, body: { id: json.id ?? null } };
    }
    if (res.status === 400 || res.status === 422) {
      const json = (await res.json().catch(() => ({}))) as { detail?: string; errors?: FieldError[] };
      return { status: res.status, body: { status: res.status, detail: json.detail ?? "validation failed", errors: Array.isArray(json.errors) ? json.errors : [] } };
    }
    return FALLBACK;
  } catch {
    return FALLBACK;
  }
}

/** The visitor's IP as Cloudflare sees it (CF-Connecting-IP), else the first X-Forwarded-For hop (local preview). */
export function visitorIp(headers: Headers): string | undefined {
  return headers.get("cf-connecting-ip")?.trim() || headers.get("x-forwarded-for")?.split(",")[0]?.trim() || undefined;
}
