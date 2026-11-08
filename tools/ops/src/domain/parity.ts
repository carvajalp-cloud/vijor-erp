// Content parity of a production page before/after the cutover (CONTRACT §13.1.11, §18.7).
import { finding, type Finding } from "./findings.js";

/** Text that must never reach a production page (test data, the retired brands, dev hosts, simulated documents). */
export const FORBIDDEN_TEXT: readonly string[] = [
  "TEST ",
  "VilmIA",
  "Vilmia",
  "La Javrac",
  "Lajavrac",
  "localhost",
  "vijor.test",
  "127.0.0.1",
  "DOCUMENTO DE PRUEBA",
  "Entorno de pruebas",
];

function attr(tag: string, name: string): string | undefined {
  const m = new RegExp(`\\b${name}\\s*=\\s*(?:"([^"]*)"|'([^']*)'|([^\\s>]+))`, "i").exec(tag);
  return m ? (m[1] ?? m[2] ?? m[3]) : undefined;
}

function tags(html: string, name: string): string[] {
  return [...html.matchAll(new RegExp(`<${name}\\b[^>]*>`, "gi"))].map((m) => m[0]);
}

export function checkPage(input: { url: string; status: number; html: string; canonicalHost: string }): Finding[] {
  const out: Finding[] = [];
  const { url, html } = input;
  if (input.status !== 200) out.push(finding("status_not_200", url, `HTTP ${input.status}.`));
  const title = /<title\b[^>]*>([\s\S]*?)<\/title>/i.exec(html);
  if (!title || (title[1] ?? "").trim() === "") out.push(finding("no_title", url, "The page has no <title>."));
  for (const text of FORBIDDEN_TEXT) {
    const found = text === "TEST " ? /(^|[^A-Za-z])TEST /.test(html) : html.includes(text);
    if (found) out.push(finding("forbidden_text", url, `The page contains "${text.trim()}".`));
  }
  for (const tag of tags(html, "link")) {
    const rel = (attr(tag, "rel") ?? "").toLowerCase().split(/\s+/);
    if (!rel.includes("canonical")) continue;
    const href = attr(tag, "href") ?? "";
    let host = "";
    try {
      host = new URL(href, url).host;
    } catch {
      host = "";
    }
    if (host.toLowerCase() !== input.canonicalHost.toLowerCase()) out.push(finding("canonical_host", url, `Canonical points to "${host || href}", expected ${input.canonicalHost}.`));
  }
  for (const tag of tags(html, "meta")) {
    if ((attr(tag, "name") ?? "").toLowerCase() !== "robots") continue;
    if (/noindex/i.test(attr(tag, "content") ?? "")) out.push(finding("noindex", url, "The page asks search engines not to index it.", "warning"));
  }
  return out;
}
