import { createHmac, timingSafeEqual } from "node:crypto";

/**
 * CONTRACT §3.1 / §6.1 (D16): `X-NetOps-Signature: t=<unix seconds>,v1=<64 hex>` where
 * `v1 = HMAC-SHA256(NETOPS_WEBHOOK_SECRET, "<t>.<raw body>")`. Several `v1=` values may be sent (secret rotation on
 * the NetOps side); any match passes. The comparison is timing-safe.
 */
export type SignatureFailure = "falta" | "formato" | "vencida" | "futura" | "no_coincide";
export type SignatureCheck = { ok: true; t: number } | { ok: false; reason: SignatureFailure };

const HEX64 = /^[0-9a-f]{64}$/i;
const DIGITS = /^\d{1,12}$/;

function hmacHex(secret: string, t: number, rawBody: Buffer | string): string {
  const body = typeof rawBody === "string" ? Buffer.from(rawBody, "utf8") : rawBody;
  return createHmac("sha256", secret).update(`${t}.`, "utf8").update(body).digest("hex");
}

/** The header value NetOps (or the dev simulator) sends for `rawBody` signed at `t`. */
export function signatureHeader(secret: string, t: number, rawBody: Buffer | string): string {
  return `t=${t},v1=${hmacHex(secret, t, rawBody)}`;
}

/** Parses `t=…,v1=…[,v1=…]`; null when it is not that shape. */
export function parseSignatureHeader(header: string): { t: number; v1: string[] } | null {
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

export function verifySignature(input: {
  secret: string;
  header: string | undefined | null;
  rawBody: Buffer | string;
  nowSec: number;
  toleranceSec: number;
}): SignatureCheck {
  const header = input.header?.trim();
  if (!header) return { ok: false, reason: "falta" };
  const parsed = parseSignatureHeader(header);
  if (!parsed) return { ok: false, reason: "formato" };
  const age = input.nowSec - parsed.t;
  if (age > input.toleranceSec) return { ok: false, reason: "vencida" };
  if (-age > input.toleranceSec) return { ok: false, reason: "futura" };
  const expected = Buffer.from(hmacHex(input.secret, parsed.t, input.rawBody), "hex");
  let match = false;
  for (const candidate of parsed.v1) {
    // every candidate is compared (no early exit) so the timing does not depend on which one matches
    if (timingSafeEqual(Buffer.from(candidate, "hex"), expected)) match = true;
  }
  return match ? { ok: true, t: parsed.t } : { ok: false, reason: "no_coincide" };
}
