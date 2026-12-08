/** Inbound e-mail rules (pure): which messages of the mailbox are ignored, and the text kept of the others. */

/** Max characters of the message text carried by `notificaciones.correo.recibido`. */
export const INBOUND_TEXT_MAX = 4000;

const SYSTEM_SENDER = /^(mailer-daemon|postmaster|no-?reply|do-?not-?reply|bounces?|quarantine|notifications?|alerts?)[@+.-]/i;
/** Providers whose system mail (quarantine digests, security alerts, billing) is never a sales contact. */
const PROVIDER_DOMAINS = ["microsoft.com", "microsoftonline.com", "office365.com", "office.com", "azure.com"];
/** Exchange Online: spam confidence level 5–9 = spam; SFV:SPM / SFV:SKS = filtered or marked as spam; BCL 7–9 = bulk. */
const SPAM_SCL = 5;
const BULK_BCL = 7;
const BULK_PRECEDENCE = new Set(["bulk", "junk", "list", "auto_reply"]);

/**
 * Why an inbound message is not a contact (undefined = it is): our own mailbox or domain, a bounce or system sender,
 * an automatic reply (Auto-Submitted, Precedence), a mailing list / newsletter (List-Id, List-Unsubscribe) or spam per the
 * Exchange Online Protection headers. A domain in `ignoreDomains` covers its subdomains.
 */
export function inboundSkipReason(
  m: { fromAddress: string; headers: Record<string, string> },
  own: { mailbox: string; ignoreDomains: readonly string[] },
): string | undefined {
  const from = m.fromAddress.toLowerCase();
  if (!from.includes("@")) return "sin_remitente";
  if (from === own.mailbox.toLowerCase()) return "propio";
  const domain = from.split("@")[1] ?? "";
  if (own.ignoreDomains.some((d) => sameOrSub(domain, d))) return "dominio_interno";
  if (SYSTEM_SENDER.test(from) || PROVIDER_DOMAINS.some((d) => sameOrSub(domain, d))) return "sistema";
  const h = m.headers;
  if (isSpam(h)) return "spam";
  const auto = h["auto-submitted"]?.trim().toLowerCase();
  if (auto && auto !== "no") return "automatico";
  if (BULK_PRECEDENCE.has(h["precedence"]?.trim().toLowerCase() ?? "")) return "automatico";
  if (h["x-autoreply"] || h["x-autorespond"]) return "automatico";
  if (h["list-id"] || h["list-unsubscribe"]) return "lista";
  return undefined;
}

function sameOrSub(domain: string, d: string): boolean {
  const base = d.trim().toLowerCase();
  return base !== "" && (domain === base || domain.endsWith(`.${base}`));
}

function isSpam(h: Record<string, string>): boolean {
  const scl = Number.parseInt(h["x-ms-exchange-organization-scl"] ?? "", 10);
  if (Number.isFinite(scl) && scl >= SPAM_SCL) return true;
  if (/\bSFV:(SPM|SKS)\b/i.test(h["x-forefront-antispam-report"] ?? "")) return true;
  const bcl = /\bBCL:(\d)/i.exec(h["x-microsoft-antispam"] ?? "");
  return bcl !== null && Number(bcl[1]) >= BULK_BCL;
}

const QUOTE_START = [
  /^-{2,}\s*(original message|mensaje original)\s*-{2,}/i,
  /^_{5,}\s*$/,
  /^(de|from):\s.+$/i,
  /^el .+ escribi[óo]:\s*$/i,
  /^on .+ wrote:\s*$/i,
];

/** The new text of a message: up to the quoted thread, trimmed, blank lines collapsed, at most INBOUND_TEXT_MAX. */
export function inboundText(text: string): string {
  const lines = text.replace(/\r\n?/g, "\n").split("\n");
  const cut = lines.findIndex((l, i) => i > 0 && QUOTE_START.some((re) => re.test(l.trim())));
  const kept = (cut === -1 ? lines : lines.slice(0, cut)).filter((l) => !l.trimStart().startsWith(">"));
  return kept
    .join("\n")
    .replace(/\n{3,}/g, "\n\n")
    .trim()
    .slice(0, INBOUND_TEXT_MAX);
}
