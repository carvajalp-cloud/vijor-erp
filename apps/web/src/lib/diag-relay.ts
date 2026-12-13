import { type FieldError, signatureHeader } from "./lead-relay";

/**
 * Phase O3 — Browser → this Worker → ERP for the self-diagnosis. Same scheme as the leads (Turnstile checked in the
 * route, then HMAC) with its own secret `DIAG_HMAC_SECRET` and endpoint `DIAG_ENDPOINT` (api.<apex>/diagnosticos).
 */
export interface DiagEnv {
  hmacSecret?: string | undefined;
  endpoint?: string | undefined;
}

export function diagEnv(env: Readonly<Record<string, string | undefined>> = process.env): DiagEnv {
  return { hmacSecret: env["DIAG_HMAC_SECRET"], endpoint: env["DIAG_ENDPOINT"] };
}

/** Bill photo ≤ 1.5 MB → ~2 MB of base64; the rest of the body is small. */
export const DIAG_MAX_BODY = 2_100_000;
export const DOWNLOAD_MAX = 25_000_000;
export const UPLOAD_MAX = 10_000_000;

export type DiagOutcome =
  | { status: 201; body: { outcome: "completo" | "fallido" | null } }
  | { status: 400; body: { status: 400; detail: string; errors: FieldError[] } }
  | { status: 503; body: { status: 503; detail: "erp_no_disponible"; fallback: "whatsapp" } };

const FALLBACK: DiagOutcome = { status: 503, body: { status: 503, detail: "erp_no_disponible", fallback: "whatsapp" } };
const FIELDS = ["link", "contact", "step", "answers", "connection", "bill"] as const;

export async function relayDiagnostic(
  input: Record<string, unknown>,
  client: { ip?: string | undefined; userAgent?: string | undefined },
  turnstileHostname: string | undefined,
  env: DiagEnv,
  opts: { fetchImpl?: typeof fetch; now?: () => number; deliveryId?: string } = {},
): Promise<DiagOutcome> {
  if (!env.hmacSecret || !env.endpoint) return FALLBACK;
  const picked: Record<string, unknown> = {};
  for (const k of FIELDS) if (input[k] !== undefined && input[k] !== null && input[k] !== "") picked[k] = input[k];
  const envelope = {
    ...picked,
    client: { ...(client.ip ? { ip: client.ip.slice(0, 64) } : {}), ...(client.userAgent ? { userAgent: client.userAgent.slice(0, 300) } : {}) },
    turnstile: { verified: true as const, ...(turnstileHostname ? { hostname: turnstileHostname.slice(0, 200) } : {}) },
  };
  const raw = JSON.stringify(envelope);
  const t = Math.floor((opts.now ?? Date.now)() / 1000);
  try {
    const res = await (opts.fetchImpl ?? fetch)(env.endpoint, {
      method: "POST",
      headers: { "content-type": "application/json", "x-vijor-signature": await signatureHeader(env.hmacSecret, t, raw), "x-vijor-delivery": opts.deliveryId ?? crypto.randomUUID() },
      body: raw,
      signal: AbortSignal.timeout(15_000),
    });
    if (res.status === 201 || res.status === 200) {
      const json = (await res.json().catch(() => ({}))) as { outcome?: "completo" | "fallido" };
      return { status: 201, body: { outcome: json.outcome ?? null } };
    }
    if (res.status === 400 || res.status === 404) {
      const json = (await res.json().catch(() => ({}))) as { detail?: string; message?: string; errors?: FieldError[] };
      const detail = json.detail ?? json.message ?? "validation failed";
      return { status: 400, body: { status: 400, detail: res.status === 404 ? "enlace_invalido" : detail, errors: Array.isArray(json.errors) ? json.errors : [] } };
    }
    return FALLBACK;
  } catch {
    return FALLBACK;
  }
}

/** `?bytes=` clamped to [1, max]; anything unreadable is the smallest sample. */
export function clampBytes(raw: string | null, max: number): number {
  const n = Number(raw);
  if (!Number.isFinite(n) || n < 1) return 1;
  return Math.min(Math.floor(n), max);
}

/** A stream of `total` bytes reusing one random 64 KB chunk (incompressible, almost no CPU per request). */
let chunk: Uint8Array | null = null;
export function byteStream(total: number): ReadableStream<Uint8Array> {
  if (!chunk) {
    chunk = new Uint8Array(65_536);
    crypto.getRandomValues(chunk);
  }
  const block = chunk;
  let left = total;
  return new ReadableStream<Uint8Array>({
    pull(controller) {
      if (left <= 0) {
        controller.close();
        return;
      }
      const n = Math.min(left, block.length);
      controller.enqueue(n === block.length ? block : block.subarray(0, n));
      left -= n;
    },
  });
}
