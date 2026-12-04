/** Inbound e-mail rules (pure): which messages of the mailbox are ignored, and the text kept of the others. */

/** Max characters of the message text carried by `notificaciones.correo.recibido`. */
export const INBOUND_TEXT_MAX = 4000;

const SYSTEM_SENDER = /^(mailer-daemon|postmaster|no-?reply|do-?not-?reply|bounces?)[@+.-]/i;
const BULK_PRECEDENCE = new Set(["bulk", "junk", "list", "auto_reply"]);

/**
 * Why an inbound message is not a contact (undefined = it is): our own mailbox or domain, a bounce or system sender,
 * an automatic reply (Auto-Submitted, Precedence) or a mailing list / newsletter (List-Id, List-Unsubscribe).
 */
export function inboundSkipReason(
  m: { fromAddress: string; headers: Record<string, string> },
  own: { mailbox: string; ignoreDomains: readonly string[] },
): string | undefined {
  const from = m.fromAddress.toLowerCase();
  if (!from.includes("@")) return "sin_remitente";
  if (from === own.mailbox.toLowerCase()) return "propio";
  const domain = from.split("@")[1] ?? "";
  if (own.ignoreDomains.some((d) => d.toLowerCase() === domain)) return "dominio_interno";
  if (SYSTEM_SENDER.test(from)) return "sistema";
  const h = m.headers;
  const auto = h["auto-submitted"]?.trim().toLowerCase();
  if (auto && auto !== "no") return "automatico";
  if (BULK_PRECEDENCE.has(h["precedence"]?.trim().toLowerCase() ?? "")) return "automatico";
  if (h["x-autoreply"] || h["x-autorespond"]) return "automatico";
  if (h["list-id"] || h["list-unsubscribe"]) return "lista";
  return undefined;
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
