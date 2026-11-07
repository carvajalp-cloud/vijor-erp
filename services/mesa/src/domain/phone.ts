/**
 * Copy of `samePhone` from services/notificaciones/src/domain/webhook.ts (+ `digits`, and a private copy of the
 * notificaciones `waId` it uses): mesa resolves a WhatsApp sender against its own `account_rm` (decision 18;
 * services never import each other). Keep the two copies identical.
 */

export function digits(phone: string | null | undefined): string {
  return (phone ?? "").replace(/\D/g, "");
}

/** Copy of notificaciones `waId` (src/domain/templates.ts, N24): digits; a Panamá number typed without the country code (7 or 8 digits) gets "507". */
function waId(phone: string): string {
  const d = digits(phone);
  return d.length === 7 || d.length === 8 ? `507${d}` : d;
}

/**
 * Phones match when they are the same WhatsApp id (N24: `waId` adds "507" to a 7–8 digit Panamá number, so the landline
 * "260-1234" is the Meta id "5072601234" the system itself sends to), or loosely when both were typed with at least
 * 8 digits and share the last 8 (a Panamá mobile with or without "507", "+" or "00"). The loose rule uses the digits as
 * typed: the "507" added to a 7-digit number never takes part in it ("260-1234" is not "7260-1234").
 */
export function samePhone(a: string | null | undefined, b: string | null | undefined): boolean {
  if (!a || !b) return false;
  const da = a.replace(/\D/g, "");
  const db = b.replace(/\D/g, "");
  if (!da || !db) return false;
  return waId(da) === waId(db) || (da.length >= 8 && db.length >= 8 && da.slice(-8) === db.slice(-8));
}

/** The first contact whose phone matches (account_rm.contacts order). */
export function contactByPhone<T extends { phone?: string | undefined }>(contacts: readonly T[], phone: string): T | undefined {
  return contacts.find((c) => samePhone(c.phone, phone));
}
