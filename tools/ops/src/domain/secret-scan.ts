// Secret scanner for tracked files (CONTRACT §13.1.7). A finding names the file, the line and the pattern code —
// never the matched value.
import { finding, type Finding } from "./findings.js";

export interface AllowRule {
  /** Path glob relative to the repository root: `*` within a segment, `**` across segments, `?` one character. */
  pathGlob: string;
  /** Pattern code to allow, or `*` for every code. */
  code: string;
  comment: string;
}

export const SECRET_PATTERNS: readonly { code: string; re: RegExp }[] = [
  { code: "pem_private_key", re: /-----BEGIN [A-Z ]*PRIVATE KEY-----/g },
  { code: "azure_account_key", re: /AccountKey=[A-Za-z0-9+/=]{40,}/g },
  { code: "azure_sas", re: /[?&]sig=[A-Za-z0-9%+/=]{20,}/g },
  { code: "age_identity", re: /AGE-SECRET-KEY-1[0-9A-Z]{58}/g },
  { code: "meta_token", re: /EAA[A-Za-z0-9]{60,}/g },
  { code: "github_token", re: /gh[pousr]_[A-Za-z0-9]{36,}/g },
  { code: "stripe_like", re: /sk_live_[A-Za-z0-9]{16,}/g },
  // bcrypt hashes (Caddy `basic_auth` credentials, `caddy hash-password`): plain `$2a$14$…` (60 chars) or the
  // base64 form older Caddy versions accepted (`$2a$`/`$2b$`/`$2y$` encode to `JDJhJ`/`JDJiJ`/`JDJ5J`, 80 chars).
  { code: "bcrypt_hash", re: /\$2[aby]\$\d{2}\$[./A-Za-z0-9]{53}|JDJ[hi5]J[A-Za-z0-9+/]{75}/g },
];

/** Assignments are only checked in config-like files (the same text in TypeScript is code, not configuration). */
const ASSIGNMENT_FILE = /(^|\/)[^/]*\.env[^/]*$|\.(ya?ml|json|sh|conf)$/i;
// Blanks are `[ \t]*`, not `\s*`: an empty `KEY=` must never pick up the value of the next line.
const ASSIGNMENT = /(password|passwd|secret|token|api[_-]?key)["']?[ \t]*[:=][ \t]*["']?([^\s"'$<{]{12,})/gi;

/** Public development values that are not secrets (Azurite well-known key, Cloudflare Turnstile test secrets, dev defaults). */
export const AZURITE_DEV_KEY = "Eby8vdM02xNOcqFlqUwJPLlmEtlCDXJ1OUzFT50uSRZ6IFsuFq2UVErCz4I6tq/K1SZFPTOtr/KBHBeksoGMGw==";
export const TURNSTILE_TEST_SECRETS = ["1x0000000000000000000000000000000AA", "2x0000000000000000000000000000000AA"] as const;
const ALLOWED_VALUES = new Set<string>([AZURITE_DEV_KEY, ...TURNSTILE_TEST_SECRETS, "vijor-dev-2026", "clientes-service-dev-secret", "vijor-ops-dev-secret", "CHANGE_ME"]);

/**
 * Values of an assignment that are not secrets: the dev defaults above, `change-me…` placeholders, references to
 * another variable (`process.env.X`, `process.argv[n]`, `UPPER_CASE_NAME`) and shell `${X:?message}` texts; `${X:-default}` is judged
 * by its default.
 */
export function isAllowedDevValue(value: string): boolean {
  if (value.startsWith("?")) return true;
  const v = value.replace(/^-/, "").replace(/[,;)}\]]+$/, "");
  return (
    ALLOWED_VALUES.has(v) ||
    v.endsWith("_dev_password") ||
    /^change[-_]?me/i.test(v) ||
    /^process\.(env\.|argv\[)/.test(v) ||
    /^[A-Z][A-Z0-9_]*$/.test(v)
  );
}

function allowedMatch(code: string, matched: string): boolean {
  if (code === "azure_account_key") return matched.slice("AccountKey=".length) === AZURITE_DEV_KEY;
  return false;
}

export function globToRegExp(glob: string): RegExp {
  let re = "";
  for (let i = 0; i < glob.length; i++) {
    const c = glob.charAt(i);
    if (c === "*") {
      if (glob.charAt(i + 1) === "*") {
        i++;
        if (glob.charAt(i + 1) === "/") {
          i++;
          re += "(?:.*/)?";
        } else re += ".*";
      } else re += "[^/]*";
    } else if (c === "?") re += "[^/]";
    else re += c.replace(/[.+^${}()|[\]\\]/g, "\\$&");
  }
  return new RegExp(`^${re}$`);
}

export function isAllowed(path: string, code: string, allow: readonly AllowRule[]): boolean {
  return allow.some((r) => (r.code === "*" || r.code === code) && globToRegExp(r.pathGlob).test(path));
}

/**
 * `tools/ops/secret-scan.allow`: `<path-glob> <code>  # why` per line; a rule needs a comment on its line or on the
 * comment line just above it. Throws on a malformed line.
 */
export function parseAllowList(text: string): AllowRule[] {
  const rules: AllowRule[] = [];
  let pendingComment = "";
  const lines = text.split(/\r?\n/);
  lines.forEach((raw, idx) => {
    const line = raw.trim();
    if (line === "") {
      pendingComment = "";
      return;
    }
    if (line.startsWith("#")) {
      pendingComment = line.slice(1).trim();
      return;
    }
    const hash = line.indexOf("#");
    const body = (hash >= 0 ? line.slice(0, hash) : line).trim();
    const comment = hash >= 0 ? line.slice(hash + 1).trim() : pendingComment;
    const parts = body.split(/\s+/);
    if (parts.length !== 2 || !parts[0] || !parts[1]) throw new Error(`secret-scan.allow line ${idx + 1}: expected "<path-glob> <code>"`);
    if (!comment) throw new Error(`secret-scan.allow line ${idx + 1}: every rule needs a comment`);
    rules.push({ pathGlob: parts[0], code: parts[1], comment });
  });
  return rules;
}

function lineOf(text: string, index: number): number {
  let n = 1;
  for (let i = 0; i < index; i++) if (text.charCodeAt(i) === 10) n++;
  return n;
}

export function scanText(path: string, text: string, allow: readonly AllowRule[]): Finding[] {
  const out: Finding[] = [];
  const add = (code: string, index: number, what: string): void => {
    if (isAllowed(path, code, allow)) return;
    out.push(finding(code, `${path}:${lineOf(text, index)}`, `Possible secret (${what}); move it to an env file or the secret store.`));
  };
  for (const { code, re } of SECRET_PATTERNS) {
    for (const m of text.matchAll(new RegExp(re.source, re.flags))) {
      if (allowedMatch(code, m[0])) continue;
      add(code, m.index, code.replace(/_/g, " "));
    }
  }
  if (ASSIGNMENT_FILE.test(path)) {
    for (const m of text.matchAll(new RegExp(ASSIGNMENT.source, ASSIGNMENT.flags))) {
      const value = m[2] ?? "";
      if (isAllowedDevValue(value)) continue;
      add("assignment", m.index, `value assigned to "${(m[1] ?? "").toLowerCase()}"`);
    }
  }
  return out.sort((a, b) => a.path.localeCompare(b.path, "en", { numeric: true }) || a.code.localeCompare(b.code));
}
