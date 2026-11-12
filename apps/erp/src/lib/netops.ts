import type { TicketDetail } from "@/lib/types";

/**
 * Phase 8 (CONTRACT §9.1): where a technical ticket came from, read from the ticket alone. A ticket Vijor NetOps asked
 * for (channel `monitor`) carries NetOps's data in its first `sistema` event (`data.externalId`, kind, severity, start,
 * site, links); the ERP never calls integraciones for it. Pure, so `netops.test.ts` runs it with vitest.
 */
export interface NetopsOrigin {
  externalId: string;
  kind: string | null;
  kindRaw: string | null;
  severity: string | null;
  startedAt: string | null;
  siteName: string | null;
  links: { label: string; url: string }[];
}

const str = (v: unknown): string | null => (typeof v === "string" && v.trim() ? v : null);
const SAFE_URL = /^https?:\/\//i;
const MAX_LINKS = 10;

export function netopsOrigin(t: Pick<TicketDetail, "events">): NetopsOrigin | null {
  const ev = t.events.find((e) => e.kind === "sistema" && str(e.data["externalId"]) !== null);
  if (!ev) return null;
  const d = ev.data;
  const raw: unknown[] = Array.isArray(d["links"]) ? (d["links"] as unknown[]) : [];
  const links = raw
    .map((l) => (typeof l === "object" && l !== null ? (l as Record<string, unknown>) : {}))
    .map((l) => ({ label: str(l["label"]) ?? "Enlace", url: str(l["url"]) ?? "" }))
    .filter((l) => SAFE_URL.test(l.url))
    .slice(0, MAX_LINKS);
  return {
    externalId: str(d["externalId"]) ?? "",
    kind: str(d["kind"]),
    kindRaw: str(d["kindRaw"]),
    severity: str(d["severity"]),
    startedAt: str(d["startedAt"]),
    siteName: str(d["siteName"]),
    links,
  };
}

/** Whether a ticket comes from the technical side at all: Vijor NetOps now, or the monitoring retired in Phase 8. */
export function isTechnicalTicket(t: Pick<TicketDetail, "channel" | "externalRef">): boolean {
  const ref = t.externalRef ?? "";
  return t.channel === "monitor" || t.channel === "rmm" || ["netops:", "rmm:", "backup:", "link:"].some((p) => ref.startsWith(p));
}
