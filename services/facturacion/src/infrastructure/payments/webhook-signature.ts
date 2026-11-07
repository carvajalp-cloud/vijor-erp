import { createHash, createHmac, timingSafeEqual } from "node:crypto";

import { WebhookSignatureError } from "./types.js";

/** HMAC-SHA256 of `data` as lowercase hex. */
export function hmacSha256Hex(secret: string, data: Buffer | string): string {
  return createHmac("sha256", secret).update(data).digest("hex");
}

export function sha256Hex(data: Buffer | string): string {
  return createHash("sha256").update(data).digest("hex");
}

/**
 * Constant-time comparison of two signature strings. Compared as UTF-8 bytes after a length check, so a value that
 * is not hex (or has another length) is simply "different" and never makes `timingSafeEqual` throw.
 */
export function safeEqual(given: string, expected: string): boolean {
  const a = Buffer.from(given.trim().toLowerCase(), "utf8");
  const b = Buffer.from(expected.toLowerCase(), "utf8");
  if (a.length !== b.length) return false;
  return timingSafeEqual(a, b);
}

/** Header lookup independent of case (Node lowercases incoming headers; tests and tools may not). */
export function headerOf(headers: Record<string, string | undefined>, name: string): string | undefined {
  const wanted = name.toLowerCase();
  for (const [k, v] of Object.entries(headers)) if (k.toLowerCase() === wanted) return v;
  return undefined;
}

/**
 * Card / ACH style: `<header>: sha256=<hex>` (or the bare hex) = HMAC-SHA256 over the raw body with the gateway's
 * webhook secret. Throws WebhookSignatureError on a missing or wrong signature.
 */
export function verifyHeaderHmac(x: { secret: string; rawBody: Buffer; headers: Record<string, string | undefined>; header: string }): void {
  const raw = headerOf(x.headers, x.header);
  if (!raw) throw new WebhookSignatureError("falta la firma del webhook");
  const given = raw.startsWith("sha256=") ? raw.slice("sha256=".length) : raw;
  if (!safeEqual(given, hmacSha256Hex(x.secret, x.rawBody))) throw new WebhookSignatureError();
}

/** The value a sender puts in the signature header (simulators, tests). */
export function signHeaderHmac(secret: string, rawBody: Buffer | string): string {
  return `sha256=${hmacSha256Hex(secret, rawBody)}`;
}

/** Fields of a Yappy Botón de Pago notification (GET query, §17 M14). The exact list is confirmed with Banco General in the credentials phase. */
export interface YappyQuery {
  orderId: string;
  status: string;
  domain: string;
  hash: string;
}

/** hash = HMAC-SHA256(secret, orderId + status + domain), hex. */
export function yappyQueryHash(secret: string, q: { orderId: string; status: string; domain: string }): string {
  return hmacSha256Hex(secret, `${q.orderId}${q.status}${q.domain}`);
}

/** Verifies the Yappy query hash; returns the normalized fields. Missing fields or a wrong hash → WebhookSignatureError. */
export function verifyYappyQuery(secret: string, query: Record<string, string | undefined>): YappyQuery {
  const { orderId, status, domain, hash } = query;
  if (!orderId || !status || !domain || !hash) throw new WebhookSignatureError("faltan datos de la firma del webhook");
  if (!safeEqual(hash, yappyQueryHash(secret, { orderId, status, domain }))) throw new WebhookSignatureError();
  return { orderId, status, domain, hash };
}
