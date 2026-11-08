import type { Attribution, Touch } from "@vijor/events";

/**
 * Channel classification of a lead's touches (CONTRACT D30, §8.2.1). Pure; the app lane stores the result in
 * `lead_rm.first_channel` / `last_channel`.
 */
export const CHANNEL_KEYS = ["pagado", "redes_sociales", "busqueda_organica", "correo", "whatsapp", "referido", "otro", "directo", "manual"] as const;
export type ChannelKey = (typeof CHANNEL_KEYS)[number];
export const CHANNEL_LABELS: Record<ChannelKey, string> = {
  pagado: "Publicidad pagada",
  redes_sociales: "Redes sociales",
  busqueda_organica: "Buscadores (sin pago)",
  correo: "Correo",
  whatsapp: "WhatsApp",
  referido: "Otros sitios",
  otro: "Otra campaña",
  directo: "Directo",
  manual: "Registrado por el equipo",
};

export type LeadSource = "web" | "whatsapp" | "email" | "manual";

const PAID_MEDIUMS = new Set(["cpc", "ppc", "paid", "paid_search", "paid_social", "display", "ads", "sem"]);
const EMAIL_MEDIUMS = new Set(["email", "correo", "newsletter"]);
const EMAIL_SOURCES = new Set(["correo", "email"]);
const SOCIAL_MEDIUMS = new Set(["social", "social_media", "rrss"]);
const SOCIAL_SOURCES = new Set(["facebook", "instagram", "linkedin", "tiktok", "twitter", "x"]);
const SEARCH_DOMAINS = ["bing.com", "yahoo.com", "duckduckgo.com", "ecosia.org"];
const SOCIAL_HOSTS = ["facebook.com", "l.facebook.com", "m.facebook.com", "instagram.com", "linkedin.com", "lnkd.in", "t.co", "x.com", "twitter.com", "tiktok.com"];
const WHATSAPP_HOSTS = ["wa.me", "web.whatsapp.com", "api.whatsapp.com"];
const CLICK_ID_KINDS = new Set(["gclid", "fbclid", "msclkid"]);

const TEXT_FIELDS = ["source", "medium", "campaign", "content", "term"] as const;
const LOWER_FIELDS = new Set(["source", "medium", "campaign"]);

function clean(x: string | undefined): string | undefined {
  const t = x?.trim();
  return t ? t : undefined;
}

/** Referrer → lower-case host (port kept) + path, no query, no fragment; undefined when it is not a URL. */
function referrerHostPath(raw: string | undefined): string | undefined {
  const t = clean(raw);
  if (!t) return undefined;
  try {
    const u = new URL(/^[a-z][a-z0-9+.-]*:\/\//i.test(t) ? t : `https://${t}`);
    if (!u.host) return undefined;
    return `${u.host.toLowerCase()}${u.pathname}`;
  } catch {
    return undefined;
  }
}

const hostOf = (hostPath: string): string => hostPath.split("/")[0] ?? "";
const stripWww = (host: string): string => (host.startsWith("www.") ? host.slice(4) : host);
const hostMatches = (host: string, domain: string): boolean => host === domain || host.endsWith(`.${domain}`);

/** True when `host` (any case, with or without `www.`) is one of the site's own hosts. */
export function isOwnHost(host: string, siteHosts: readonly string[]): boolean {
  const h = stripWww(host.toLowerCase());
  return siteHosts.some((s) => stripWww(s.trim().toLowerCase()) === h);
}

/** Lower-cases source/medium/campaign, trims every text, drops empty fields, referrer → host+path. */
export function normalizeTouch(t: Touch | undefined): Touch | undefined {
  if (!t) return undefined;
  const out: Touch = {};
  for (const k of TEXT_FIELDS) {
    const v = clean(t[k]);
    if (v !== undefined) out[k] = LOWER_FIELDS.has(k) ? v.toLowerCase() : v;
  }
  const referrer = referrerHostPath(t.referrer);
  if (referrer !== undefined) out.referrer = referrer;
  const landingPath = clean(t.landingPath);
  if (landingPath !== undefined) out.landingPath = landingPath;
  if (t.clickIdKind && CLICK_ID_KINDS.has(t.clickIdKind)) out.clickIdKind = t.clickIdKind;
  const at = clean(t.at);
  if (at !== undefined) out.at = at;
  return Object.keys(out).length > 0 ? out : undefined;
}

function bySource(leadSource: LeadSource): ChannelKey {
  switch (leadSource) {
    case "whatsapp":
      return "whatsapp";
    case "email":
      return "correo";
    case "manual":
      return "manual";
    default:
      return "directo";
  }
}

/** §8.2.1 rules, in order. */
export function classifyTouch(t: Touch | undefined, leadSource: LeadSource, siteHosts: readonly string[]): ChannelKey {
  const n = normalizeTouch(t);
  const hasUtm = !!n && TEXT_FIELDS.some((k) => n[k] !== undefined);
  const click = n?.clickIdKind;
  const refHost = n?.referrer ? hostOf(n.referrer) : undefined;
  const externalHost = refHost && !isOwnHost(refHost, siteHosts) ? stripWww(refHost) : undefined;
  if (!n || (!hasUtm && !click && !externalHost)) return bySource(leadSource);

  const { source, medium } = n;
  if ((medium && PAID_MEDIUMS.has(medium)) || (!medium && (click === "gclid" || click === "msclkid"))) return "pagado";
  if ((medium && EMAIL_MEDIUMS.has(medium)) || (source && EMAIL_SOURCES.has(source))) return "correo";
  if (medium === "whatsapp" || source === "whatsapp") return "whatsapp";
  if ((medium && SOCIAL_MEDIUMS.has(medium)) || (source && SOCIAL_SOURCES.has(source)) || (!medium && click === "fbclid")) return "redes_sociales";
  if (hasUtm || click) return "otro";

  // No utm and no click id: an external referrer decides.
  const host = externalHost ?? "";
  if (/(^|\.)google\.[a-z.]+$/.test(host) || SEARCH_DOMAINS.some((s) => hostMatches(host, s))) return "busqueda_organica";
  if (SOCIAL_HOSTS.some((s) => hostMatches(host, s))) return "redes_sociales";
  if (WHATSAPP_HOSTS.some((s) => hostMatches(host, s))) return "whatsapp";
  return "referido";
}

const FLAT_FIELDS = ["source", "medium", "campaign", "content", "term", "referrer", "landingPath", "clickIdKind"] as const;

/** first = a.firstTouch ?? flat; last = flat (when any flat field) ?? first. */
export function leadTouches(a: Attribution | undefined): { first?: Touch; last?: Touch } {
  if (!a) return {};
  let flat: Touch | undefined;
  if (FLAT_FIELDS.some((k) => clean(a[k]) !== undefined)) {
    flat = {};
    for (const k of FLAT_FIELDS) {
      const v = a[k];
      if (v !== undefined) (flat as Record<string, string>)[k] = v;
    }
    if (a.at !== undefined) flat.at = a.at;
  }
  const firstTouch = a.firstTouch && Object.values(a.firstTouch).some((v) => clean(v) !== undefined) ? a.firstTouch : undefined;
  const first = firstTouch ?? flat;
  const last = flat ?? first;
  const out: { first?: Touch; last?: Touch } = {};
  if (first) out.first = first;
  if (last) out.last = last;
  return out;
}

/** utm_campaign of a touch, lower case (D31: matched against `campaigns.code`). */
export function campaignOf(t: Touch | undefined): string | undefined {
  return normalizeTouch(t)?.campaign;
}
