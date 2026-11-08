// RFC 6238 TOTP (HMAC-SHA1) for the MFA proofs (CONTRACT §13.1.12). Pure computation: node:crypto only, no clock.
import { createHmac } from "node:crypto";

const ALPHABET = "ABCDEFGHIJKLMNOPQRSTUVWXYZ234567";

/** RFC 4648 base32; spaces, dashes and lowercase accepted, padding optional. */
export function base32Decode(s: string): Buffer {
  const clean = s.replace(/[\s-]/g, "").replace(/=+$/, "").toUpperCase();
  const out: number[] = [];
  let bits = 0;
  let value = 0;
  for (const ch of clean) {
    const idx = ALPHABET.indexOf(ch);
    if (idx < 0) throw new Error("invalid base32 character");
    value = ((value << 5) | idx) & 0xffff;
    bits += 5;
    if (bits >= 8) {
      out.push((value >>> (bits - 8)) & 0xff);
      bits -= 8;
    }
  }
  return Buffer.from(out);
}

/** Seconds until the next TOTP period starts, plus one (the M16 wait before a new correct code). */
export function secondsToNextPeriod(at: Date, period = 30): number {
  const epoch = Math.floor(at.getTime() / 1000);
  return period - (epoch % period) + 1;
}

export function totp(secretBase32: string, at: Date, opts?: { digits?: 6 | 8; period?: number }): string {
  const digits = opts?.digits ?? 6;
  const period = opts?.period ?? 30;
  if (digits !== 6 && digits !== 8) throw new RangeError("digits must be 6 or 8");
  if (!Number.isInteger(period) || period <= 0) throw new RangeError("period must be a positive integer");
  const counter = Math.floor(Math.floor(at.getTime() / 1000) / period);
  if (!Number.isFinite(counter) || counter < 0) throw new RangeError("invalid time");
  const msg = Buffer.alloc(8);
  msg.writeBigUInt64BE(BigInt(counter));
  const h = createHmac("sha1", base32Decode(secretBase32)).update(msg).digest();
  const offset = h.readUInt8(h.length - 1) & 0x0f;
  const code = (h.readUInt32BE(offset) & 0x7fffffff) % 10 ** digits;
  return String(code).padStart(digits, "0");
}
