import { isOwnHost } from "./touch.js";

/**
 * UTM tagging of links to the own site inside a message (CONTRACT D23, §8.2.2). Existing `utm_*` values are
 * kept; other hosts are untouched; trailing punctuation is not part of a URL; the fragment stays last.
 */
export interface Utm {
  source: string;
  medium: string;
  campaign: string;
}

const URL_RE = /https?:\/\/[^\s<>"']+/gi;
const TRAILING = /[.,;:!?)]+$/;

function tagUrl(url: string, utm: Utm, siteHosts: readonly string[]): string {
  let host: string;
  try {
    host = new URL(url).host;
  } catch {
    return url;
  }
  if (!isOwnHost(host, siteHosts)) return url;
  const hashAt = url.indexOf("#");
  const base = hashAt >= 0 ? url.slice(0, hashAt) : url;
  const fragment = hashAt >= 0 ? url.slice(hashAt) : "";
  const qAt = base.indexOf("?");
  const existing = new URLSearchParams(qAt >= 0 ? base.slice(qAt + 1) : "");
  const add: string[] = [];
  for (const [k, v] of [
    ["utm_source", utm.source],
    ["utm_medium", utm.medium],
    ["utm_campaign", utm.campaign],
  ] as const) {
    if (!existing.has(k)) add.push(`${k}=${encodeURIComponent(v)}`);
  }
  if (add.length === 0) return url;
  const sep = qAt < 0 ? "?" : base.endsWith("?") || base.endsWith("&") ? "" : "&";
  return `${base}${sep}${add.join("&")}${fragment}`;
}

export function withUtm(text: string, utm: Utm, siteHosts: readonly string[]): string {
  return text.replace(URL_RE, (match) => {
    const trail = TRAILING.exec(match)?.[0] ?? "";
    const url = trail ? match.slice(0, -trail.length) : match;
    return `${tagUrl(url, utm, siteHosts)}${trail}`;
  });
}

/** The UTM of mercadeo links (D23): source whatsapp|correo, medium mensaje, campaign = code. */
export function utmFor(channel: "whatsapp" | "email", campaignCode: string): Utm {
  return { source: channel === "whatsapp" ? "whatsapp" : "correo", medium: "mensaje", campaign: campaignCode.toLowerCase() };
}
