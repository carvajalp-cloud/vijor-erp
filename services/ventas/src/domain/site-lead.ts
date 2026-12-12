import { createHmac, timingSafeEqual } from "node:crypto";

import { z } from "zod";

/**
 * Phase 13: leads relayed by the public site, which runs on Cloudflare Workers (no private network to ventas).
 * The Worker verifies Turnstile, then POSTs to `api.<apex>/leads` (edge allow-list → ventas `POST /api/v1/site/leads`):
 *
 *   X-Vijor-Signature: t=<unix seconds>,v1=<64 hex>   v1 = HMAC-SHA256(SITE_LEADS_HMAC_SECRET, "<t>.<raw body>")
 *   X-Vijor-Delivery:  <uuid>                         idempotency key (a retry of the same lead stores one lead)
 *
 * Same scheme as Vijor NetOps (integraciones/src/domain/signature.ts; a service never imports another, so the few
 * lines are repeated here). The Worker signs with Web Crypto in apps/web/src/lib/lead-relay.ts; both sides share the
 * test vector in their unit tests. Several `v1=` values are accepted (secret rotation). Pure: no I/O.
 */
export type SignatureFailure = "falta" | "formato" | "vencida" | "futura" | "no_coincide";
export type SignatureCheck = { ok: true; t: number } | { ok: false; reason: SignatureFailure };

/** Five minutes either way, as for NetOps. */
export const SITE_SIGNATURE_TOLERANCE_SEC = 300;

const HEX64 = /^[0-9a-f]{64}$/i;
const DIGITS = /^\d{1,12}$/;

function hmacHex(secret: string, t: number, rawBody: Buffer | string): string {
  const body = typeof rawBody === "string" ? Buffer.from(rawBody, "utf8") : rawBody;
  return createHmac("sha256", secret).update(`${t}.`, "utf8").update(body).digest("hex");
}

export function siteSignatureHeader(secret: string, t: number, rawBody: Buffer | string): string {
  return `t=${t},v1=${hmacHex(secret, t, rawBody)}`;
}

export function parseSiteSignature(header: string): { t: number; v1: string[] } | null {
  let t: number | null = null;
  const v1: string[] = [];
  for (const part of header.split(",")) {
    const eq = part.indexOf("=");
    if (eq <= 0) continue;
    const key = part.slice(0, eq).trim();
    const value = part.slice(eq + 1).trim();
    if (key === "t") {
      if (!DIGITS.test(value)) return null;
      t = Number(value);
    } else if (key === "v1" && HEX64.test(value)) {
      v1.push(value.toLowerCase());
    }
  }
  if (t === null || v1.length === 0) return null;
  return { t, v1 };
}

export function verifySiteSignature(input: { secret: string; header: string | undefined | null; rawBody: Buffer | string; nowSec: number; toleranceSec?: number }): SignatureCheck {
  const header = input.header?.trim();
  if (!header) return { ok: false, reason: "falta" };
  const parsed = parseSiteSignature(header);
  if (!parsed) return { ok: false, reason: "formato" };
  const tolerance = input.toleranceSec ?? SITE_SIGNATURE_TOLERANCE_SEC;
  const age = input.nowSec - parsed.t;
  if (age > tolerance) return { ok: false, reason: "vencida" };
  if (-age > tolerance) return { ok: false, reason: "futura" };
  const expected = Buffer.from(hmacHex(input.secret, parsed.t, input.rawBody), "hex");
  let match = false;
  for (const candidate of parsed.v1) {
    if (timingSafeEqual(Buffer.from(candidate, "hex"), expected)) match = true;
  }
  return match ? { ok: true, t: parsed.t } : { ok: false, reason: "no_coincide" };
}

/** The delivery id: a UUID (any version), lower case. */
export const siteDeliveryId = z
  .string()
  .trim()
  .toLowerCase()
  .regex(/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/);

/**
 * The envelope the Worker signs. `lead` is the site form as ventas always received it (validated with
 * `createLeadBody` by the controller); `client` carries the visitor's IP (`CF-Connecting-IP`) and user agent as
 * acceptance evidence; `turnstile.verified` must be true (the Worker only relays verified submissions).
 */
export const siteLeadEnvelope = z
  .object({
    lead: z.record(z.unknown()),
    client: z.object({ ip: z.string().trim().max(64).optional(), userAgent: z.string().max(300).optional() }).strict(),
    turnstile: z.object({ verified: z.literal(true), hostname: z.string().max(200).optional() }).strict(),
  })
  .strict();
export type SiteLeadEnvelope = z.infer<typeof siteLeadEnvelope>;
