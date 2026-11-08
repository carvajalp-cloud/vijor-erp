import { createHmac } from "node:crypto";

/**
 * RFC 6238 TOTP for the MFA e2e (Keycloak realm policy: HmacSHA1, 6 digits, 30-s period — CONTRACT §11.1/§11.2).
 * Same algorithm as `tools/ops/src/domain/totp.ts`; kept here so the spec needs nothing outside apps/portal.
 */
const ALPHABET = "ABCDEFGHIJKLMNOPQRSTUVWXYZ234567";
export const PERIOD_S = 30;

/** Base32 (RFC 4648) → bytes; spaces, dashes and padding are ignored, case-insensitive. */
export function base32Decode(text: string): Buffer {
  const clean = text.replace(/[\s=-]/g, "").toUpperCase();
  let bits = 0;
  let value = 0;
  const out: number[] = [];
  for (const ch of clean) {
    const idx = ALPHABET.indexOf(ch);
    if (idx < 0) throw new Error(`invalid base32 character ${JSON.stringify(ch)}`);
    value = (value << 5) | idx;
    bits += 5;
    if (bits >= 8) {
      out.push((value >>> (bits - 8)) & 0xff);
      bits -= 8;
    }
  }
  return Buffer.from(out);
}

/** Bytes → base32 without padding (Keycloak shows the setup key this way, in groups of four). */
export function base32Encode(bytes: Uint8Array): string {
  let bits = 0;
  let value = 0;
  let out = "";
  for (const b of bytes) {
    value = (value << 8) | b;
    bits += 8;
    while (bits >= 5) {
      out += ALPHABET[(value >>> (bits - 5)) & 31];
      bits -= 5;
    }
  }
  if (bits > 0) out += ALPHABET[(value << (5 - bits)) & 31];
  return out;
}

/** The 6-digit code of a base32 secret at `at`. */
export function totp(secretBase32: string, at: Date = new Date()): string {
  const counter = Buffer.alloc(8);
  counter.writeBigUInt64BE(BigInt(Math.floor(at.getTime() / 1000 / PERIOD_S)));
  const h = createHmac("sha1", base32Decode(secretBase32)).update(counter).digest();
  const offset = (h[h.length - 1] ?? 0) & 0x0f;
  return String((h.readUInt32BE(offset) & 0x7fffffff) % 1_000_000).padStart(6, "0");
}

/**
 * Seconds to wait so the next code belongs to a new period (critique M16): Keycloak refuses a code already used in
 * the same period (`otpPolicyCodeReusable=false`), so before every new correct code wait `30 - (epoch % 30) + 1` s.
 */
export function secondsToNextPeriod(now: Date = new Date()): number {
  return PERIOD_S - (Math.floor(now.getTime() / 1000) % PERIOD_S) + 1;
}
