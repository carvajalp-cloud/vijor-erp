/**
 * Masked addresses for the public preferences page and the ERP (CONTRACT D25, §8.2.7). Short inputs never reveal
 * more than 2 characters.
 */
export function maskEmail(email: string): string {
  const at = email.lastIndexOf("@");
  if (at <= 0) return "***";
  const local = email.slice(0, at);
  const domain = email.slice(at + 1).toLowerCase();
  if (!domain) return "***";
  return local.length <= 2 ? `***@${domain}` : `${local[0] ?? ""}***@${domain}`;
}

export function maskPhone(phone: string): string {
  const digits = phone.replace(/\D/g, "");
  if (/^507\d{8}$/.test(digits)) return `+507 ${digits[3] ?? ""}***-**${digits.slice(-2)}`;
  if (digits.length <= 4) return "****";
  return `${digits.length >= 8 ? "+" : ""}${"*".repeat(digits.length - 2)}${digits.slice(-2)}`;
}

export function maskAddress(channel: "whatsapp" | "email", address: string): string {
  return channel === "email" ? maskEmail(address) : maskPhone(address);
}
