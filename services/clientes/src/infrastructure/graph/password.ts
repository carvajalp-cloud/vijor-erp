import { randomInt } from "node:crypto";

import { passwordAcceptable } from "../../domain/m365.js";

// no look-alikes (0/O, 1/l/I), symbols Graph accepts and that survive copy/paste and WhatsApp
const UPPER = "ABCDEFGHJKLMNPQRSTUVWXYZ";
const LOWER = "abcdefghijkmnpqrstuvwxyz";
const DIGITS = "23456789";
const SYMBOLS = "!#$%*+-=?@";
const ALL = UPPER + LOWER + DIGITS + SYMBOLS;

export const M365_PASSWORD_LENGTH = 16;

/**
 * Temporary password of a new Microsoft 365 user (D11): crypto-random, 16 characters, retried until the domain rule
 * `passwordAcceptable` holds. Returned once in the HTTP answer; never stored, logged or put in an event.
 */
export function generateM365Password(length = M365_PASSWORD_LENGTH): string {
  if (length < 12 || length > 64) throw new Error("M365 password length must be 12..64");
  for (;;) {
    let p = "";
    for (let i = 0; i < length; i += 1) p += ALL.charAt(randomInt(ALL.length));
    if (passwordAcceptable(p)) return p;
  }
}
