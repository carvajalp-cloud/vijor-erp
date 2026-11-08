// Host Caddyfile cutover check (CONTRACT §8.1, §13.1.13): the cutover file may replace only the vijornetworks.com
// block and add blocks under vijornetworks.com; everything else (lajavrac/vilmia/www redirects, the global options,
// snippets, the http:// block) stays byte-for-byte.
import { finding, type Finding } from "./findings.js";

export const GLOBAL_KEY = "{global}";

/** Brace balance of one line, ignoring quoted strings and a trailing comment. */
function scanLine(line: string): { code: string; delta: number } {
  let delta = 0;
  let quote = "";
  for (let i = 0; i < line.length; i++) {
    const c = line.charAt(i);
    if (quote) {
      if (c === "\\") i++;
      else if (c === quote) quote = "";
      continue;
    }
    if (c === '"' || c === "`") quote = c;
    else if (c === "#" && (i === 0 || /\s/.test(line.charAt(i - 1)))) return { code: line.slice(0, i), delta };
    else if (c === "{") delta++;
    else if (c === "}") delta--;
  }
  return { code: line, delta };
}

function normalizeKey(head: string): string {
  return head
    .split(/[\s,]+/)
    .filter(Boolean)
    .join(", ");
}

/** Blocks of a Caddyfile: key = normalized site-address line (`{global}`, `(snippet)`, `line:<text>` for top-level lines). */
export function siteBlocks(text: string): Map<string, string> {
  const blocks = new Map<string, string>();
  const put = (key: string, value: string): void => {
    let k = key;
    for (let n = 2; blocks.has(k); n++) k = `${key}#${n}`;
    blocks.set(k, value);
  };
  const lines = text.split(/\r?\n/);
  let depth = 0;
  let key = "";
  let cur: string[] = [];
  let pendingHead: string[] = [];
  let pendingRaw: string[] = [];
  for (const line of lines) {
    const { code, delta } = scanLine(line);
    const t = code.trim();
    if (depth > 0) {
      cur.push(line);
      depth += delta;
      if (depth <= 0) {
        put(key, cur.join("\n"));
        depth = 0;
        cur = [];
      }
      continue;
    }
    if (t === "") continue;
    if (delta > 0) {
      const open = t.lastIndexOf("{");
      const head = normalizeKey([...pendingHead, t.slice(0, open)].join(" "));
      key = head === "" ? GLOBAL_KEY : head;
      cur = [...pendingRaw, line];
      depth = delta;
      pendingHead = [];
      pendingRaw = [];
    } else if (t.endsWith(",")) {
      pendingHead.push(t);
      pendingRaw.push(line);
    } else if (/\s\{/.test(t) || t.startsWith("{")) {
      const open = t.indexOf(" {");
      put(normalizeKey([...pendingHead, open >= 0 ? t.slice(0, open) : ""].join(" ")) || GLOBAL_KEY, [...pendingRaw, line].join("\n"));
      pendingHead = [];
      pendingRaw = [];
    } else {
      put(`line:${t}`, line);
    }
  }
  if (depth > 0 && cur.length > 0) put(key, cur.join("\n"));
  return blocks;
}

function isSiteKey(key: string): boolean {
  return key !== GLOBAL_KEY && !key.startsWith("(") && !key.startsWith("line:");
}

/** Hosts of a site key: scheme, port and path removed, lower case. */
export function hostsOfKey(key: string): string[] {
  return key
    .replace(/#\d+$/, "")
    .split(", ")
    .map((a) =>
      a
        .replace(/^[a-z]+:\/\//i, "")
        .replace(/\/.*$/, "")
        .replace(/:\d+$/, "")
        .toLowerCase(),
    )
    .filter(Boolean);
}

export function compareHostCaddyfiles(current: string, cutover: string, opts: { replaceable: readonly string[] }): Finding[] {
  const out: Finding[] = [];
  const cur = siteBlocks(current);
  const next = siteBlocks(cutover);
  const replaceable = opts.replaceable.map((r) => r.toLowerCase());
  const under = (h: string): boolean => replaceable.some((r) => h === r || h.endsWith(`.${r}`));

  for (const [key, text] of cur) {
    if (isSiteKey(key)) {
      const hosts = hostsOfKey(key);
      const touchesApex = hosts.some((h) => replaceable.includes(h));
      if (touchesApex && hosts.length > 1) {
        out.push(finding("combined_block", key, "The apex shares a site address with other hosts; the cutover file cannot be produced automatically."));
        continue;
      }
      if (touchesApex) continue; // the one block the cutover replaces
    }
    const other = next.get(key);
    if (other === undefined) out.push(finding("missing_block", key, "This block of the current Caddyfile is missing in the cutover file."));
    else if (other !== text) out.push(finding("changed_block", key, "This block must stay byte-for-byte identical."));
  }
  for (const key of next.keys()) {
    if (cur.has(key)) continue;
    if (isSiteKey(key) && hostsOfKey(key).every(under)) continue;
    out.push(finding("unexpected_block", key, "Only blocks for hosts under the replaceable domain may be added."));
  }
  return out;
}
