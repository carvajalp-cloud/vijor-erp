/** Minimal argument parser (no dependency, CONTRACT §9.1). */

export interface ParsedArgs {
  command: string | undefined;
  positionals: string[];
  flags: Record<string, string | true>;
  /** Repeated or comma-separated values of `--only`, `--skip`, `--paths`. */
  lists: Record<string, string[]>;
}

/** Flags that never take a value (so `--dry-run foo` keeps `foo` as a positional). */
export const BOOLEAN_FLAGS = new Set([
  "dry-run",
  "check",
  "insecure",
  "sitemap",
  "no-decrypt",
  "no-retention",
  "drop-previous",
  "json",
  "help",
  "allow-missing-images",
]);

const LIST_FLAGS = new Set(["only", "skip", "paths", "keep"]);

export function parseArgs(argv: readonly string[]): ParsedArgs {
  const out: ParsedArgs = { command: undefined, positionals: [], flags: {}, lists: {} };
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i] ?? "";
    if (a.startsWith("--") && a.length > 2) {
      const eq = a.indexOf("=");
      let name: string;
      let value: string | true;
      if (eq > 0) {
        name = a.slice(2, eq);
        value = a.slice(eq + 1);
      } else {
        name = a.slice(2);
        const next = argv[i + 1];
        if (!BOOLEAN_FLAGS.has(name) && next !== undefined && !(next.startsWith("--") && next.length > 2)) {
          value = next;
          i++;
        } else value = true;
      }
      if (LIST_FLAGS.has(name) && typeof value === "string") {
        (out.lists[name] ??= []).push(...value.split(",").map((s) => s.trim()).filter(Boolean));
      }
      out.flags[name] = value;
    } else if (out.command === undefined) out.command = a;
    else out.positionals.push(a);
  }
  return out;
}

export function flagString(args: ParsedArgs, name: string): string | undefined {
  const v = args.flags[name];
  return typeof v === "string" ? v : undefined;
}

export function flagBool(args: ParsedArgs, name: string): boolean {
  return args.flags[name] === true || args.flags[name] === "true";
}
